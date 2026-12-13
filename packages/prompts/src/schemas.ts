import { z } from 'zod';
import { NEED_SERVICES } from '@leadgen/core/domain';
import {
  REPLY_INTENTS,
  type AnalyzeNeedsOutput,
  type ClassifyReplyOutput,
  type DraftOutput,
} from '@leadgen/core/llm-contracts';

// Zod schemas for the v1 LLM outputs. Strict objects: unknown keys fail, so a provider has to
// return exactly the contract (the CLI and API providers do one repair retry on failure).

const factRef = z.string().regex(/^F\d+$/);
const subject = z.string().min(1).max(120);
const body = z.string().min(1).max(2000);

export const analyzeNeedsV1Schema: z.ZodType<AnalyzeNeedsOutput> = z.strictObject({
  needs: z.array(
    z.strictObject({
      service: z.enum(NEED_SERVICES),
      evidence: z.string(),
      evidence_refs: z.array(factRef),
      confidence: z.number().min(0).max(1),
    }),
  ),
  business_size_estimate: z.enum(['solo', 'small', 'medium', 'large']),
  digital_maturity: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  best_angle: z.string(),
  do_not_contact_reason: z.string().nullable(),
});

export const draftV1Schema: z.ZodType<DraftOutput> = z.strictObject({
  subject,
  body,
  evidence_refs: z.array(factRef),
  offer: z.enum(NEED_SERVICES),
});

export const classifyReplyV1Schema: z.ZodType<ClassifyReplyOutput> = z.strictObject({
  intent: z.enum(REPLY_INTENTS),
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  asks: z.strictObject({ price: z.boolean(), timeline: z.boolean(), scope: z.boolean() }),
  budget_mentioned: z.boolean(),
  decision_maker_present: z.boolean(),
  not_now_until: z.iso.date().nullable(),
  objections: z.array(z.enum(['price', 'has_vendor', 'timing', 'other'])),
  language: z.string(),
  non_english: z.boolean(),
  suggested_next_action: z.enum([
    'reply',
    'schedule_follow_up',
    'book_meeting',
    'close_lost',
    'suppress',
    'none',
  ]),
  suggested_reply: z.strictObject({ subject, body }).nullable(),
  wants_whatsapp: z.boolean(),
  wants_meeting_link: z.boolean(),
});
