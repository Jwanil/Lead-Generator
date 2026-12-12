import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from './logger';

describe('createLogger', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'leadgen-log-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes JSON lines to <dir>/<name>.log and redacts secrets', () => {
    const log = createLogger('t', { dir, level: 'debug' });
    log.info(
      {
        apiKey: 'SECRET-TOP-KEY',
        token: 'SECRET-TOP-TOKEN',
        password: 'SECRET-TOP-PW',
        authorization: 'SECRET-TOP-AUTH',
        body: 'SECRET-TOP-BODY',
        body_text: 'SECRET-TOP-BODY-TEXT',
        visible_top: 'visible',
        req: {
          apiKey: 'SECRET-KEY',
          token: 'SECRET-TOKEN',
          password: 'SECRET-PW',
          ok: 'visible',
          headers: { authorization: 'SECRET-REQ-HEADER', accept: 'visible-accept' },
        },
        mail: { body_text: 'SECRET-BODY-TEXT', body: 'SECRET-BODY', authorization: 'SECRET-AUTH' },
        headers: { authorization: 'SECRET-HEADER' },
      },
      'hello',
    );
    const out = readFileSync(join(dir, 't.log'), 'utf8');
    expect(out).not.toContain('SECRET');
    const line = JSON.parse(out.trim()) as {
      msg: string;
      name: string;
      visible_top: string;
      req: { ok: string; headers: { accept: string } };
    };
    expect(line.msg).toBe('hello');
    expect(line.name).toBe('t');
    expect(line.visible_top).toBe('visible');
    expect(line.req.ok).toBe('visible');
    expect(line.req.headers.accept).toBe('visible-accept');
  });

  it('respects the level option', () => {
    const log = createLogger('lvl', { dir, level: 'warn' });
    log.info('nope');
    log.warn('yes');
    const lines = readFileSync(join(dir, 'lvl.log'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
  });
});
