/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 14 implements this */
import type { z } from 'zod';
import type { UsageRecorder } from '@leadgen/core/usage';
import { NotImplementedError } from '../not-implemented';
import type { LlmProvider, LlmRequest, LlmResult, LlmTask } from './types';

export class ClaudeCodeCliProvider implements LlmProvider {
  readonly name = 'claude-code' as const;
  constructor(
    private readonly o: {
      cliPath: string;
      usage: UsageRecorder;
      /** default 120000 */
      timeoutMs?: number;
      spawnImpl?: (
        cmd: string,
        args: string[],
        stdin: string,
      ) => Promise<{ code: number; stdout: string; stderr: string }>;
    },
  ) {}
  async run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>> {
    throw new NotImplementedError('ClaudeCodeCliProvider.run');
  }
}
