import { describe, expect, it } from 'vitest';
import { WHATSAPP_OFFER_LINE, meetingLinkLine } from './index';

describe('mail copy helpers', () => {
  it('meetingLinkLine', () => {
    expect(meetingLinkLine('https://calendar.example/book')).toBe(
      'If it helps, you can pick a time here: https://calendar.example/book',
    );
  });
  it('WHATSAPP_OFFER_LINE', () => {
    expect(WHATSAPP_OFFER_LINE).toBe(
      'If WhatsApp is easier for you, reply with the best number and we can continue there.',
    );
  });
});
