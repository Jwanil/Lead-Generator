import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRawEmail } from './parse';

const fx = (n: string) => readFile(join(__dirname, 'fixtures', n));
const ids = { providerMsgId: 'm1', threadId: 't1' };

describe('parseRawEmail', () => {
  it('parses an IN Hinglish reply: headers, threading, UTF-8 text', async () => {
    const e = await parseRawEmail(await fx('reply-in-hinglish.eml'), ids);
    expect(e.providerMsgId).toBe('m1');
    expect(e.threadId).toBe('t1');
    expect(e.from).toBe('rahul@sharma-dental.example');
    expect(e.to).toEqual(['outreach@leadgen.example']);
    expect(e.subject).toBe('Re: Aapki website ke baare mein');
    expect(e.rfcMessageId).toBe('<CAF123in@mail.sharma-dental.example>');
    expect(e.inReplyTo).toBe('<out-1001@leadgen.example>');
    expect(e.references).toEqual(['<out-0999@leadgen.example>', '<out-1001@leadgen.example>']);
    expect(e.text).toContain('धन्यवाद');
    expect(e.headers['message-id']).toBe('<CAF123in@mail.sharma-dental.example>');
    expect(e.headers['in-reply-to']).toBe('<out-1001@leadgen.example>');
    expect(Object.keys(e.headers).every((k) => k === k.toLowerCase())).toBe(true);
    expect(e.receivedAt.toISOString()).toBe('2026-11-03T04:45:00.000Z');
    expect(e.deliveryStatus).toBeNull();
    expect(e.feedbackReport).toBe(false);
  });

  it('falls back to HTML converted to text for a US reply', async () => {
    const e = await parseRawEmail(await fx('reply-us.eml'), {
      providerMsgId: 'm2',
      threadId: null,
    });
    expect(e.threadId).toBeNull();
    expect(e.to).toEqual(['outreach@leadgen.example', 'second@leadgen.example']);
    expect(e.text).toContain('Sounds good, send me');
    expect(e.text).toContain('pricing');
    expect(e.text).not.toContain('<b>');
    expect(e.references).toEqual(['<out-2002@leadgen.example>']);
    expect(e.contentType).toContain('text/html');
  });

  it('fills deliveryStatus from a DSN message/delivery-status part', async () => {
    const e = await parseRawEmail(await fx('dsn-bounce.eml'), ids);
    expect(e.contentType).toContain('report-type=delivery-status');
    expect(e.deliveryStatus).toEqual({
      action: 'failed',
      status: '5.1.1',
      finalRecipient: 'gone@dead-shop.example',
    });
    expect(e.feedbackReport).toBe(false);
  });

  it('flags a feedback-report message', async () => {
    const e = await parseRawEmail(await fx('arf-complaint.eml'), ids);
    expect(e.feedbackReport).toBe(true);
    expect(e.deliveryStatus).toBeNull();
  });

  it('tolerates a message with missing optional headers', async () => {
    const e = await parseRawEmail(Buffer.from('Subject: hi\r\n\r\nbody'), ids);
    expect(e.from).toBe('');
    expect(e.to).toEqual([]);
    expect(e.inReplyTo).toBeNull();
    expect(e.rfcMessageId).toBeNull();
    expect(e.references).toEqual([]);
    expect(e.text.trim()).toBe('body');
  });
});
