import { describe, expect, it } from 'vitest';
import type { InboundEmail } from '../mail';
import {
  detectAutoReply,
  detectBounce,
  detectComplaint,
  detectUnsubscribe,
  stripQuoted,
  threadKeys,
} from './index';

const UNSUB = 'unsubscribe-us@example.com';
const mail = (o: Partial<InboundEmail> = {}): InboundEmail => ({
  providerMsgId: 'm1',
  threadId: null,
  rfcMessageId: '<a@x.example>',
  inReplyTo: null,
  references: [],
  from: 'info@sample-dental.example',
  to: ['outreach@example.com'],
  subject: 'Re: hello',
  text: 'hi',
  headers: {},
  contentType: 'text/plain',
  receivedAt: new Date('2026-12-14T10:00:00Z'),
  deliveryStatus: null,
  feedbackReport: false,
  ...o,
});
const FOOTER = "> Reply 'unsubscribe' and we will not contact you again.";

describe('detectUnsubscribe', () => {
  it('IN reply "unsubscribe"', () => {
    expect(detectUnsubscribe(mail({ text: 'unsubscribe' }), UNSUB)).toBe(true);
  });
  it('US reply "Please remove me from your list"', () => {
    expect(detectUnsubscribe(mail({ text: 'Please remove me from your list' }), UNSUB)).toBe(true);
  });
  it('message to the unsubscribe address', () => {
    expect(
      detectUnsubscribe(mail({ to: ['Unsub <Unsubscribe-US@example.com>'], text: 'x' }), UNSUB),
    ).toBe(true);
  });
  it('subject "Re: unsubscribe"', () => {
    expect(detectUnsubscribe(mail({ subject: 'Re: unsubscribe', text: 'thanks' }), UNSUB)).toBe(
      true,
    );
  });
  it('ignores quoted footer', () => {
    const text = `Sounds interesting, what would a new site cost?\n\nOn Mon, Dec 14, 2026 at 10:00 AM Outreach <o@example.com> wrote:\n> Hi,\n${FOOTER}\n`;
    expect(detectUnsubscribe(mail({ text }), UNSUB)).toBe(false);
  });
  it('ignores quoted footer after Outlook original message', () => {
    const text = `Sounds interesting, what would a new site cost?\n\n-----Original Message-----\nFrom: Outreach\nReply 'unsubscribe' and we will not contact you again.`;
    expect(detectUnsubscribe(mail({ text }), UNSUB)).toBe(false);
  });
  it('ignores a footer that only appears inside > lines', () => {
    expect(detectUnsubscribe(mail({ text: `Tell me more\n${FOOTER}` }), UNSUB)).toBe(false);
  });
});

describe('stripQuoted', () => {
  it('cuts at signature delimiter, From: after blank line, and wrapped On..wrote', () => {
    expect(stripQuoted('Hello\n-- \nSig')).toBe('Hello');
    expect(stripQuoted('Hello\n\nFrom: a@b.example\nold')).toBe('Hello');
    expect(
      stripQuoted('Hello\nOn Mon, Dec 14, 2026 at 10:00 AM Outreach <o@example.com>\nwrote:\n> x'),
    ).toBe('Hello');
  });
  it('drops > lines', () => {
    expect(stripQuoted('a\n> b\nc')).toBe('a\nc');
  });
});

describe('detectBounce', () => {
  it('hard DSN', () => {
    const e = mail({
      deliveryStatus: {
        action: 'failed',
        status: '5.1.1',
        finalRecipient: 'rfc822; info@sample-dental.example',
      },
    });
    expect(detectBounce(e)).toEqual({ hard: true, recipient: 'info@sample-dental.example' });
  });
  it('soft DSN', () => {
    const e = mail({
      deliveryStatus: { action: 'failed', status: '4.2.2', finalRecipient: 'rfc822; a@b.example' },
    });
    expect(detectBounce(e)?.hard).toBe(false);
  });
  it('mailer-daemon text', () => {
    const e = mail({
      from: 'MAILER-DAEMON@mx.example',
      text: '550 5.1.1 User unknown: <x@sample-plumbing.example>',
    });
    expect(detectBounce(e)).toEqual({ hard: true, recipient: 'x@sample-plumbing.example' });
  });
  it('normal reply', () => {
    expect(detectBounce(mail())).toBeNull();
  });
});

describe('detectAutoReply', () => {
  it.each([
    [{ 'Auto-Submitted': 'auto-replied' }, 'Re: hi', true],
    [{ 'X-Autoreply': 'yes' }, 'Re: hi', true],
    [{ Precedence: 'bulk' }, 'Re: hi', true],
    [{}, 'Out of Office: back Monday', true],
    [{}, 'Automatic reply: hi', true],
    [{ 'Auto-Submitted': 'no' }, 'Re: hi', false],
    [{}, 'Re: hi', false],
  ])('%j %s', (headers, subject, want) => {
    expect(detectAutoReply(mail({ headers, subject }))).toBe(want);
  });
});

describe('detectComplaint', () => {
  it('feedbackReport or content type', () => {
    expect(detectComplaint(mail({ feedbackReport: true }))).toBe(true);
    expect(
      detectComplaint(mail({ contentType: 'multipart/report; report-type=feedback-report' })),
    ).toBe(true);
    expect(detectComplaint(mail())).toBe(false);
  });
});

describe('threadKeys', () => {
  it('strips angle brackets and dedupes', () => {
    const e = mail({ threadId: 't1', inReplyTo: '<a@x>', references: ['<b@x>', '<a@x>'] });
    expect(threadKeys(e)).toEqual({ threadId: 't1', rfcIds: ['a@x', 'b@x'] });
  });
});
