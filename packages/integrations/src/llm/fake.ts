import type { z } from 'zod';
import { NEED_SERVICES, type NeedService } from '@leadgen/core/domain';
import type {
  AnalyzeNeedsOutput,
  ClassifyReplyOutput,
  DraftOutput,
  ReplyIntent,
} from '@leadgen/core/llm-contracts';
import {
  LlmOutputInvalidError,
  MODEL_FOR_TASK,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type LlmTask,
} from './types';

interface ParsedFact {
  id: string;
  text: string;
  service: NeedService;
}

const unescapeUntrusted = (s: string): string => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>');

/** Fact lines ("F1: text [service:booking]") from the prompt's <facts> block. */
function parseFacts(prompt: string): ParsedFact[] {
  const block = (/<facts>([\s\S]*?)<\/facts>/.exec(prompt)?.[1] ?? '').replace(
    /<\/?untrusted_data[^>]*>/g,
    '',
  );
  const facts: ParsedFact[] = [];
  for (const line of unescapeUntrusted(block).split('\n')) {
    const m = /^\s*(F\d+)\s*[:.)-]\s*(.*)$/.exec(line);
    if (!m) continue;
    const text = m[2] ?? '';
    const tag = /\[service:([a-z_]+)\]/.exec(text)?.[1];
    const service = NEED_SERVICES.find((s) => s === tag) ?? 'website';
    facts.push({
      id: m[1] ?? '',
      text: text.replace(/\s*\[service:[a-z_]+\]/, '').trim(),
      service,
    });
  }
  return facts;
}

/** The reply text (untrusted_data name="reply"), without quoted lines. */
function parseReply(prompt: string): string {
  const raw =
    /<untrusted_data name="reply">([\s\S]*?)<\/untrusted_data>/.exec(prompt)?.[1] ?? prompt;
  return unescapeUntrusted(raw)
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('>'))
    .join('\n');
}

function analyzeNeeds(req: LlmRequest): AnalyzeNeedsOutput {
  return {
    needs: parseFacts(req.prompt).map((f) => ({
      service: f.service,
      evidence: f.text,
      evidence_refs: [f.id],
      confidence: 0.7,
    })),
    business_size_estimate: 'small',
    digital_maturity: 2,
    best_angle: 'Modernise their online presence',
    do_not_contact_reason: null,
  };
}

function draft(req: LlmRequest): DraftOutput {
  const facts = parseFacts(req.prompt);
  const first = facts[0];
  const offer = first?.service ?? 'website';
  const observation = first ? first.text.slice(0, 120) : 'your online presence';
  return {
    subject: 'A quick idea for your business',
    body: `Hello, I noticed ${observation} (${first?.id ?? 'F1'}). We help local businesses with ${offer.replaceAll('_', ' ')}. Would a short reply with your thoughts be useful? No problem if not.`,
    evidence_refs: first ? [first.id] : [],
    offer,
  };
}

function classifyReply(req: LlmRequest): ClassifyReplyOutput {
  const text = parseReply(req.prompt);
  const hasNo = /not interested/i.test(text);
  let intent: ReplyIntent = 'other';
  if (/^\s*unsubscribe/im.test(text)) intent = 'unsubscribe';
  else if (hasNo) intent = 'not_interested';
  else if (/meet|call|calendar/i.test(text)) intent = 'meeting_request';
  else if (/interest/i.test(text)) intent = 'interested';
  else if (/cost|price|quote/i.test(text)) intent = 'question';
  const devanagari = /[ऀ-ॿ]/.test(text);
  const positive = intent === 'interested' || intent === 'meeting_request';
  return {
    intent,
    sentiment: positive
      ? 'positive'
      : intent === 'not_interested' || intent === 'unsubscribe'
        ? 'negative'
        : 'neutral',
    asks: { price: /cost|price|quote/i.test(text), timeline: false, scope: false },
    budget_mentioned: false,
    decision_maker_present: false,
    not_now_until: null,
    objections: [],
    language: devanagari ? 'hi' : 'en',
    non_english: devanagari,
    suggested_next_action: positive
      ? intent === 'meeting_request'
        ? 'book_meeting'
        : 'reply'
      : intent === 'unsubscribe'
        ? 'suppress'
        : intent === 'not_interested'
          ? 'close_lost'
          : 'none',
    suggested_reply: positive
      ? {
          subject: 'Thanks for getting back to us',
          body: 'Thanks for your reply. Happy to share more details whenever suits you.',
        }
      : null,
    wants_whatsapp: false,
    wants_meeting_link: intent === 'meeting_request',
  };
}

const DEFAULTS: Record<LlmTask, (req: LlmRequest) => unknown> = {
  analyze_needs: analyzeNeeds,
  draft,
  classify_reply: classifyReply,
};

export class FakeLlmProvider implements LlmProvider {
  readonly name = 'fake' as const;
  constructor(
    private readonly o: {
      responders?: Partial<Record<LlmTask, (req: LlmRequest) => unknown>>;
    } = {},
  ) {}
  async run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>> {
    const raw = (this.o.responders?.[task] ?? DEFAULTS[task])(req);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new LlmOutputInvalidError(`Fake ${task} output invalid: ${parsed.error.message}`);
    }
    return {
      output: parsed.data,
      model: MODEL_FOR_TASK[task],
      provider: 'fake',
      promptVersion: req.promptVersion,
      usage: null,
    };
  }
}
