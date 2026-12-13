import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const lib = join(here, 'lib.sh');

const PHASE_0_DEFAULTS = [
  '# copied from .env.example',
  'AUTH_SECRET=abc',
  "ADMIN_PASSWORD_HASH='$2b$12$notarealhashnotarealhashnotarealhashnotarealhashnotar'",
  'DATABASE_URL=postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
  'REDIS_URL=redis://127.0.0.1:6379',
  'DATABASE_URL_TEST=postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_test',
  '',
].join('\n');

let dir: string;
let envFile: string;

/** Run `fn` (shell code) with scripts/lib.sh sourced and LEADGEN_ENV_LOCAL pointing at envFile. */
function runLib(fn: string, env: Record<string, string | undefined> = {}) {
  const r = spawnSync('bash', ['-c', `. "${lib}"; ${fn}`], {
    encoding: 'utf8',
    env: {
      ...process.env,
      POSTGRES_PORT: undefined,
      REDIS_PORT: undefined,
      LEADGEN_ENV_LOCAL: envFile,
      ...env,
    },
  });
  expect(r.status, r.stderr).toBe(0);
  return r;
}

/** KEY's value from the env file, without surrounding single quotes. */
function get(key: string): string | undefined {
  const line = readFileSync(envFile, 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${key}=`));
  return line?.slice(key.length + 1).replace(/^'(.*)'$/, '$1');
}

const count = (key: string) =>
  readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith(`${key}=`)).length;

const mode = () => statSync(envFile).mode & 0o777;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'leadgen-secrets-'));
  envFile = join(dir, '.env.local');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('ensure_generated_secrets', () => {
  it('generates hex passwords and rewrites the Phase 0 default URLs; a second run changes nothing', () => {
    writeFileSync(envFile, PHASE_0_DEFAULTS, { mode: 0o600 });
    runLib('ensure_generated_secrets');

    const pg = get('POSTGRES_PASSWORD');
    const rd = get('REDIS_PASSWORD');
    expect(pg).toMatch(/^[0-9a-f]{48}$/);
    expect(rd).toMatch(/^[0-9a-f]{48}$/);
    expect(pg).not.toBe(rd);
    expect(get('DATABASE_URL')).toBe(`postgres://leadgen:${pg}@127.0.0.1:5432/leadgen`);
    expect(get('DATABASE_URL_TEST')).toBe(`postgres://leadgen:${pg}@127.0.0.1:5432/leadgen_test`);
    expect(get('REDIS_URL')).toBe(`redis://:${rd}@127.0.0.1:6379`);
    // Other lines are kept, including values with `$`, and each key appears once.
    expect(get('AUTH_SECRET')).toBe('abc');
    expect(get('ADMIN_PASSWORD_HASH')).toMatch(/^\$2b\$12\$/);
    expect(readFileSync(envFile, 'utf8')).toContain('# copied from .env.example');
    for (const key of ['DATABASE_URL', 'REDIS_URL', 'POSTGRES_PASSWORD', 'REDIS_PASSWORD']) {
      expect(count(key)).toBe(1);
    }
    expect(mode()).toBe(0o600);

    const before = readFileSync(envFile);
    runLib('ensure_generated_secrets');
    expect(readFileSync(envFile).equals(before)).toBe(true);
    // No temp files left next to it.
    expect(spawnSync('ls', ['-A', dir], { encoding: 'utf8' }).stdout.trim()).toBe('.env.local');
  });

  it('never touches a DATABASE_URL you changed', () => {
    const custom = 'DATABASE_URL=postgres://me:x@db:5432/other';
    writeFileSync(envFile, `${custom}\n`, { mode: 0o600 });
    runLib('ensure_generated_secrets');
    expect(readFileSync(envFile, 'utf8').split('\n')[0]).toBe(custom);
    expect(count('DATABASE_URL')).toBe(1);
    // The missing URLs are added with the generated passwords.
    expect(get('DATABASE_URL_TEST')).toContain(`:${get('POSTGRES_PASSWORD')}@`);
    expect(get('REDIS_URL')).toContain(`:${get('REDIS_PASSWORD')}@`);
  });

  it('keeps existing passwords and fills empty placeholders in place', () => {
    writeFileSync(
      envFile,
      "POSTGRES_PASSWORD=\nREDIS_PASSWORD='kept-redis-password'\nDATABASE_URL=",
      { mode: 0o600 },
    );
    runLib('ensure_generated_secrets');
    expect(count('POSTGRES_PASSWORD')).toBe(1);
    expect(get('POSTGRES_PASSWORD')).toMatch(/^[0-9a-f]{48}$/);
    expect(get('REDIS_PASSWORD')).toBe('kept-redis-password');
    expect(get('REDIS_URL')).toBe('redis://:kept-redis-password@127.0.0.1:6379');
    expect(count('DATABASE_URL')).toBe(1);
    expect(get('DATABASE_URL')).toContain(get('POSTGRES_PASSWORD'));
  });

  it('uses POSTGRES_PORT and REDIS_PORT, and keeps the port of a default URL otherwise', () => {
    writeFileSync(envFile, 'DATABASE_URL=postgres://leadgen:leadgen@127.0.0.1:5433/leadgen\n');
    runLib('ensure_generated_secrets', { REDIS_PORT: '16379' });
    expect(get('DATABASE_URL')).toMatch(/@127\.0\.0\.1:5433\/leadgen$/);
    expect(get('REDIS_URL')).toMatch(/@127\.0\.0\.1:16379$/);
  });

  it('creates a missing file with mode 600', () => {
    runLib('ensure_generated_secrets');
    expect(mode()).toBe(0o600);
    expect(get('POSTGRES_PASSWORD')).toMatch(/^[0-9a-f]{48}$/);
  });

  it('does not glue a new line onto a last line without a newline', () => {
    writeFileSync(envFile, 'AUTH_SECRET=abc', { mode: 0o600 });
    runLib('ensure_generated_secrets');
    expect(get('AUTH_SECRET')).toBe('abc');
    expect(get('POSTGRES_PASSWORD')).toMatch(/^[0-9a-f]{48}$/);
  });
});

describe('env_local_set', () => {
  it('appends a missing key and never rewrites one that has a value', () => {
    writeFileSync(envFile, 'A=1\n', { mode: 0o600 });
    runLib('env_local_set B two; env_local_set A changed');
    expect(readFileSync(envFile, 'utf8')).toBe("A=1\nB='two'\n");
    expect(mode()).toBe(0o600);
  });
});

describe('export_compose_secrets', () => {
  it('exports the passwords from the file, not from the environment', () => {
    writeFileSync(envFile, "POSTGRES_PASSWORD='from-file'\nREDIS_PASSWORD=r1\n", { mode: 0o600 });
    const r = runLib(
      'export_compose_secrets; bash -c \'printf "%s %s" "$POSTGRES_PASSWORD" "$REDIS_PASSWORD"\'',
      {
        POSTGRES_PASSWORD: 'from-env',
      },
    );
    expect(r.stdout).toBe('from-file r1');
  });
});

describe('pg_split_url', () => {
  it.each([
    [
      'postgres://leadgen:s3cr%40t@127.0.0.1:5432/x',
      'postgres://leadgen@127.0.0.1:5432/x',
      's3cr@t',
    ],
    [
      'postgresql://u:p%2F%25q%C3%A9@h/db?sslmode=disable',
      'postgresql://u@h/db?sslmode=disable',
      'p/%qé',
    ],
    ['postgres://u:plain@h:1/db', 'postgres://u@h:1/db', 'plain'],
  ])('splits %s', (url, nopass, password) => {
    const r = runLib(`pg_split_url '${url}'; printf '%s\\n%s' "$PG_URL_NOPASS" "$PGPASSWORD"`);
    expect(r.stdout).toBe(`${nopass}\n${password}`);
  });

  it('leaves a URL without a password alone and does not set PGPASSWORD', () => {
    const r = runLib(
      `pg_split_url 'postgres://u@h/db'; printf '%s|%s' "$PG_URL_NOPASS" "\${PGPASSWORD-unset}"`,
      {
        PGPASSWORD: undefined,
      },
    );
    expect(r.stdout).toBe('postgres://u@h/db|unset');
  });
});
