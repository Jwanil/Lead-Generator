// The send worker: the only code path that sends email (AGENTS hard rule 1).
//
// Contract, in order: inside one transaction lock the draft row, serialise this mailbox's
// cap check (advisory lock), load the gate context, compose the email (approved body plus
// footer and List-Unsubscribe), check it; when blocked record why (and re-enqueue when time
// fixes it); when sendable assertSendable() and claim the draft as `sending`, then commit.
// After the commit assertSendable() again and call Mailer.send() on the next line. A new
// transaction records the message, marks the draft `sent`, moves a first touch to `contacted`
// and writes `email.sent`.
//
// Decision: a draft found in `sending` without a message row (a crash between claim and
// record) is never re-sent automatically, to avoid a double send; Approvals shows it and an
// admin resolves it.
// Decision: mailer failures retry 3 times, 5 minutes apart, through this processor's own
// re-enqueue (`attempt`), so each retry passes the gate again, but only when the mailer says
// the email was definitely not delivered (MailerError `delivered: 'no'`). Any other failure
// (`delivered: 'unknown'`, or an error that is not a MailerError) may have reached the
// recipient: the draft stays in `sending`, `send.blocked ['send_state_unknown']` is recorded,
// and it is never re-sent automatically; an admin confirms it (fix round 1, Task 23 review).
// Every attempt for a draft carries the same Message-ID (`<draftId@sending-domain>`).
import {
  assertSendable,
  checkSendable,
  composeOutbound,
  NotSendableError,
  type BlockReason,
  type SendContext,
} from '@leadgen/core/compliance';
import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { fnv1a32 } from '@leadgen/core/experiments';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { recordActivity, type DbOrTx } from '@leadgen/db/repo/activity';
import { loadPolicy, loadSendContext } from '@leadgen/db/repo/compliance';
import {
  inFlightSendCounts,
  insertOutboundMessage,
  lockDraftForSend,
  lockMailboxSendSlot,
  mailboxOfMessage,
  markDraftStatus,
  outboundMessageForDraft,
  type SendableDraft,
} from '@leadgen/db/repo/send';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import { mailerDelivered, pinnedMessageId, type Mailer } from '@leadgen/integrations/mail';
import type { Processor, WorkerDeps } from '../deps';

/** Mailer failures are retried this many times. */
export const SEND_MAX_ATTEMPTS = 3;
/** Delay before each mailer retry. */
export const SEND_RETRY_DELAY_MS = 300_000;

type SendReason = BlockReason | 'send_state_unknown' | 'mailer_error' | 'mailer_missing';

type Claim =
  | { kind: 'done' }
  | {
      kind: 'claimed';
      d: SendableDraft;
      ctx: SendContext;
      mailer: Mailer;
      mailboxId: string;
      outbound: OutboundEmail;
    };

/** Error text for the log, with anything that looks like an email address removed. */
function redact(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/[^\s<>"'(),;:[\]]+@[^\s<>"'(),;:[\]]+/g, '[address]');
}

/** In-Reply-To, References and the provider thread: replies answer the inbound message, follow-ups the first touch. */
function threading(d: SendableDraft): Pick<OutboundEmail, 'inReplyTo' | 'references' | 'threadId'> {
  const parent =
    d.kind === 'reply' && d.replyTo
      ? { rfc: d.replyTo.rfcMessageId, thread: d.replyTo.threadId, refs: d.replyTo.references }
      : d.kind === 'follow_up' && d.firstTouch
        ? { rfc: d.firstTouch.rfcMessageId, thread: d.firstTouch.threadId, refs: [] }
        : null;
  if (!parent) return {};
  const references = [...new Set([...parent.refs, ...(parent.rfc ? [parent.rfc] : [])])];
  return {
    ...(parent.rfc ? { inReplyTo: parent.rfc } : {}),
    ...(references.length ? { references } : {}),
    ...(parent.thread ? { threadId: parent.thread } : {}),
  };
}

export function createSendProcessor(deps: WorkerDeps): Processor<'send'> {
  const blocked = (db: DbOrTx, d: { id: string; leadId: string }, reasons: SendReason[]) =>
    recordActivity(db, {
      leadId: d.leadId,
      actor: 'system',
      type: ACTIVITY_TYPES.sendBlocked,
      payload: { draftId: d.id, reasons },
    });

  /** Record a sent email: message row, draft `sent`, first-touch stage change, `email.sent`. */
  const recordSent = async (
    tx: DbOrTx,
    d: SendableDraft,
    mailboxId: string,
    messageId: string,
  ): Promise<void> => {
    await markDraftStatus(tx, d.id, 'sent');
    if (d.kind === 'first_touch') {
      await applyStageEvent(tx, { leadId: d.leadId, event: 'first_touch_sent', actor: 'system' });
    }
    await recordActivity(tx, {
      leadId: d.leadId,
      actor: 'system',
      type: ACTIVITY_TYPES.emailSent,
      payload: { draftId: d.id, messageId, kind: d.kind, mailboxId },
    });
  };

  const claim = (draftId: string): Promise<Claim> =>
    deps.db.transaction(async (tx): Promise<Claim> => {
      const d = await lockDraftForSend(tx, draftId);
      if (!d) {
        deps.logger.warn({ queue: 'send', draftId }, 'send: draft missing or has no contact');
        return { kind: 'done' };
      }
      if (d.status === 'sent') return { kind: 'done' };
      if (d.status === 'sending') {
        const messageId = await outboundMessageForDraft(tx, d.id);
        if (messageId) {
          const mailboxId = (await mailboxOfMessage(tx, messageId)) ?? '';
          await recordSent(tx, d, mailboxId, messageId);
          return { kind: 'done' };
        }
        deps.logger.warn(
          { queue: 'send', draftId: d.id, leadId: d.leadId },
          'send: draft in sending without a message row; not re-sending',
        );
        await blocked(tx, d, ['send_state_unknown']);
        return { kind: 'done' };
      }

      // One sender at a time per mailbox from here until commit, so two drafts cannot both
      // pass a cap with one slot left (the claimed draft is counted as in flight).
      const lockedMailboxId = await lockMailboxSendSlot(tx, d.country);
      const now = deps.now();
      const companyDetails = deps.config.companyDetails;
      const policy = await loadPolicy(tx, d.country);
      const base = await loadSendContext(tx, {
        stage: 'send',
        leadId: d.leadId,
        contactId: d.contactId,
        draftId: d.id,
        now,
        companyDetails,
        composed: null,
      });
      if ((base.mailbox?.id ?? null) !== lockedMailboxId) {
        throw new Error(`send: mailbox lock mismatch for draft ${d.id}`);
      }
      const composed =
        policy && base.mailbox
          ? composeOutbound({
              subject: d.subject,
              body: d.body,
              policy,
              companyDetails,
              mailbox: base.mailbox,
              contactEmail: d.contactEmail,
              sourceUrl: d.emailSourceUrl,
            })
          : null;
      const inFlight = await inFlightSendCounts(tx, d.id);
      const ctx: SendContext = {
        ...base,
        composed,
        counts: {
          mailboxNewContactsToday:
            base.counts.mailboxNewContactsToday + inFlight.mailboxNewContacts,
          countrySentToday: base.counts.countrySentToday + inFlight.country,
          campaignSentToday: base.counts.campaignSentToday + inFlight.campaign,
          domainSentLast24h: base.counts.domainSentLast24h + inFlight.domain,
        },
      };

      const r = checkSendable(ctx);
      if (!r.ok) {
        if (r.retryAt) {
          const jitterMax = Math.max(0, Math.floor(deps.config.sendJitterMaxMs));
          const jitter = jitterMax > 0 ? fnv1a32(d.id) % (jitterMax + 1) : 0;
          const at = r.retryAt.getTime() + jitter;
          await deps.enqueue(
            'send',
            'draft',
            { draftId: d.id },
            { jobId: `send.${d.id}.at${at}`, delay: Math.max(0, at - now.getTime()) },
          );
          await recordActivity(tx, {
            leadId: d.leadId,
            actor: 'system',
            type: ACTIVITY_TYPES.sendDeferred,
            payload: { draftId: d.id, reasons: r.reasons, retryAt: new Date(at).toISOString() },
          });
        } else {
          await blocked(tx, d, r.reasons);
        }
        deps.logger.info(
          { queue: 'send', draftId: d.id, leadId: d.leadId, reasons: r.reasons },
          r.retryAt ? 'send deferred' : 'send blocked',
        );
        return { kind: 'done' };
      }

      const mailboxId = ctx.mailbox!.id;
      const mailer = deps.integrations.mailers.get(mailboxId);
      if (!mailer) {
        deps.logger.error({ queue: 'send', draftId: d.id, mailboxId }, 'send: no mailer');
        await blocked(tx, d, ['mailer_missing']);
        return { kind: 'done' };
      }
      // Pinned per draft, so a retry after a definite non-delivery reuses the Message-ID.
      const messageId = pinnedMessageId(d.id, ctx.mailbox!.fromAddress);
      const outbound: OutboundEmail = {
        mailboxId,
        from: ctx.mailbox!.fromAddress,
        to: d.contactEmail,
        subject: ctx.composed!.subject,
        text: ctx.composed!.text,
        headers: { ...ctx.composed!.headers, ...(messageId ? { 'Message-ID': messageId } : {}) },
        ...threading(d),
      };

      assertSendable(ctx); // throws NotSendableError; nothing awaits before the claim below
      await markDraftStatus(tx, d.id, 'sending');
      return { kind: 'claimed', d, ctx, mailer, mailboxId, outbound };
    });

  /**
   * Mailer.send() threw. Definitely not delivered: put the draft back to `approved`, then retry
   * or give up. Possibly delivered: leave it in `sending` for an admin and never retry.
   */
  const failed = async (
    c: Extract<Claim, { kind: 'claimed' }>,
    err: unknown,
    attempt: number,
  ): Promise<void> => {
    const { d } = c;
    if (err instanceof NotSendableError) {
      await deps.db.transaction(async (tx) => {
        await markDraftStatus(tx, d.id, 'approved');
        await blocked(tx, d, err.reasons);
      });
      return;
    }
    const delivered = mailerDelivered(err);
    deps.logger.error(
      {
        queue: 'send',
        draftId: d.id,
        leadId: d.leadId,
        mailboxId: c.mailboxId,
        attempt,
        delivered,
        err: redact(err),
      },
      delivered === 'no'
        ? 'send: mailer failed; not delivered'
        : 'send: mailer failed; delivery unknown, draft left in sending and not retried',
    );
    if (delivered !== 'no') {
      // The draft is already `sending` from the claim; it stays there.
      await blocked(deps.db, d, ['send_state_unknown']);
      return;
    }
    await deps.db.transaction(async (tx) => {
      await markDraftStatus(tx, d.id, 'approved');
      if (attempt < SEND_MAX_ATTEMPTS) {
        const next = attempt + 1;
        await deps.enqueue(
          'send',
          'draft',
          { draftId: d.id, attempt: next },
          { jobId: `send.${d.id}.r${next}`, delay: SEND_RETRY_DELAY_MS },
        );
        await recordActivity(tx, {
          leadId: d.leadId,
          actor: 'system',
          type: ACTIVITY_TYPES.sendDeferred,
          payload: {
            draftId: d.id,
            reasons: ['mailer_error'],
            retryAt: new Date(deps.now().getTime() + SEND_RETRY_DELAY_MS).toISOString(),
            attempt: next,
          },
        });
      } else {
        await blocked(tx, d, ['mailer_error']);
      }
    });
  };

  return async (job) => {
    const { draftId } = job.data;
    const attempt = job.data.attempt ?? 0;
    const c = await claim(draftId);
    if (c.kind !== 'claimed') return;
    const { mailer, outbound, ctx } = c;

    let result: SendResult;
    try {
      assertSendable(ctx);
      result = await mailer.send(outbound);
    } catch (err) {
      await failed(c, err, attempt);
      return;
    }

    try {
      await deps.db.transaction(async (tx) => {
        // Under the mailbox lock, so a concurrent cap check never sees this draft half-way
        // between "in flight" and "recorded" (it reads one or the other, never neither).
        await lockMailboxSendSlot(tx, c.d.country);
        const messageId = await insertOutboundMessage(tx, {
          leadId: c.d.leadId,
          contactId: c.d.contactId,
          draftId: c.d.id,
          mailboxId: c.mailboxId,
          result,
          email: outbound,
          toEmail: c.d.contactEmail,
          model: c.d.model,
          provider: c.d.provider,
          promptVersion: c.d.promptVersion,
          sentAt: ctx.now,
        });
        await recordSent(tx, c.d, c.mailboxId, messageId);
      });
    } catch (err) {
      // Sent but not recorded: the draft stays `sending` and is never re-sent.
      deps.logger.error(
        { queue: 'send', draftId: c.d.id, providerMsgId: result.providerMsgId, err: redact(err) },
        'send: email sent but recording it failed; draft left in sending',
      );
      throw err;
    }
    deps.logger.info(
      { queue: 'send', draftId: c.d.id, leadId: c.d.leadId, providerMsgId: result.providerMsgId },
      'email sent',
    );
  };
}
