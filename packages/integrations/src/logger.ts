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
];

export interface LoggerOptions {
  /** Log directory. Defaults to `<DATA_DIR>/logs`. */
  dir?: string;
  /** Defaults to LOG_LEVEL, then `info`. */
  level?: string;
}

/**
 * JSON lines to `<dir>/<name>.log`; additionally pretty output on stdout when
 * NODE_ENV is `development` (or unset).
 */
export function createLogger(name: string, opts: LoggerOptions = {}): Logger {
  const dir = opts.dir ?? join(resolveDataDir(), 'logs');
  mkdirSync(dir, { recursive: true });
  const streams: { stream: DestinationStream }[] = [
    { stream: pino.destination({ dest: join(dir, `${name}.log`), sync: true }) },
  ];
  const env = process.env.NODE_ENV;
  if (env === 'development' || env === undefined) {
    streams.push({ stream: pretty({ colorize: true, sync: true }) });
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
