// Heuristics over inbound mail. Pure. Quoted text is always stripped before looking for words,
// because replies quote our own footer ("Reply 'unsubscribe' and we will not contact you again.").
import type { InboundEmail } from '../mail';

const CUT_PATTERNS = [/^On .+wrote:\s*$/i, /^-{2,}\s*Original Message\s*-{2,}\s*$/i, /^--\s*$/];

/** Text the sender actually wrote: cut at the first quote header, then drop `>` lines. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (CUT_PATTERNS.some((p) => p.test(line))) break;
    if (/^From: .+/.test(line) && i > 0 && lines[i - 1]!.trim() === '') break;
    // "On Mon, ... <addr>\n wrote:" wrapped over two lines.
    if (/^On .+[^:]$/.test(line) && /^\s*wrote:\s*$/i.test(lines[i + 1] ?? '')) break;
    if (/^\s*>/.test(line)) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

const UNSUB_SUBJECT = /^\s*(re:\s*)?(unsubscribe|remove me|stop)\b/i;
const UNSUB_BODY =
  /^(unsubscribe|stop( emailing| contacting)?|remove me|please remove|do not (contact|email)|don'?t (contact|email)|opt[ -]?out)\b/i;

export function detectUnsubscribe(
  e: Pick<InboundEmail, 'to' | 'subject' | 'text'>,
  unsubscribeAddress: string,
): boolean {
  const addr = unsubscribeAddress.trim().toLowerCase();
  if (
    addr &&
    e.to.some(
      (t) =>
        t
          .replace(/^.*<|>.*$/g, '')
          .trim()
          .toLowerCase() === addr,
    )
  )
    return true;
  if (UNSUB_SUBJECT.test(e.subject)) return true;
  const first = stripQuoted(e.text)
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '');
  return first !== undefined && UNSUB_BODY.test(first);
}

function header(e: InboundEmail, name: string): string | undefined {
  const k = Object.keys(e.headers).find((h) => h.toLowerCase() === name);
  return k === undefined ? undefined : e.headers[k];
}

export function detectBounce(e: InboundEmail): { hard: boolean; recipient: string | null } | null {
  if (e.deliveryStatus) {
    const { action, status, finalRecipient } = e.deliveryStatus;
    if (action.toLowerCase() === 'failed' || /^[45]\./.test(status)) {
      const recipient = finalRecipient ? finalRecipient.replace(/^[^;]*;\s*/, '').trim() : null;
      return { hard: status.startsWith('5'), recipient: recipient || null };
    }
    return null;
  }
  if (/^(mailer-daemon|postmaster)@/i.test(e.from.replace(/^.*<|>$/g, '').trim())) {
    const m = /\b([45])\.\d{1,3}\.\d{1,3}\b/.exec(e.text) ?? /\b([45])\d\d\b/.exec(e.text);
    const hard = m ? m[1] === '5' : true;
    const r = /<?([^\s<>@]+@[^\s<>@]+\.[^\s<>@.]+)>?/.exec(e.text);
    return { hard, recipient: r ? r[1]!.replace(/[.,;:]+$/, '') : null };
  }
  return null;
}

export function detectAutoReply(e: InboundEmail): boolean {
  const auto = header(e, 'auto-submitted');
  if (auto !== undefined && auto.trim().toLowerCase() !== 'no') return true;
  if (header(e, 'x-autoreply') !== undefined || header(e, 'x-autorespond') !== undefined)
    return true;
  const prec = header(e, 'precedence')?.trim().toLowerCase();
  if (prec === 'bulk' || prec === 'auto_reply' || prec === 'junk') return true;
  return /^\s*(re:\s*)?(out of office|automatic reply|auto(matic)?[ -]?reply|autoreply)\b/i.test(
    e.subject,
  );
}

export function detectComplaint(e: InboundEmail): boolean {
  return e.feedbackReport || /report-type=feedback-report/i.test(e.contentType);
}

const strip = (s: string) => s.trim().replace(/^<|>$/g, '');

export function threadKeys(e: InboundEmail): { threadId: string | null; rfcIds: string[] } {
  const ids = [e.inReplyTo, ...e.references]
    .filter((x): x is string => typeof x === 'string')
    .flatMap((x) => x.split(/\s+/))
    .map(strip)
    .filter((x) => x !== '');
  return { threadId: e.threadId, rfcIds: [...new Set(ids)] };
}
