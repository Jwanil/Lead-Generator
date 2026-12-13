import { randomUUID } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { OutboundEmail } from '@leadgen/core/mail';

/**
 * The RFC 5322 message for one outbound email, built with nodemailer's MailComposer.
 * Plain text only (hard rule 9): no HTML part, no images, no attachments, so there is no
 * place for a tracking pixel. `List-Unsubscribe` and any other entries of `e.headers` are
 * copied as given; the compliance gate (not this function) checks they are present.
 */
export async function buildMime(e: OutboundEmail, o: { messageId: string }): Promise<Buffer> {
  const composer = new MailComposer({
    from: e.from,
    to: e.to,
    subject: e.subject,
    text: e.text,
    textEncoding: 'quoted-printable',
    messageId: o.messageId,
    date: new Date(),
    headers: { ...e.headers },
    ...(e.inReplyTo ? { inReplyTo: e.inReplyTo } : {}),
    ...(e.references && e.references.length > 0 ? { references: e.references } : {}),
  });
  return composer.compile().build();
}

/** `<uuid@sending-domain>`, the domain taken from the from address (lower-cased). */
export function newMessageId(fromAddress: string): string {
  const addr = /<([^>]+)>/.exec(fromAddress)?.[1] ?? fromAddress;
  const at = addr.lastIndexOf('@');
  const domain =
    at >= 0
      ? addr
          .slice(at + 1)
          .trim()
          .toLowerCase()
      : '';
  if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain)) {
    throw new Error('newMessageId: the from address has no valid domain');
  }
  return `<${randomUUID()}@${domain}>`;
}
