import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import pino, { type DestinationStream, type Logger } from 'pino';
import pretty from 'pino-pretty';
import { resolveDataDir } from './paths';

// pino's `*` matches exactly one level, so every depth is listed explicitly.
export const REDACT_PATHS = [
  'apiKey',
  '*.apiKey',
  '*.*.apiKey',
  'token',
  '*.token',
  '*.*.token',
  'password',
  '*.password',
  '*.*.password',
  'authorization',
  '*.authorization',
  '*.*.authorization',
  'body_text',
  '*.body_text',
  'body',
  '*.body',
  'headers.authorization',
  '*.headers.authorization',
  // API keys and cookies sent as headers (bracket notation for hyphenated names).
  'headers.cookie',
  '*.headers.cookie',
  'headers["set-cookie"]',
  '*.headers["set-cookie"]',
  'headers["x-goog-api-key"]',
  '*.headers["x-goog-api-key"]',
  'headers["x-api-key"]',
  '*.headers["x-api-key"]',
  'headers["x-subscription-token"]',
  '*.headers["x-subscription-token"]',
];

export interface LoggerOptions {
  /** Log directory. Defaults to `<DATA_DIR>/logs`. */
  dir?: string;
  /** Defaults to LOG_LEVEL, then `info`. */
  level?: string;
}

/**
 * What createLogger also writes to stdout: pretty lines in development (or NODE_ENV unset),
 * JSON lines in production (so `docker compose logs web|worker` shows them), nothing in tests.
 */
export function consoleMode(nodeEnv: string | undefined): 'pretty' | 'json' | 'none' {
  if (nodeEnv === 'development' || nodeEnv === undefined) return 'pretty';
  if (nodeEnv === 'production') return 'json';
  return 'none';
}

/** JSON lines to `<dir>/<name>.log`, plus stdout as described in consoleMode. */
export function createLogger(name: string, opts: LoggerOptions = {}): Logger {
  const dir = opts.dir ?? join(resolveDataDir(), 'logs');
  mkdirSync(dir, { recursive: true });
  const streams: { stream: DestinationStream }[] = [
    { stream: pino.destination({ dest: join(dir, `${name}.log`), sync: true }) },
  ];
  const mode = consoleMode(process.env.NODE_ENV);
  if (mode === 'pretty') {
    streams.push({ stream: pretty({ colorize: true, sync: true }) });
  } else if (mode === 'json') {
    streams.push({ stream: pino.destination({ dest: 1, sync: true }) });
  }
  return pino(
    {
      name,
      level: opts.level ?? process.env.LOG_LEVEL ?? 'info',
      redact: REDACT_PATHS,
    },
    pino.multistream(streams),
  );
}
