import { describe, expect, it } from 'vitest';
import { UNSUBSCRIBE_LINE } from '../compliance';
import type { DraftKind, NeedService } from '../domain';
import type { DraftOutput, Fact } from '../llm-contracts';
import {
  followUpDue,
  pickContact,
  sequenceExhaustedAt,
  validateDraft,
  wordCount,
  WORD_LIMITS,
  type ContactOption,
} from './index';

const facts: Fact[] = [
  { id: 'F1', text: 'No website listed' },
  { id: 'F2', text: 'No online booking' },
];
interface Args {
  kind: DraftKind;
  facts: Fact[];
  allowedOffers: NeedService[];
  meetingLinkUrl: string | null;
}
const base: Args = {
  kind: 'first_touch',
  facts,
  allowedOffers: ['website', 'booking'],
  meetingLinkUrl: 'https://calendar.example/book',
};
const good: DraftOutput = {
  subject: 'A quick idea for your clinic',
  body: 'Hello, I noticed you have no website listed. We build simple sites. Would a short reply help?',
  evidence_refs: ['F1'],
  offer: 'website',
};
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const problems = (o: Partial<DraftOutput>, a: Partial<Args> = {}) => {
  const r = validateDraft({ ...good, ...o }, { ...base, ...a });
  return r.ok ? [] : r.problems;
};

describe('wordCount', () => {
  it('counts whitespace-separated words', () => {
    expect(wordCount('  one two\nthree  ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });
});

describe('validateDraft', () => {
  it('accepts a good first touch', () => {
    expect(validateDraft(good, base)).toEqual({ ok: true });
  });
  it('word limits', () => {
    expect(WORD_LIMITS).toEqual({ first_touch: 120, follow_up: 90, reply: 150 });
    expect(problems({ body: words(120) })).toEqual([]);
    expect(problems({ body: words(121) })).toContain('too_long');
    expect(problems({ body: words(91) }, { kind: 'follow_up' })).toContain('too_long');
    expect(problems({ body: words(151), evidence_refs: [] }, { kind: 'reply' })).toContain(
      'too_long',
    );
    expect(problems({ body: words(150), evidence_refs: [] }, { kind: 'reply' })).toEqual([]);
  });
  it('evidence rules', () => {
    expect(problems({ evidence_refs: [] })).toContain('no_evidence');
    expect(problems({ evidence_refs: ['F1', 'F2', 'F1'] })).toContain('too_many_findings');
    expect(problems({ evidence_refs: ['F9'] })).toContain('unknown_ref');
    expect(problems({ evidence_refs: [] }, { kind: 'reply' })).toEqual([]);
  });
  it('offer must come from the needs', () => {
    expect(problems({ offer: 'ecommerce' })).toContain('offer_not_in_needs');
  });
  it('no footer text or unsubscribe wording', () => {
    expect(problems({ body: `Hello ${UNSUBSCRIBE_LINE}` })).toContain('contains_footer');
    expect(problems({ body: 'Hello, click to Unsubscribe any time' })).toContain('contains_footer');
  });
  it('links: only the meeting link is allowed', () => {
    expect(problems({ body: 'Hello see https://spam.example/x now' })).toContain('contains_link');
    expect(problems({ body: 'Hello see www.spam.example now' })).toContain('contains_link');
    expect(problems({ body: 'Hello book https://calendar.example/book.' })).toEqual([]);
    expect(
      problems({ body: 'Hello book https://calendar.example/book' }, { meetingLinkUrl: null }),
    ).toContain('contains_link');
  });
  it('placeholders', () => {
    for (const body of ['Hello [Name]', 'Hello {{name}}', 'Hello <company>']) {
      expect(problems({ body })).toContain('placeholder_left');
    }
  });
  it('deceptive subjects', () => {
    expect(problems({ subject: 'Re: your website' })).toContain('deceptive_subject');
    expect(problems({ subject: 'URGENT: act now' })).toContain('deceptive_subject');
    expect(problems({ subject: 'Re: your website', evidence_refs: [] }, { kind: 'reply' })).toEqual(
      [],
    );
  });
  it('empty subject or body', () => {
    expect(problems({ body: '   ' })).toEqual(['empty']);
    expect(problems({ subject: '' })).toEqual(['empty']);
  });
});

const c = (o: Partial<ContactOption> & { id: string }): ContactOption => ({
  email: `${o.id}@x.example`,
  status: 'active',
  roleAddress: false,
  mxOk: true,
  emailSourceUrl: 'https://x.example/contact',
  suppressed: false,
  ...o,
});

describe('pickContact', () => {
  it('prefers a role address, then a verified mx', () => {
    expect(pickContact([c({ id: 'a' }), c({ id: 'b', roleAddress: true })], 'US')?.id).toBe('b');
    expect(pickContact([c({ id: 'a', mxOk: null }), c({ id: 'b', mxOk: true })], 'US')?.id).toBe(
      'b',
    );
  });
  it('skips inactive, suppressed, mx-invalid and excluded contacts', () => {
    const all = [
      c({ id: 'a', status: 'bounced', roleAddress: true }),
      c({ id: 'b', suppressed: true }),
      c({ id: 'c', mxOk: false }),
      c({ id: 'd' }),
    ];
    expect(pickContact(all, 'US')?.id).toBe('d');
    expect(pickContact(all, 'US', ['d'])).toBeNull();
  });
  it('IN needs a source url', () => {
    const noSrc = c({ id: 'a', emailSourceUrl: null, roleAddress: true });
    expect(pickContact([noSrc], 'IN')).toBeNull();
    expect(pickContact([noSrc], 'US')?.id).toBe('a');
    expect(pickContact([noSrc, c({ id: 'b' })], 'IN')?.id).toBe('b');
  });
});

describe('follow-up timing', () => {
  const holidays = new Set(['2026-12-25', '2027-01-01']);
  const mon_sat = [1, 2, 3, 4, 5, 6];
  const mon_fri = [1, 2, 3, 4, 5];
  it('IN: +4 business days (Mon-Sat)', () => {
    const t = new Date('2026-12-14T05:30:00Z');
    expect(followUpDue(t, 1, 'Asia/Kolkata', mon_sat, holidays).toISOString()).toBe(
      '2026-12-18T05:30:00.000Z',
    );
  });
  it('US: follow-ups 1 and 2, then exhaustion', () => {
    const t = new Date('2026-12-17T16:00:00Z');
    expect(followUpDue(t, 1, 'America/Chicago', mon_fri, holidays).toISOString()).toBe(
      '2026-12-23T16:00:00.000Z',
    );
    expect(followUpDue(t, 2, 'America/Chicago', mon_fri, holidays).toISOString()).toBe(
      '2027-01-04T16:00:00.000Z',
    );
    expect(
      sequenceExhaustedAt(
        new Date('2027-01-04T16:00:00Z'),
        'America/Chicago',
        mon_fri,
        holidays,
      ).toISOString(),
    ).toBe('2027-01-11T16:00:00.000Z');
  });
});
