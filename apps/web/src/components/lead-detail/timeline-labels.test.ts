import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en/LeadDetail.json';
import { blockReasons, lookupLabel, messageKey } from './timeline-labels';

function nested(path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], messages.timeline);
}
const t = Object.assign((k: string) => String(nested(k)), {
  has: (k: string) => typeof nested(k) === 'string',
});

describe('timeline labels', () => {
  it('maps dots to underscores', () => {
    expect(messageKey('email.sent')).toBe('email_sent');
    expect(messageKey('note')).toBe('note');
  });
  it('resolves dotted activity types and block reasons to their labels', () => {
    expect(lookupLabel(t, 'type', 'email.sent')).toBe('Email sent');
    expect(lookupLabel(t, 'type', 'send.blocked')).toBe('Send blocked');
    expect(lookupLabel(t, 'reason', 'not_approved')).toBe('Not approved');
    expect(lookupLabel(t, 'reason', 'email_suppressed')).toBe('Email suppressed');
  });
  it('falls back to the raw value for an unknown type', () => {
    expect(lookupLabel(t, 'type', 'brand.new')).toBe('brand.new');
  });
  it('reads string reasons only', () => {
    expect(blockReasons({ reasons: ['not_approved', 3] })).toEqual(['not_approved']);
    expect(blockReasons({})).toEqual([]);
  });
});
