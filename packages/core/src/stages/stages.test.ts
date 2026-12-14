import { describe, expect, it } from 'vitest';
import { LEAD_STAGES, type LeadStage } from '../domain';
import { nextStage, TRANSITIONS, type StageEvent } from './index';

const all = LEAD_STAGES as readonly LeadStage[];
const without = (...x: LeadStage[]) => all.filter((s) => !x.includes(s));

const EXPECTED: Record<StageEvent, { from: LeadStage[]; to: LeadStage }> = {
  qualify: { from: ['new'], to: 'qualified' },
  first_touch_approved: { from: ['qualified'], to: 'approved_to_contact' },
  first_touch_sent: { from: ['approved_to_contact'], to: 'contacted' },
  reply_received: { from: ['contacted', 'lost'], to: 'replied' },
  meeting_booked: { from: ['contacted', 'replied'], to: 'meeting_booked' },
  proposal_sent: { from: ['replied', 'meeting_booked'], to: 'proposal_sent' },
  mark_won: { from: ['replied', 'meeting_booked', 'proposal_sent'], to: 'won' },
  mark_lost: {
    from: [
      'qualified',
      'approved_to_contact',
      'contacted',
      'replied',
      'meeting_booked',
      'proposal_sent',
    ],
    to: 'lost',
  },
  not_interested: { from: ['contacted', 'replied', 'meeting_booked', 'proposal_sent'], to: 'lost' },
  unsubscribed: { from: without('won', 'lost', 'disqualified'), to: 'lost' },
  disqualify: { from: without('disqualified'), to: 'disqualified' },
  reopen: { from: ['lost', 'disqualified'], to: 'new' },
};

describe('stage transitions', () => {
  for (const event of Object.keys(EXPECTED) as StageEvent[]) {
    for (const stage of all) {
      const e = EXPECTED[event];
      const want = e.from.includes(stage) ? e.to : null;
      it(`${event} from ${stage} -> ${want ?? 'no change'}`, () => {
        expect(nextStage(stage, event)).toBe(want);
      });
    }
  }

  it('only uses LEAD_STAGES values', () => {
    for (const t of Object.values(TRANSITIONS)) {
      expect(all).toContain(t.to);
      for (const f of t.from) expect(all).toContain(f);
    }
  });
});
