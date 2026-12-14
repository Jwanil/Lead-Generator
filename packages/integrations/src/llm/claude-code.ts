import { spawn } from 'node:child_process';
import { z } from 'zod';
import type { UsageRecorder } from '@leadgen/core/usage';
import {
  LlmOutputInvalidError,
  LlmRateLimitedError,
  MODEL_FOR_TASK,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type LlmTask,
} from './types';

type SpawnResult = { code: number; stdout: string; stderr: string };
type SpawnImpl = (cmd: string, args: string[], stdin: string) => Promise<SpawnResult>;

const RATE_LIMIT_RE = /usage limit|rate limit|try again (in|after)/i;
const DEFAULT_RETRY_MS = 15 * 60_000;

/** Delay from "try again in 45 minutes" / "in 2 hours" / "in 30 seconds"; default 15 minutes. */
export function parseRetryAfterMs(text: string): number {
  const m = /\bin\s+(\d+(?:\.\d+)?)\s*(second|sec|minute|min|hour|hr)s?\b/i.exec(text);
  if (!m) return DEFAULT_RETRY_MS;
  const n = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  const ms = unit.startsWith('s') ? 1000 : unit.startsWith('m') ? 60_000 : 3_600_000;
  return Math.round(n * ms);
}

function makeSpawn(timeoutMs: number): SpawnImpl {
  return (cmd, args, stdin) =>
    new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (timedOut) reject(new Error(`claude CLI timed out after ${timeoutMs} ms`));
        else resolve({ code: code ?? 1, stdout, stderr });
      });
      child.stdin.on('error', () => undefined); // EPIPE if the process exits early
      child.stdin.end(stdin);
    });
}

interface CliEnvelope {
  is_error?: boolean;
  result?: unknown;
  structured_output?: unknown;
  usage?: { input_tokens?: number; output_tokens?: number };
}

function parseEnvelope(stdout: string): CliEnvelope | null {
  try {
    const v: unknown = JSON.parse(stdout);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as CliEnvelope) : null;
  } catch {
    return null;
  }
}

function extractJson(text: string): unknown {
  const t = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  return JSON.parse(fenced?.[1] ?? t);
}

export class ClaudeCodeCliProvider implements LlmProvider {
  readonly name = 'claude-code' as const;
  private readonly spawnImpl: SpawnImpl;
  constructor(
    private readonly o: {
      cliPath: string;
      usage: UsageRecorder;
      /** default 120000 */
      timeoutMs?: number;
      spawnImpl?: SpawnImpl;
    },
  ) {
    this.spawnImpl = o.spawnImpl ?? makeSpawn(o.timeoutMs ?? 120_000);
  }

  async run<T>(task: LlmTask, req: LlmRequest, schema: z.ZodType<T>): Promise<LlmResult<T>> {
    const model = MODEL_FOR_TASK[task];
    const args = [
      '-p',
      '--output-format',
      'json',
      '--model',
      model,
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--system-prompt',
      req.system,
      '--json-schema',
      JSON.stringify(z.toJSONSchema(schema)),
    ];

    let stdin = req.prompt;
    let issues = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.spawnImpl(this.o.cliPath, args, stdin);
      await this.o.usage.record({ provider: 'claude_code', endpoint: task, units: 1, costUsd: 0 });
      const env = parseEnvelope(res.stdout);
      const resultText = typeof env?.result === 'string' ? env.result : '';
      if (res.code !== 0 || env?.is_error) {
        const detail = `${res.stderr}\n${resultText}\n${env ? '' : res.stdout}`;
        if (RATE_LIMIT_RE.test(detail)) {
          throw new LlmRateLimitedError(
            'Claude Code usage limit reached',
            parseRetryAfterMs(detail),
          );
        }
        // Never include stdin (the prompt) in the message.
        throw new Error(
          `claude CLI failed (exit ${res.code}): ${(res.stderr || resultText).trim().slice(0, 300)}`,
        );
      }

      let candidate: unknown = env?.structured_output;
      if (candidate === undefined || candidate === null) {
        try {
          candidate = extractJson(resultText);
        } catch {
          candidate = undefined;
        }
      }
      const parsed = schema.safeParse(candidate);
      if (parsed.success) {
        const u = env?.usage;
        return {
          output: parsed.data,
          model,
          provider: 'claude-code',
          promptVersion: req.promptVersion,
          usage:
            u && typeof u.input_tokens === 'number' && typeof u.output_tokens === 'number'
              ? { inputTokens: u.input_tokens, outputTokens: u.output_tokens }
              : null,
        };
      }
      issues =
        candidate === undefined
          ? 'no JSON object found in the reply'
          : JSON.stringify(parsed.error.issues);
      stdin = `${req.prompt}\n\nYour previous reply did not match the schema: ${issues}\nReply again with JSON only, matching the schema exactly.`;
    }
    throw new LlmOutputInvalidError(
      `Claude Code output invalid after repair retry: ${issues.slice(0, 300)}`,
    );
  }
}
