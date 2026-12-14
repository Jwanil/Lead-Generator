import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';
import type { OutboundEmail } from './types';
import { buildMime, newMessageId } from './mime';

const US: OutboundEmail = {
  mailboxId: 'us',
  from: 'outreach-us@mail.agency.example',
  to: 'owner@austin-plumbing.example',
  subject: 'Your booking page on austin-plumbing.example',
  text: 'Hi there,\n\nShort note about your site.\n\nReply "unsubscribe" and we will not contact you again.',
  headers: {
    'List-Unsubscribe': '<mailto:unsubscribe-us@mail.agency.example?subject=unsubscribe>',
  },
};

const IN: OutboundEmail = {
  mailboxId: 'in',
  from: 'outreach-in@mail.agency.example',
  to: 'info@sharma-dental.example',
  subject: 'शर्मा डेंटल: ₹ pricing page',
  text: 'नमस्ते,\n\nFees from ₹1,50,000.\n\nReply "unsubscribe" and we will not contact you again.',
  headers: {
    'List-Unsubscribe': '<mailto:unsubscribe-in@mail.agency.example?subject=unsubscribe>',
  },
  inReplyTo: '<in1@mail.agency.example>',
  references: ['<in0@mail.agency.example>', '<in1@mail.agency.example>'],
};

function headerBlock(raw: Buffer): string {
  const s = raw.toString('utf8');
  return s.slice(0, s.indexOf('\r\n\r\n')).replace(/\r\n[ \t]+/g, ' ');
}

describe('newMessageId', () => {
  it('makes <uuid@sending-domain> from the from address (IN and US)', () => {
    expect(newMessageId('outreach-us@mail.agency.example')).toMatch(
      /^<[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@mail\.agency\.example>$/,
    );
    expect(newMessageId('Outreach IN <outreach-in@In.Mail.Agency.example>')).toMatch(
      /^<[0-9a-f-]{36}@in\.mail\.agency\.example>$/,
    );
    expect(newMessageId('a@x.example')).not.toBe(newMessageId('a@x.example'));
  });

  it('rejects an address with no domain', () => {
    expect(() => newMessageId('no-domain')).toThrow();
  });
});

describe('buildMime', () => {
  it('writes the required headers and a plain-text utf-8 body (US)', async () => {
    const raw = await buildMime(US, { messageId: '<us-1@mail.agency.example>' });
    const h = headerBlock(raw);
    expect(h).toMatch(/^From: outreach-us@mail\.agency\.example$/m);
    expect(h).toMatch(/^To: owner@austin-plumbing\.example$/m);
    expect(h).toMatch(/^Subject: Your booking page on austin-plumbing\.example$/m);
    expect(h).toMatch(/^Message-ID: <us-1@mail\.agency\.example>$/m);
    expect(h).toMatch(/^Date: .+$/m);
    expect(h).toMatch(
      /^List-Unsubscribe: <mailto:unsubscribe-us@mail\.agency\.example\?subject=unsubscribe>$/m,
    );
    expect(h).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m);
    expect(h).not.toMatch(/^In-Reply-To:/m);
    expect(h).not.toMatch(/^References:/m);
    const parsed = await simpleParser(raw);
    expect(parsed.text?.trimEnd()).toBe(US.text);
  });

  it('threads replies and keeps Devanagari and ₹ intact (IN)', async () => {
    const raw = await buildMime(IN, { messageId: '<in-2@mail.agency.example>' });
    const h = headerBlock(raw);
    expect(h).toMatch(/^In-Reply-To: <in1@mail\.agency\.example>$/m);
    expect(h).toMatch(/^References: <in0@mail\.agency\.example> <in1@mail\.agency\.example>$/m);
    expect(h).toMatch(/^Content-Type: text\/plain; charset=utf-8$/m);
    const parsed = await simpleParser(raw);
    expect(parsed.subject).toBe(IN.subject);
    expect(parsed.text?.trimEnd()).toBe(IN.text);
    expect(parsed.messageId).toBe('<in-2@mail.agency.example>');
    expect(
      parsed.headerLines
        .find((l) => l.key === 'list-unsubscribe')
        ?.line.replace(/\r\n[ \t]+/g, ' '),
    ).toMatch(
      /^List-Unsubscribe: <mailto:unsubscribe-(in|us)@mail\.agency\.example\?subject=unsubscribe>$/,
    );
  });

  it.each([
    ['US', US],
    ['IN', IN],
  ])('drops structural caller headers such as Content-Type (%s)', async (_n, base) => {
    const raw = await buildMime(
      {
        ...base,
        headers: {
          ...base.headers,
          'Content-Type': 'text/html',
          'content-transfer-encoding': 'base64',
          Subject: 'hijack',
          'x-campaign': 'c1',
        },
      },
      { messageId: '<m1@mail.agency.example>' },
    );
    const h = headerBlock(raw);
    expect(h).not.toMatch(/text\/html/i);
    expect(h.match(/^content-type:/gim)).toHaveLength(1);
    expect(h).toMatch(/content-type: text\/plain/i);
    expect(h).not.toMatch(/hijack/);
    expect(h).toMatch(/^x-campaign: c1/im);
    expect(h).toMatch(/^list-unsubscribe: /im);
  });

  it('has no HTML part, no images and no tracking pixel (hard rule 9)', async () => {
    for (const e of [US, IN]) {
      const raw = (await buildMime(e, { messageId: '<x@mail.agency.example>' })).toString('utf8');
      expect(raw).not.toContain('<img');
      expect(raw.toLowerCase()).not.toContain('text/html');
      expect(raw.toLowerCase()).not.toContain('multipart/');
      expect(raw.toLowerCase()).not.toContain('image/');
      const parsed = await simpleParser(raw);
      expect(parsed.html).toBe(false);
      expect(parsed.attachments).toHaveLength(0);
    }
  });
});

describe('hard rule guard', () => {
  it('no file in src/mail imports @aws-sdk, postmark or resend', () => {
    const dir = import.meta.dirname;
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    const banned =
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](?:@aws-sdk\/|postmark['"/]|resend['"/])/;
    // Self-check, built by concatenation so this file does not trip its own guard.
    const q = "'";
    expect(`import { Resend } from ${q}res${q.slice(0, 0)}end${q}`).toMatch(banned);
    expect(`await import(${q}@aws-sdk/client-sesv2${q})`).toMatch(banned);
    expect(`require(${q}post${q.slice(0, 0)}mark${q})`).toMatch(banned);
    for (const f of files) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(banned);
    }
  });
});
