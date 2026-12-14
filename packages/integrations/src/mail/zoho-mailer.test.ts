import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { MailerError } from './errors';
import type { OutboundEmail } from './types';
import { smtpDelivered, ZohoMailer } from './zoho-mailer';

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

const rejecting = (err: object) =>
  ({
    sendMail: () => Promise.reject(Object.assign(new Error('smtp said no'), err)),
  }) as unknown as Transporter;

describe('smtpDelivered', () => {
  it.each([
    [{ code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }, 'no'],
    [{ code: 'ENOAUTH', command: 'API' }, 'no'],
    [{ code: 'EDNS', command: 'CONN' }, 'no'],
    [{ code: 'ETLS', command: 'STARTTLS' }, 'no'],
    [{ code: 'ESOCKET', originalCode: 'ECONNREFUSED', command: 'CONN' }, 'no'],
    // Unreachable can also come from an ICMP error on an established socket (after DATA).
    [{ code: 'ESOCKET', originalCode: 'EHOSTUNREACH', command: 'CONN' }, 'unknown'],
    [{ code: 'ESOCKET', originalCode: 'ENETUNREACH', command: 'CONN' }, 'unknown'],
    [{ code: 'ESOCKET', originalCode: 'EHOSTUNREACH', command: 'DATA' }, 'unknown'],
    [{ code: 'ESOCKET', originalCode: 'ENETUNREACH', command: 'DATA' }, 'unknown'],
    [{ code: 'ECONNECTION', originalCode: 'EHOSTUNREACH', command: 'DATA' }, 'unknown'],
    [{ code: 'ESOCKET', originalCode: 'EHOSTUNREACH', command: 'EHLO' }, 'no'],
    [{ code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT', command: 'CONN' }, 'no'],
    [{ code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT', command: 'CONN' }, 'no'],
    [{ code: 'EENVELOPE', responseCode: 550, command: 'MAIL FROM' }, 'no'],
    [{ code: 'EENVELOPE', responseCode: 451, command: 'RCPT TO' }, 'no'],
    [{ code: 'EENVELOPE', responseCode: 554, command: 'DATA' }, 'no'],
    [{ code: 'EPROTOCOL', responseCode: 500, command: 'EHLO' }, 'no'],
    [{ code: 'EMESSAGE', command: 'MAIL FROM' }, 'no'],
    [{ code: 'EMESSAGE', responseCode: 554, command: 'DATA' }, 'unknown'],
    [{ code: 'EMESSAGE', responseCode: 451, command: 'DATA' }, 'unknown'],
    [{ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT', command: 'CONN' }, 'unknown'],
    [{ code: 'ECONNECTION', command: 'CONN' }, 'unknown'],
    [{ code: 'ESOCKET', originalCode: 'ECONNRESET', command: 'CONN' }, 'unknown'],
    [{ code: 'EPROTOCOL', command: 'CONN' }, 'unknown'],
    [{ code: 'ESTREAM', command: 'API' }, 'unknown'],
    [{ code: 'ECONNRESET' }, 'unknown'],
    [{}, 'unknown'],
  ] as const)('%o is %s', (err, expected) => {
    expect(smtpDelivered(Object.assign(new Error('x'), err))).toBe(expected);
  });

  it('non-errors are unknown', () => {
    expect(smtpDelivered(undefined)).toBe('unknown');
    expect(smtpDelivered('boom')).toBe('unknown');
  });

  it.each(['IN', 'US'] as const)(
    'ZohoMailer throws a MailerError carrying the classification (%s)',
    async (country) => {
      const no = await mailer(
        country,
        rejecting({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' }),
      )
        .send(email(country))
        .catch((e: unknown) => e);
      expect(no).toBeInstanceOf(MailerError);
      expect((no as MailerError).delivered).toBe('no');
      expect((no as MailerError).message).toContain('EENVELOPE (SMTP 550)');
      const unknown = await mailer(
        country,
        rejecting({ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT', command: 'CONN' }),
      )
        .send(email(country))
        .catch((e: unknown) => e);
      expect(unknown).toBeInstanceOf(MailerError);
      expect((unknown as MailerError).delivered).toBe('unknown');
    },
  );

  it.each(['IN', 'US'] as const)('uses a pinned Message-ID header (%s)', async (country) => {
    const cc = country.toLowerCase();
    const { t, out } = streamTransport();
    const id = `<draft-${cc}@${cc}.mail.agency.example>`;
    const e = { ...email(country), headers: { ...email(country).headers, 'message-id': id } };
    const a = await mailer(country, t).send(e);
    const b = await mailer(country, t).send(e);
    expect(a).toEqual({ providerMsgId: id, threadId: null, rfcMessageId: id });
    expect(b.rfcMessageId).toBe(id);
    for (const o of out) expect((await simpleParser(o.message)).messageId).toBe(id);
  });
});

/**
 * A scripted SMTP server on 127.0.0.1 (no TLS, no real mail), so the classification is checked
 * against the errors nodemailer really raises at each stage of the session.
 */
type Script = {
  auth?: string;
  mail?: string;
  rcpt?: string;
  data?: string;
  /** reply after the message content ('reset' destroys the socket, 'hang' never replies) */
  end?: string;
};

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function smtpServer(script: Script): Promise<{ port: number; received: () => number }> {
  let received = 0;
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let buf = '';
    let inData = false;
    const say = (line: string) => {
      if (line === 'reset') socket.destroy();
      else if (line !== 'hang') socket.write(`${line}\r\n`);
    };
    socket.on('error', () => undefined);
    socket.write('220 fake.example ESMTP\r\n');
    socket.on('data', (chunk: Buffer) => {
      buf += chunk.toString('latin1');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          buf = buf.slice(end + 5);
          inData = false;
          received++;
          say(script.end ?? '250 2.0.0 queued');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO')) say('250-fake.example\r\n250 AUTH PLAIN LOGIN');
        else if (cmd.startsWith('AUTH')) say(script.auth ?? '235 2.7.0 ok');
        else if (cmd.startsWith('MAIL FROM')) say(script.mail ?? '250 ok');
        else if (cmd.startsWith('RCPT TO')) say(script.rcpt ?? '250 ok');
        else if (cmd === 'DATA') {
          const r = script.data ?? '354 go ahead';
          if (r.startsWith('354')) inData = true;
          say(r);
        } else if (cmd === 'QUIT') {
          say('221 bye');
          socket.end();
        } else say('250 ok');
      }
    });
  });
  servers.push(server);
  server.on('close', () => sockets.forEach((s) => s.destroy()));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return { port: addr.port, received: () => received };
}

function localTransport(port: number): Transporter {
  return nodemailer.createTransport({
    host: '127.0.0.1',
    port,
    secure: false,
    ignoreTLS: true,
    auth: { user: 'outreach@fake.example', pass: 'fake-app-password-123' },
    connectionTimeout: 1000,
    greetingTimeout: 1000,
    socketTimeout: 300,
    logger: false,
  });
}

describe.each(['IN', 'US'] as const)(
  'ZohoMailer against a scripted SMTP server (%s)',
  (country) => {
    const outcome = async (script: Script | 'refused') => {
      let port: number;
      let received = () => 0;
      if (script === 'refused') {
        const s = await smtpServer({});
        port = s.port;
        await new Promise((r) => servers.pop()!.close(r));
      } else {
        const s = await smtpServer(script);
        port = s.port;
        received = s.received;
      }
      const err = await mailer(country, localTransport(port))
        .send(email(country))
        .then(() => null)
        .catch((e: unknown) => e as MailerError);
      return { err, received: received() };
    };

    it('a normal session delivers', async () => {
      const r = await outcome({});
      expect(r.err).toBeNull();
      expect(r.received).toBe(1);
    });

    it.each<[string, Script | 'refused']>([
      ['connection refused', 'refused'],
      ['535 to AUTH', { auth: '535 5.7.8 authentication failed' }],
      ['550 to MAIL FROM', { mail: '550 5.7.1 sender rejected' }],
      ['451 to MAIL FROM', { mail: '451 4.3.0 try later' }],
      ['550 to RCPT TO', { rcpt: '550 5.1.1 no such user' }],
      ['554 to the DATA command', { data: '554 5.5.1 no valid recipients' }],
    ])('%s: delivered "no", nothing received', async (_name, script) => {
      const r = await outcome(script);
      expect(r.err).toBeInstanceOf(MailerError);
      expect(r.err!.delivered).toBe('no');
      expect(r.received).toBe(0);
    });

    it.each<[string, Script]>([
      ['reset after the message content', { end: 'reset' }],
      ['timeout waiting for the reply after the content', { end: 'hang' }],
      ['554 after the message content', { end: '554 5.6.0 message rejected' }],
    ])('%s: delivered "unknown"', async (_name, script) => {
      const r = await outcome(script);
      expect(r.err).toBeInstanceOf(MailerError);
      expect(r.err!.delivered).toBe('unknown');
      expect(r.received).toBe(1);
      expect(`${r.err!.message} ${JSON.stringify(r.err)}`).not.toContain('fake-app-password-123');
    });
  },
);
