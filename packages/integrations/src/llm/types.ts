import type { z } from 'zod';

export type LlmTask = 'analyze_needs' | 'draft' | 'classify_reply';

export const MODEL_FOR_TASK: Record<LlmTask, string> = {
  analyze_needs: 'claude-sonnet-5-5',
  draft: 'claude-sonnet-5-5',
  classify_reply: 'claude-haiku-5-5',
};

export interface LlmRequest {
  system: string;
  prompt: string;
  promptVersion: string;
}
export interface LlmResult<T> {
  output: T;
  model: string;
  provider: 'fake' | 'claude-code' | 'claude-api';
  promptVersion: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}
export interface LlmProvider {
  readonly name: 'fake' | 'claude-code' | 'claude-api';
  run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>>;
}

/** The plan's usage limit or the API's rate limit was hit; the queue waits `retryAfterMs`. */
export class LlmRateLimitedError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number,
  ) {
    super(message);
    this.name = 'LlmRateLimitedError';
  }
}

/** JSON missing or fails the schema (after 1 repair retry). */
export class LlmOutputInvalidError extends Error {
  constructor(message = 'LLM output did not match the schema') {
    super(message);
    this.name = 'LlmOutputInvalidError';
  }
}

export class LlmRefusalError extends Error {
  constructor(message = 'The model refused the request') {
    super(message);
    this.name = 'LlmRefusalError';
  }
}
