import type { NeedService, SizeBand } from '../domain';

// Output contracts of the three LLM tasks. The Zod schemas live in @leadgen/prompts/schemas.
// Decision: `evidence_refs` (fact ids) extends ARCHITECTURE §7's schema, so the "claims without
// evidence are dropped" validator can check facts mechanically.

/** A numbered fact given to the model; ids are `F1` … `Fn`. */
export interface Fact {
  id: string;
  text: string;
}

export interface AnalyzeNeedsOutput {
  needs: { service: NeedService; evidence: string; evidence_refs: string[]; confidence: number }[];
  business_size_estimate: SizeBand;
  digital_maturity: 1 | 2 | 3 | 4 | 5;
  best_angle: string;
  do_not_contact_reason: string | null;
}

export interface DraftOutput {
  subject: string;
  body: string;
  evidence_refs: string[];
  offer: NeedService;
}

export const REPLY_INTENTS = [
  'interested',
  'meeting_request',
  'question',
  'not_now',
  'objection',
  'not_interested',
  'unsubscribe',
  'complaint',
  'auto_reply',
  'other',
] as const;
export type ReplyIntent = (typeof REPLY_INTENTS)[number];

export interface ClassifyReplyOutput {
  intent: ReplyIntent;
  sentiment: 'positive' | 'neutral' | 'negative';
  asks: { price: boolean; timeline: boolean; scope: boolean };
  budget_mentioned: boolean;
  decision_maker_present: boolean;
  /** YYYY-MM-DD */
  not_now_until: string | null;
  objections: ('price' | 'has_vendor' | 'timing' | 'other')[];
  language: string;
  non_english: boolean;
  suggested_next_action:
    'reply' | 'schedule_follow_up' | 'book_meeting' | 'close_lost' | 'suppress' | 'none';
  suggested_reply: { subject: string; body: string } | null;
  wants_whatsapp: boolean;
  wants_meeting_link: boolean;
}
