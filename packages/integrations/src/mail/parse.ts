import type { InboundEmail } from '@leadgen/core/mail';
import { load } from 'cheerio';
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';

/** Parse a raw RFC 5322 message. Inbound mail is untrusted: nothing here is executed or fetched. */
export async function parseRawEmail(
  raw: Buffer,
  ids: { providerMsgId: string; threadId: string | null },
): Promise<InboundEmail> {
  const mail = await simpleParser(raw);
  const headers = headerMap(mail);
  const contentType = headers['content-type'] ?? 'text/plain';
  let deliveryStatus: InboundEmail['deliveryStatus'] = null;
  let feedbackReport = /report-type\s*=\s*"?feedback-report/i.test(contentType);
  for (const att of mail.attachments) {
    const type = att.contentType.toLowerCase();
    if (type === 'message/delivery-status') {
      deliveryStatus = parseDeliveryStatus(att.content.toString('utf8')) ?? deliveryStatus;
    } else if (type === 'message/feedback-report') {
      feedbackReport = true;
    }
  }
  // mailparser folds message/delivery-status and message/feedback-report parts into `text`
  // rather than exposing them as attachments, so look at the raw MIME as well.
  const rawText = raw.toString('latin1');
  if (deliveryStatus === null && /report-type\s*=\s*"?delivery-status/i.test(contentType)) {
    const part = DSN_PART.exec(rawText)?.[1];
    if (part) deliveryStatus = parseDeliveryStatus(part);
  }
  if (/^content-type:\s*message\/feedback-report/im.test(rawText)) feedbackReport = true;
  return {
    providerMsgId: ids.providerMsgId,
    threadId: ids.threadId,
    rfcMessageId: mail.messageId ?? null,
    inReplyTo: mail.inReplyTo ?? null,
    references: toArray(mail.references),
    from: addresses(mail.from)[0] ?? '',
    to: addresses(mail.to),
    subject: mail.subject ?? '',
    text: bodyText(mail),
    headers,
    contentType,
    receivedAt: mail.date ?? new Date(),
    deliveryStatus,
    feedbackReport,
  };
}

const DSN_PART =
  /^content-type:[ \t]*message\/delivery-status[^\n]*\n(?:[^\n\r][^\n]*\n)*\r?\n([\s\S]*?)(?=\r?\n--)/im;

function toArray(v: string | string[] | undefined): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

function addresses(a: AddressObject | AddressObject[] | undefined): string[] {
  if (!a) return [];
  const list = Array.isArray(a) ? a : [a];
  return list.flatMap((o) => o.value.flatMap((v) => (v.address ? [v.address] : [])));
}

/** Lower-cased header names; the first occurrence wins; folded lines are unfolded. */
function headerMap(mail: ParsedMail): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key, line } of mail.headerLines) {
    const k = key.toLowerCase();
    if (k in out) continue;
    out[k] = line
      .slice(line.indexOf(':') + 1)
      .replace(/\r?\n[ \t]+/g, ' ')
      .trim();
  }
  return out;
}

function bodyText(mail: ParsedMail): string {
  if (mail.text && mail.text.trim() !== '') return mail.text;
  if (typeof mail.html === 'string') {
    const $ = load(mail.html);
    $('script, style, head').remove();
    $('br').replaceWith('\n');
    $('p, div, li, tr').after('\n');
    return $.root()
      .text()
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return '';
}

/** Reads the last per-recipient block that carries an Action field (RFC 3464). */
function parseDeliveryStatus(body: string): NonNullable<InboundEmail['deliveryStatus']> | null {
  let found: NonNullable<InboundEmail['deliveryStatus']> | null = null;
  for (const block of body.split(/\r?\n\r?\n/)) {
    const field = (name: string) =>
      new RegExp(`^${name}:[ \\t]*(.+)$`, 'im').exec(block)?.[1]?.trim() ?? null;
    const action = field('Action');
    if (!action) continue;
    const recipient = field('Final-Recipient')?.replace(/^[^;]*;\s*/, '') ?? null;
    found = {
      action: action.toLowerCase(),
      status: field('Status') ?? '',
      finalRecipient: recipient ? recipient.toLowerCase() : null,
    };
  }
  return found;
}
