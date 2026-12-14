import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MemoryUsageTracker } from '@leadgen/core/usage';
import { ClaudeCodeCliProvider } from './claude-code';
import { LlmOutputInvalidError, LlmRateLimitedError, MODEL_FOR_TASK } from './types';

const schema = z.strictObject({ answer: z.string() });
const req = {
  system: 'SYSTEM RULES',
  prompt: 'SECRET-PROMPT-TEXT <untrusted_data name="x">hi</untrusted_data>',
  promptVersion: 'draft.v1',
};
type Spawn = NonNullable<ConstructorParameters<typeof ClaudeCodeCliProvider>[0]['spawnImpl']>;
const ok = (o: object) => ({
  code: 0,
  stdout: JSON.stringify({ type: 'result', is_error: false, ...o }),
  stderr: '',
});

function make(responses: Awaited<ReturnType<Spawn>>[]) {
  const calls: { cmd: string; args: string[]; stdin: string }[] = [];
  const usage = new MemoryUsageTracker();
  const spawnImpl: Spawn = async (cmd, args, stdin) => {
    calls.push({ cmd, args, stdin });
    const r = responses.shift();
    if (!r) throw new Error('no more responses');
    return r;
  };
  return {
    calls,
    usage,
    p: new ClaudeCodeCliProvider({ cliPath: '/bin/claude', usage, spawnImpl }),
  };
}

describe('ClaudeCodeCliProvider', () => {
  it('uses the exact argv and sends the prompt on stdin only', async () => {
    const { p, calls, usage } = make([
      ok({ structured_output: { answer: 'yes' }, usage: { input_tokens: 10, output_tokens: 5 } }),
    ]);
    const res = await p.run('draft', req, schema);
    expect(res.output).toEqual({ answer: 'yes' });
    expect(res.provider).toBe('claude-code');
    expect(res.model).toBe('claude-sonnet-5-5');
    expect(res.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(calls[0]?.cmd).toBe('/bin/claude');
    expect(calls[0]?.args).toEqual([
      '-p',
      '--output-format',
      'json',
      '--model',
      MODEL_FOR_TASK.draft,
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--system-prompt',
      'SYSTEM RULES',
      '--json-schema',
      JSON.stringify(z.toJSONSchema(schema)),
    ]);
    expect(calls[0]?.args.join(' ')).not.toContain('SECRET-PROMPT-TEXT');
    expect(calls[0]?.stdin).toBe(req.prompt);
    expect(usage.calls('claude_code', 'draft')).toMatchObject([{ units: 1, costUsd: 0 }]);
  });

  it('uses the Haiku model for classify_reply', async () => {
    const { p, calls } = make([ok({ structured_output: { answer: 'a' } })]);
    const res = await p.run('classify_reply', req, schema);
    expect(res.model).toBe('claude-haiku-5-5');
    expect(calls[0]?.args[calls[0].args.indexOf('--model') + 1]).toBe('claude-haiku-5-5');
    expect(res.usage).toBeNull();
  });

  it('falls back to JSON.parse(result)', async () => {
    const { p } = make([ok({ result: '```json\n{"answer":"x"}\n```' })]);
    expect((await p.run('draft', req, schema)).output).toEqual({ answer: 'x' });
    const { p: p2 } = make([ok({ result: '{"answer":"y"}' })]);
    expect((await p2.run('draft', req, schema)).output).toEqual({ answer: 'y' });
  });

  it('repairs once, then fails with LlmOutputInvalidError', async () => {
    const m = make([ok({ result: 'not json' }), ok({ structured_output: { answer: 1 } })]);
    await expect(m.p.run('draft', req, schema)).rejects.toBeInstanceOf(LlmOutputInvalidError);
    expect(m.calls).toHaveLength(2);
    expect(m.calls[1]?.stdin).toContain('Your previous reply did not match the schema:');
    expect(m.calls[1]?.stdin.startsWith(req.prompt)).toBe(true);
    const m2 = make([ok({ result: 'not json' }), ok({ structured_output: { answer: 'fixed' } })]);
    expect((await m2.p.run('draft', req, schema)).output).toEqual({ answer: 'fixed' });
  });

  it('maps usage limits to LlmRateLimitedError with a parsed delay', async () => {
    const a = make([
      { code: 1, stdout: '', stderr: 'Claude usage limit reached. Try again in 45 minutes.' },
    ]);
    const err = await a.p.run('draft', req, schema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmRateLimitedError);
    expect((err as LlmRateLimitedError).retryAfterMs).toBe(45 * 60_000);

    const b = make([
      { code: 1, stdout: JSON.stringify({ is_error: true, result: 'rate limit hit' }), stderr: '' },
    ]);
    const e2 = (await b.p
      .run('draft', req, schema)
      .catch((e: unknown) => e)) as LlmRateLimitedError;
    expect(e2).toBeInstanceOf(LlmRateLimitedError);
    expect(e2.retryAfterMs).toBe(15 * 60_000);
  });

  it('other failures throw a plain Error without leaking the prompt', async () => {
    const { p } = make([{ code: 2, stdout: '', stderr: 'boom' }]);
    const err = (await p.run('draft', req, schema).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('boom');
    expect(err.message).not.toContain('SECRET-PROMPT-TEXT');
  });
});
