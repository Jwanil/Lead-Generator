import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { describe, expect, it } from 'vitest';
import type { OutboundEmail } from './types';
import { ZohoMailer } from './zoho-mailer';

const email = (country: 'IN' | 'US'): OutboundEmail => ({
  mailboxId: country.toLowerCase(),
  from: 'ignored@elsewhere.example',
  to: country === 'IN' ? 'info@sharma-dental.example' : 'owner@austin-plumbing.example',
  subject: country === 'IN' ? 'शर्मा डेंटल: ₹ pricing' : 'Your booking page',
  text: 'Body\n\nReply "unsubscribe" and we will not contact you again.',
  headers: {
    'List-Unsubscribe': `<mailto:unsubscribe-${country.toLowerCase()}@mail.agency.example?subject=unsubscribe>`,
  },
});

/** Captures what was handed to the transport; streamTransport never opens a socket. */
function streamTransport() {
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const out: { envelope: { from: string; to: string[] }; message: Buffer }[] = [];
  const sendMail = t.sendMail.bind(t);
  t.sendMail = (async (opts: Parameters<typeof sendMail>[0]) => {
    const info = (await sendMail(opts)) as unknown as {
      envelope: { from: string; to: string[] };
      message: Buffer;
    };
    out.push(info);
    return info;
  }) as typeof t.sendMail;
  return { t: t as Transporter, out };
}

function mailer(country: 'IN' | 'US', transport: Transporter) {
  const cc = country.toLowerCase();
  return new ZohoMailer({
    mailboxId: cc,
    from: `outreach-${cc}@${cc}.mail.agency.example`,
    host: country === 'IN' ? 'smtp.zoho.in' : 'smtp.zoho.com',
    port: 465,
    user: `outreach-${cc}@${cc}.mail.agency.example`,
    password: 'fake-app-password-123',
    transport,
  });
}

describe('ZohoMailer', () => {
  it('sends plain-text MIME from the mailbox address and returns the Message-ID (US)', async () => {
    const { t, out } = streamTransport();
    const m = mailer('US', t);
    expect(m.provider).toBe('zoho');
    const r = await m.send(email('US'));
    expect(out).toHaveLength(1);
    expect(out[0]!.envelope).toEqual({
      from: 'outreach-us@us.mail.agency.example',
      to: ['owner@austin-plumbing.example'],
    });
    const parsed = await simpleParser(out[0]!.message);
    expect(parsed.from?.text).toBe('outreach-us@us.mail.agency.example');
    expect(
      parsed.headerLines
        .find((l) => l.key === 'list-unsubscribe')
        ?.line.replace(/\r\n[ \t]+/g, ' '),
    ).toMatch(
      /^List-Unsubscribe: <mailto:unsubscribe-(in|us)@mail\.agency\.example\?subject=unsubscribe>$/,
    );
    expect(parsed.html).toBe(false);
    expect(r.rfcMessageId).toMatch(/^<[0-9a-f-]{36}@us\.mail\.agency\.example>$/);
    expect(r).toEqual({
      providerMsgId: r.rfcMessageId,
      threadId: null,
      rfcMessageId: parsed.messageId,
    });
  });

  it('keeps Devanagari and ₹ intact and threads replies (IN)', async () => {
    const { t, out } = streamTransport();
    const r = await mailer('IN', t).send({
      ...email('IN'),
      threadId: 'ignored-by-smtp',
      inReplyTo: '<in1@in.mail.agency.example>',
      references: ['<in1@in.mail.agency.example>'],
    });
    const parsed = await simpleParser(out[0]!.message);
    expect(parsed.subject).toBe('शर्मा डेंटल: ₹ pricing');
    expect(parsed.inReplyTo).toBe('<in1@in.mail.agency.example>');
    expect(r.threadId).toBeNull();
  });

  it('never puts the password in a transport error', async () => {
    const t = {
      sendMail: () =>
        Promise.reject(
          Object.assign(new Error('Invalid login: 535 auth failed for fake-app-password-123'), {
            code: 'EAUTH',
            responseCode: 535,
          }),
        ),
    } as unknown as Transporter;
    const err = (await mailer('US', t)
      .send(email('US'))
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('EAUTH');
    expect(`${err.message} ${String(err.stack)} ${JSON.stringify(err)}`).not.toContain(
      'fake-app-password-123',
    );
  });
});
