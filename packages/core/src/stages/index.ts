// Lead stage machine. Pure: the only place the allowed transitions are defined. Nothing writes
// lead.stage except applyStageEvent() in @leadgen/db/repo/stages, which uses nextStage().
import { LEAD_STAGES, type LeadStage } from '../domain';

export type StageEvent =
  | 'qualify'
  | 'first_touch_approved'
  | 'first_touch_sent'
  | 'reply_received'
  | 'meeting_booked'
  | 'proposal_sent'
  | 'mark_won'
  | 'mark_lost'
  | 'not_interested'
  | 'unsubscribed'
  | 'disqualify'
  | 'reopen';

const ALL = LEAD_STAGES;
const except = (...out: LeadStage[]): readonly LeadStage[] => ALL.filter((s) => !out.includes(s));

export const TRANSITIONS: Record<StageEvent, { from: readonly LeadStage[]; to: LeadStage }> = {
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
  not_interested: {
    from: ['contacted', 'replied', 'meeting_booked', 'proposal_sent'],
    to: 'lost',
  },
  unsubscribed: { from: except('won', 'lost', 'disqualified'), to: 'lost' },
  disqualify: { from: except('disqualified'), to: 'disqualified' },
  reopen: { from: ['lost', 'disqualified'], to: 'new' },
};

/** null = event does not apply (no change) */
export function nextStage(from: LeadStage, event: StageEvent): LeadStage | null {
  const t = TRANSITIONS[event];
  return t.from.includes(from) ? t.to : null;
}

export class StageTransitionError extends Error {}
