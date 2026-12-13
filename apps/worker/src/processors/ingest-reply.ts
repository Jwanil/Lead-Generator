// ingest-reply: polls one mailbox, stores each new inbound message against the lead we wrote
// to, and handles complaints, bounces, unsubscribes and auto-replies before normal replies.
// Inbound mail is untrusted data: an address in it is only acted on when it matches mail we
// sent (except an unsubscribe, which suppresses the sender's own address). Logs carry message
// and lead ids, never addresses or bodies.
import { franc, francAll } from 'franc';
import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import {
  detectAutoReply,
  detectBounce,
  detectComplaint,
  detectUnsubscribe,
  stripQuoted,
} from '@leadgen/core/inbound';
import type { InboundEmail } from '@leadgen/core/mail';
import { recordActivity, type DbOrTx } from '@leadgen/db/repo/activity';
import {
  bareAddress,
  contactEmail,
  contactIdsWithEmail,
  contactsByEmail,
  escalateContactStatus,
  inboundExists,
  insertInboundMessage,
  loadMailbox,
  matchInbound,
  otherEligibleContact,
  outboundToContact,
  ownAddresses,
  pendingClassification,
  storedHardBounce,
  rejectOpenDrafts,
  saveMailboxCursor,
} from '@leadgen/db/repo/inbound';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import { addSuppression } from '@leadgen/db/repo/suppression';
import { jobIds } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../deps';

type Mailbox = NonNullable<Awaited<ReturnType<typeof loadMailbox>>>;
/** Jobs to enqueue once the message's transaction has committed. */
type Pending = (deps: WorkerDeps) => Promise<void>;

interface Ctx {
  deps: WorkerDeps;
  box: Mailbox;
  /** Our own mailbox addresses: never suppressed, never taken as a bounced recipient. */
  own: Set<string>;
}

// Languages franc may answer with: English, the Indian languages and the common European ones.
// Short Latin-script texts otherwise come back as e.g. Sardinian or Galician.
const LANGS = [
  'eng',
  'hin',
  'mar',
  'guj',
  'ben',
  'pan',
  'urd',
  'tam',
  'tel',
  'kan',
  'mal',
  'spa',
  'fra',
  'deu',
  'por',
  'ita',
];
const MIN_LANG_CHARS = 20;
/** English must trail the best guess by more than this to flag a reply non-English. */
const ENGLISH_MARGIN = 0.9;

/** franc on the text the sender wrote; texts under 20 characters are not judged. */
export function detectLanguage(text: string): {
  nonEnglish: boolean;
  detectedLanguage: string | null;
} {
  const own = stripQuoted(text);
  if (own.length < MIN_LANG_CHARS) return { nonEnglish: false, detectedLanguage: null };
  const best = franc(own, { only: LANGS, minLength: MIN_LANG_CHARS });
  if (best === 'und') return { nonEnglish: false, detectedLanguage: null };
  if (best === 'eng') return { nonEnglish: false, detectedLanguage: 'eng' };
  const eng = francAll(own, { only: LANGS, minLength: MIN_LANG_CHARS }).find(
    ([l]) => l === 'eng',
  )?.[1];
  if (eng !== undefined && eng >= ENGLISH_MARGIN) {
    return { nonEnglish: false, detectedLanguage: 'eng' };
  }
  return { nonEnglish: true, detectedLanguage: best };
}

const NO_FLAGS = {
  isBounce: false,
  bounceType: null,
  isAutoReply: false,
  isComplaint: false,
  nonEnglish: false,
  detectedLanguage: null,
} as const;

const ADDRESS = /[^\s<>"'(),;:[\]]+@[^\s<>"'(),;:[\]]+\.[a-z]{2,}/gi;

/** Distinct addresses in the text (lower-case), minus our own. */
function addressesIn(text: string, own: Set<string>): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(ADDRESS)) {
    const a = bareAddress(m[0].replace(/[.]+$/, ''));
    if (a && !own.has(a)) out.add(a);
  }
  return [...out];
}

/** The addresses among `candidates` that are contacts we actually sent mail to. */
async function mailedContacts(
  tx: DbOrTx,
  candidates: string[],
): Promise<Map<string, { contactId: string; leadIds: string[] }[]>> {
  const out = new Map<string, { contactId: string; leadIds: string[] }[]>();
  for (const a of candidates) {
    const hits = await contactsByEmail(tx, a);
    if (hits.length) out.set(a, hits);
  }
  return out;
}

interface Target {
  email: string;
  leadId: string;
  contactId: string;
}

/** Picks the lead: the header/thread match when it is this contact's, else the most recent. */
function targetFrom(
  email: string,
  hits: { contactId: string; leadIds: string[] }[],
  match: { leadId: string; contactId: string | null } | null,
): Target {
  const same = match && hits.find((h) => h.contactId === match.contactId);
  if (same && match) return { email, leadId: match.leadId, contactId: same.contactId };
  return { email, leadId: hits[0]!.leadIds[0]!, contactId: hits[0]!.contactId };
}

/**
 * Who bounced. A DSN's Final-Recipient is used only when it is a contact we mailed. Without a
 * DSN the text is free-form (detectBounce takes its first address, which can be our own From):
 * use detectBounce's pick if it is a mailed contact, else the single mailed contact named in
 * the text, else the contact of the outbound message the bounce threads on.
 */
async function bounceTarget(
  tx: DbOrTx,
  c: Ctx,
  e: InboundEmail,
  recipient: string | null,
): Promise<Target | null> {
  const match = await matchInbound(tx, c.box.id, e);
  const picked = bareAddress(recipient);
  if (e.deliveryStatus) {
    if (!picked || c.own.has(picked)) return null;
    const hits = await contactsByEmail(tx, picked);
    return hits.length ? targetFrom(picked, hits, match) : null;
  }
  const mailed = await mailedContacts(tx, addressesIn(e.text, c.own));
  if (picked && mailed.has(picked)) return targetFrom(picked, mailed.get(picked)!, match);
  if (mailed.size === 1) {
    const [email, hits] = [...mailed][0]!;
    return targetFrom(email, hits, match);
  }
  if (match && match.via !== 'from' && match.contactId) {
    const email = bareAddress(await contactEmail(tx, match.contactId));
    if (email) return { email, leadId: match.leadId, contactId: match.contactId };
  }
  return null;
}

/**
 * Who complained: the contact of the outbound message the report threads on (or the sender,
 * when the sender is a contact we mailed), else the single mailed contact named in the report.
 */
async function complaintTarget(tx: DbOrTx, c: Ctx, e: InboundEmail): Promise<Target | null> {
  const match = await matchInbound(tx, c.box.id, e);
  if (match?.contactId) {
    const email = bareAddress(await contactEmail(tx, match.contactId));
    if (email && !c.own.has(email)) {
      return { email, leadId: match.leadId, contactId: match.contactId };
    }
  }
  const named = [
    ...(e.deliveryStatus?.finalRecipient ? [e.deliveryStatus.finalRecipient] : []),
    ...addressesIn(e.text, c.own),
  ]
    .map((a) => bareAddress(a))
    .filter((a): a is string => a !== null && !c.own.has(a));
  const mailed = await mailedContacts(tx, [...new Set(named)]);
  if (mailed.size !== 1) return null;
  const [email, hits] = [...mailed][0]!;
  return targetFrom(email, hits, null);
}

/** Every lead a suppressed address was mailed for, plus the matched lead. */
async function leadsOf(tx: DbOrTx, email: string, extra: string | null): Promise<string[]> {
  const ids = (await contactsByEmail(tx, email)).flatMap((h) => h.leadIds);
  return [...new Set([...(extra ? [extra] : []), ...ids])];
}

/** Suppression first, then contacts, then each lead: stage lost, open drafts rejected. */
async function suppressAndClose(
  tx: DbOrTx,
  a: {
    emails: string[];
    reason: 'unsubscribed' | 'complaint';
    contactStatus: 'unsubscribed' | 'do_not_contact';
    leadIds: string[];
    messageId: string | null;
  },
): Promise<void> {
  for (const email of a.emails) {
    await addSuppression(tx, { email, reason: a.reason });
    for (const id of await contactIdsWithEmail(tx, email)) {
      await escalateContactStatus(tx, id, a.contactStatus);
    }
  }
  for (const leadId of a.leadIds) {
    await applyStageEvent(tx, { leadId, event: 'unsubscribed', actor: 'system', reason: a.reason });
    await rejectOpenDrafts(
      tx,
      leadId,
      'compliance',
      a.reason === 'unsubscribed' ? 'system: unsubscribed' : 'system: complaint',
    );
    await recordActivity(tx, {
      leadId,
      actor: 'system',
      type: ACTIVITY_TYPES.suppressed,
      payload: { messageId: a.messageId, reason: a.reason },
    });
  }
}

const classifyJob =
  (messageId: string): Pending =>
  (d) =>
    d.enqueue('classify-reply', 'message', { messageId }, { jobId: jobIds.classify(messageId) });

function logSkip(c: Ctx, e: InboundEmail, msg: string): Pending[] {
  c.deps.logger.info({ mailboxId: c.box.id, providerMsgId: e.providerMsgId }, msg);
  return [];
}

async function complaint(tx: DbOrTx, c: Ctx, e: InboundEmail): Promise<Pending[]> {
  const t = await complaintTarget(tx, c, e);
  if (!t) return logSkip(c, e, 'complaint names no contact we mailed; not stored');
  const messageId = await insertInboundMessage(tx, {
    leadId: t.leadId,
    contactId: t.contactId,
    mailboxId: c.box.id,
    e,
    flags: { ...NO_FLAGS, isComplaint: true },
  });
  if (!messageId) return [];
  await suppressAndClose(tx, {
    emails: [t.email],
    reason: 'complaint',
    contactStatus: 'do_not_contact',
    leadIds: await leadsOf(tx, t.email, t.leadId),
    messageId,
  });
  return [];
}

/** A permanent code in a free-text bounce (5.x.x enhanced status, or SMTP 550-554). */
const PERMANENT_TEXT = /\b5\.\d{1,3}\.\d{1,3}\b|\b55[0-4]\b/;

/** Rescore and, for a bounced first touch, draft to another contact. Ids make it idempotent. */
async function bounceJobs(
  tx: DbOrTx,
  messageId: string,
  leadId: string,
  contactId: string | null,
): Promise<Pending[]> {
  const jobs: Pending[] = [
    (d) =>
      d.enqueue(
        'score',
        'lead',
        { leadId, trigger: 'bounce', messageId },
        { jobId: `score.bounce.${messageId}` },
      ),
  ];
  const sent = contactId ? await outboundToContact(tx, leadId, contactId) : null;
  if (contactId && sent?.firstTouch) {
    const other = await otherEligibleContact(tx, leadId, contactId);
    if (other) {
      jobs.push((d) =>
        d.enqueue(
          'draft',
          'create',
          { leadId, kind: 'follow_up', contactId: other, reason: 'bounce_retry' },
          { jobId: `draft.bounce.${leadId}.${other}` },
        ),
      );
    }
  }
  return jobs;
}

async function bounce(
  tx: DbOrTx,
  c: Ctx,
  e: InboundEmail,
  b: { hard: boolean; recipient: string | null },
): Promise<Pending[]> {
  const t = await bounceTarget(tx, c, e, b.recipient);
  if (!t) return logSkip(c, e, 'bounce names no contact we mailed; not stored');
  // detectBounce calls a text bounce hard when it finds no code; suppression is permanent, so
  // a text bounce is hard only with an explicit permanent code.
  const hard = b.hard && (e.deliveryStatus !== null || PERMANENT_TEXT.test(e.text));
  const bounceType = hard ? 'hard' : 'soft';
  const messageId = await insertInboundMessage(tx, {
    leadId: t.leadId,
    contactId: t.contactId,
    mailboxId: c.box.id,
    e,
    flags: { ...NO_FLAGS, isBounce: true, bounceType },
  });
  if (!messageId) return [];
  await recordActivity(tx, {
    leadId: t.leadId,
    actor: 'system',
    type: ACTIVITY_TYPES.emailBounced,
    payload: { messageId, bounceType },
  });
  if (!hard) return [];
  await addSuppression(tx, { email: t.email, reason: 'bounced' });
  for (const id of await contactIdsWithEmail(tx, t.email)) {
    await escalateContactStatus(tx, id, 'bounced');
  }
  return bounceJobs(tx, messageId, t.leadId, t.contactId);
}

async function unsubscribe(tx: DbOrTx, c: Ctx, e: InboundEmail): Promise<Pending[]> {
  const sender = bareAddress(e.from);
  if (!sender || c.own.has(sender)) {
    return logSkip(c, e, 'unsubscribe without a usable sender address; ignored');
  }
  const match = await matchInbound(tx, c.box.id, e);
  let messageId: string | null = null;
  if (match) {
    messageId = await insertInboundMessage(tx, {
      leadId: match.leadId,
      contactId: match.contactId,
      mailboxId: c.box.id,
      e,
      flags: { ...NO_FLAGS, ...detectLanguage(e.text) },
    });
    if (!messageId) return [];
  }
  // A thread match to a contact we mailed at another address (a forward, a colleague) also
  // suppresses that contact: they are who we mailed, and the opt-out was made in our thread.
  const emails = [sender];
  if (match && match.via !== 'from' && match.contactId) {
    const mailed = bareAddress(await contactEmail(tx, match.contactId));
    if (mailed && !c.own.has(mailed) && !emails.includes(mailed)) emails.push(mailed);
  }
  const leadIds = [
    ...new Set([
      ...(match ? [match.leadId] : []),
      ...(await Promise.all(emails.map((x) => leadsOf(tx, x, null)))).flat(),
    ]),
  ];
  await suppressAndClose(tx, {
    emails,
    reason: 'unsubscribed',
    contactStatus: 'unsubscribed',
    leadIds,
    messageId,
  });
  if (!leadIds.length) logSkip(c, e, 'unsubscribe from an address with no lead; suppressed');
  return [];
}

async function autoReply(tx: DbOrTx, c: Ctx, e: InboundEmail): Promise<Pending[]> {
  const match = await matchInbound(tx, c.box.id, e);
  if (!match) return logSkip(c, e, 'unmatched auto-reply; not stored');
  const messageId = await insertInboundMessage(tx, {
    leadId: match.leadId,
    contactId: match.contactId,
    mailboxId: c.box.id,
    e,
    flags: { ...NO_FLAGS, isAutoReply: true, ...detectLanguage(e.text) },
  });
  if (!messageId) return [];
  await recordActivity(tx, {
    leadId: match.leadId,
    actor: 'system',
    type: ACTIVITY_TYPES.emailAutoReply,
    payload: { messageId },
  });
  return [];
}

async function reply(tx: DbOrTx, c: Ctx, e: InboundEmail): Promise<Pending[]> {
  const match = await matchInbound(tx, c.box.id, e);
  // Decision: unmatched inbound mail is not stored (data minimisation; message.lead_id is
  // required anyway).
  if (!match) return logSkip(c, e, 'unmatched inbound mail; not stored');
  const messageId = await insertInboundMessage(tx, {
    leadId: match.leadId,
    contactId: match.contactId,
    mailboxId: c.box.id,
    e,
    flags: { ...NO_FLAGS, ...detectLanguage(e.text) },
  });
  if (!messageId) return [];
  await applyStageEvent(tx, { leadId: match.leadId, event: 'reply_received', actor: 'system' });
  await recordActivity(tx, {
    leadId: match.leadId,
    actor: 'system',
    type: ACTIVITY_TYPES.emailReceived,
    payload: { messageId, via: match.via },
  });
  await rejectOpenDrafts(tx, match.leadId, 'other', 'system: superseded by reply');
  return [classifyJob(messageId)];
}

async function ingestOne(tx: DbOrTx, c: Ctx, e: InboundEmail): Promise<Pending[]> {
  if (await inboundExists(tx, c.box.id, e.providerMsgId)) {
    // Delivered again: re-queue the jobs a failed enqueue may have lost (job ids dedupe).
    const hb = await storedHardBounce(tx, c.box.id, e.providerMsgId);
    if (hb) return bounceJobs(tx, hb.messageId, hb.leadId, hb.contactId);
    // Delivered again: nothing to store; re-queue a classification that may have been lost.
    const pending = await pendingClassification(tx, c.box.id, e.providerMsgId);
    return pending ? [classifyJob(pending)] : [];
  }
  if (detectComplaint(e)) return complaint(tx, c, e);
  const b = detectBounce(e);
  if (b) return bounce(tx, c, e, b);
  if (detectUnsubscribe(e, c.box.unsubscribeAddress)) return unsubscribe(tx, c, e);
  if (detectAutoReply(e)) return autoReply(tx, c, e);
  return reply(tx, c, e);
}

export function createIngestReplyProcessor(deps: WorkerDeps): Processor<'ingest-reply'> {
  return async (job) => {
    const { mailboxId } = job.data;
    const box = await loadMailbox(deps.db, mailboxId);
    if (!box) {
      deps.logger.warn({ queue: 'ingest-reply', mailboxId }, 'unknown mailbox');
      return;
    }
    const poller = deps.integrations.pollers.get(mailboxId);
    if (!poller) {
      deps.logger.warn({ queue: 'ingest-reply', mailboxId }, 'no poller for mailbox');
      return;
    }
    const { messages, cursor } = await poller.poll(box.pollCursor);
    const c: Ctx = { deps, box, own: await ownAddresses(deps.db) };
    let stored = 0;
    for (const e of messages) {
      try {
        // One transaction per message; its jobs are enqueued after it commits (job ids make
        // them idempotent). Any failure leaves the cursor where it was, so the next poll
        // delivers the message again and the dedupe check skips what was already stored.
        const jobs = await deps.db.transaction((tx) => ingestOne(tx, c, e));
        for (const j of jobs) await j(deps);
        stored++;
      } catch (err) {
        const name = err instanceof Error ? err.name : 'Error';
        const code = (err as { code?: unknown }).code;
        // Not the error itself: driver errors can quote the failing row (addresses, bodies).
        deps.logger.error(
          { queue: 'ingest-reply', mailboxId, providerMsgId: e.providerMsgId, err: { name, code } },
          'inbound message failed; cursor not saved',
        );
        // eslint-disable-next-line preserve-caught-error -- the cause can quote the failing row
        throw new Error(
          `ingest-reply ${mailboxId}: message ${e.providerMsgId} failed (${name}${code ? ` ${String(code)}` : ''})`,
        );
      }
    }
    await saveMailboxCursor(deps.db, mailboxId, cursor, deps.now());
    deps.logger.info(
      { queue: 'ingest-reply', mailboxId, polled: messages.length, processed: stored },
      'mailbox polled',
    );
  };
}
