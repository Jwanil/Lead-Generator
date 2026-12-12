import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const backupSh = join(here, 'backup.sh');
const restoreSh = join(here, 'restore.sh');

// A dedicated database so this never races the packages/db tests that reset leadgen_test.
const DB_NAME = 'leadgen_backup_test';
const base =
  process.env.DATABASE_URL_TEST ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_test';
const adminUrl = base.replace(/\/[^/?]+(\?|$)/, '/postgres$1');
const dbUrl = base.replace(/\/[^/?]+(\?|$)/, `/${DB_NAME}$1`);
const PASS = 'test-passphrase-not-a-secret';

let dir: string;

function psql(url: string, sql: string): string {
  return execFileSync('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', sql], {
    encoding: 'utf8',
  }).trim();
}

function run(script: string, args: string[], env: Record<string, string | undefined>) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: dbUrl, BACKUP_DIR: dir, BACKUP_PASSPHRASE: PASS, ...env },
  });
}

const encFiles = () => readdirSync(dir).filter((f) => /^leadgen-.*\.dump\.enc$/.test(f));

beforeAll(() => {
  // Safety guard: only ever touch the dedicated backup test database.
  expect(DB_NAME.endsWith('_backup_test')).toBe(true);
  dir = mkdtempSync(join(tmpdir(), 'leadgen-backup-'));
  psql(adminUrl, `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  psql(adminUrl, `CREATE DATABASE ${DB_NAME}`);
  psql(
    dbUrl,
    `CREATE TABLE sentinel (id int primary key, note text);
     INSERT INTO sentinel VALUES (1, 'round-trip-sentinel');
     CREATE TABLE suppression (id int primary key, email text);
     INSERT INTO suppression VALUES (1, 'suppressed@example.test');
     CREATE FUNCTION block_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'append-only'; END $$;
     CREATE TRIGGER suppression_no_update BEFORE UPDATE OR DELETE ON suppression FOR EACH ROW EXECUTE FUNCTION block_mutation();
     CREATE TRIGGER suppression_no_truncate BEFORE TRUNCATE ON suppression FOR EACH STATEMENT EXECUTE FUNCTION block_mutation();`,
  );
});

afterAll(() => {
  psql(adminUrl, `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('backup.sh / restore.sh', () => {
  it('exits non-zero and leaves nothing behind without BACKUP_PASSPHRASE', () => {
    const r = run(backupSh, [], { BACKUP_PASSPHRASE: '' });
    expect(r.status).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('leaves no partial file when pg_dump fails', () => {
    const r = run(backupSh, [], { DATABASE_URL: dbUrl.replace(DB_NAME, 'does_not_exist_db') });
    expect(r.status).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('writes an encrypted dump and last-backup.json', () => {
    const r = run(backupSh, [], {});
    expect(r.status, r.stderr).toBe(0);
    const files = encFiles();
    expect(files).toHaveLength(1);
    const file = join(dir, files[0]!);

    // Not a valid pg_dump without decryption.
    const raw = readFileSync(file);
    expect(raw.subarray(0, 5).toString()).not.toBe('PGDMP');
    expect(spawnSync('pg_restore', ['--list', file]).status).not.toBe(0);

    const meta = JSON.parse(readFileSync(join(dir, 'last-backup.json'), 'utf8')) as {
      at: string;
      file: string;
      bytes: number;
    };
    expect(meta.file).toBe(files[0]);
    expect(meta.bytes).toBe(statSync(file).size);
    expect(meta.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Number.isNaN(Date.parse(meta.at))).toBe(false);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses to restore without --yes', () => {
    const file = join(dir, encFiles()[0]!);
    const r = run(restoreSh, [file], {});
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('OVERWRITE');
  });

  it('accepts a leading bare -- (pnpm passthrough) without treating it as an unknown option', () => {
    const file = join(dir, encFiles()[0]!);
    const r = run(restoreSh, ['--', file], {});
    expect(r.status).not.toBe(0);
    expect(r.stderr).not.toContain('unknown option');
    expect(r.stderr).toContain('OVERWRITE');
  });

  it('round-trips a sentinel row (including a table with a mutation-blocking trigger)', () => {
    const file = join(dir, encFiles()[0]!);
    psql(dbUrl, `DELETE FROM sentinel; INSERT INTO sentinel VALUES (2, 'wrong')`);
    const r = run(restoreSh, [file, '--yes'], {});
    expect(r.status, r.stderr).toBe(0);
    expect(psql(dbUrl, `SELECT id || ':' || note FROM sentinel ORDER BY id`)).toBe(
      '1:round-trip-sentinel',
    );
    expect(psql(dbUrl, `SELECT email FROM suppression`)).toBe('suppressed@example.test');
  });

  it('fails to restore with the wrong passphrase', () => {
    const file = join(dir, encFiles()[0]!);
    const r = run(restoreSh, [file, '--yes'], { BACKUP_PASSPHRASE: 'wrong' });
    expect(r.status).not.toBe(0);
  });

  it('retention deletes a 31-day-old file and keeps a 1-day-old one', () => {
    const day = 86_400_000;
    const old = join(dir, 'leadgen-20000101-000000.dump.enc');
    const recent = join(dir, 'leadgen-20000102-000000.dump.enc');
    const unrelated = join(dir, 'notes.txt');
    for (const f of [old, recent, unrelated]) writeFileSync(f, 'x');
    utimesSync(old, new Date(Date.now() - 31 * day), new Date(Date.now() - 31 * day));
    utimesSync(recent, new Date(Date.now() - day), new Date(Date.now() - day));
    utimesSync(unrelated, new Date(Date.now() - 90 * day), new Date(Date.now() - 90 * day));
    const r = run(backupSh, [], { BACKUP_RETENTION_DAYS: '30' });
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
  });
});
