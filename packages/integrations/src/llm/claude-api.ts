import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { estimateCostUsd, type BudgetGuard, type UsageRecorder } from '@leadgen/core/usage';
import {
  LlmOutputInvalidError,
  LlmRateLimitedError,
  LlmRefusalError,
  MODEL_FOR_TASK,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type LlmTask,
} from './types';

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const DEFAULT_RETRY_MS = 60_000;

export class ClaudeApiProvider implements LlmProvider {
  readonly name = 'claude-api' as const;
  private readonly client: Anthropic;
  constructor(
    private readonly o: { apiKey: string; usage: UsageRecorder & BudgetGuard; client?: Anthropic },
  ) {
    this.client = o.client ?? new Anthropic({ apiKey: o.apiKey, maxRetries: 0 });
  }

  async run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>> {
    const model = MODEL_FOR_TASK[task];
    await this.o.usage.assertWithinBudget('claude_api', task);

    const base = {
      model,
      max_tokens: 4096,
      system: [
        { type: 'text' as const, text: req.system, cache_control: { type: 'ephemeral' as const } },
      ],
      messages: [{ role: 'user' as const, content: req.prompt }],
      output_config: {
        format: zodOutputFormat(schema),
        effort: task === 'classify_reply' ? ('low' as const) : ('medium' as const),
      },
    };

    let message;
    try {
      // Haiku 5.5 has no server-side fallback; Sonnet uses the default fallback chain.
      message =
        task === 'classify_reply'
          ? await this.client.messages.parse(base)
          : await this.client.beta.messages.parse({
              ...base,
              betas: [FALLBACK_BETA],
              fallbacks: 'default',
            });
    } catch (e) {
      if (e instanceof Anthropic.APIError && (e.status === 429 || e.status === 529)) {
        const header = e.headers?.get?.('retry-after');
        const secs = header ? Number(header) : NaN;
        throw new LlmRateLimitedError(
          `Claude API ${e.status}`,
          Number.isFinite(secs) ? secs * 1000 : DEFAULT_RETRY_MS,
        );
      }
      if (e instanceof Anthropic.AnthropicError && !(e instanceof Anthropic.APIError)) {
        throw new LlmOutputInvalidError(`Claude API output invalid: ${e.message.slice(0, 300)}`);
      }
      throw e;
    }

    const usage = {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
    await this.o.usage.record({
      provider: 'claude_api',
      endpoint: task,
      units: 1,
      costUsd: estimateCostUsd('claude_api', task, 1, {
        model,
        input: usage.inputTokens,
        output: usage.outputTokens,
      }),
    });

    if (message.stop_reason === 'refusal') throw new LlmRefusalError();
    const output = message.parsed_output as unknown;
    const parsed = schema.safeParse(output);
    if (!parsed.success) {
      throw new LlmOutputInvalidError(
        `Claude API output invalid: ${parsed.error.message.slice(0, 300)}`,
      );
    }
    return {
      output: parsed.data,
      model,
      provider: 'claude-api',
      promptVersion: req.promptVersion,
      usage,
    };
  }
}
