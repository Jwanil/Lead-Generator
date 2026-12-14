import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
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
const migrations = join(here, '..', 'packages', 'db', 'migrations');

// A dedicated database so this never races the packages/db tests that reset leadgen_test.
// TEST_DB_SUFFIX (e.g. `_w3`) keeps parallel worktrees sharing one Postgres apart.
const SUFFIX = process.env.TEST_DB_SUFFIX ?? '';
if (!/^(_[a-z0-9]+)?$/.test(SUFFIX)) {
  throw new Error(`TEST_DB_SUFFIX must be empty or _<lower-case letters and digits>: "${SUFFIX}"`);
}
const DB_NAME = `leadgen_backup_test${SUFFIX}`;
const base =
  process.env.DATABASE_URL_TEST ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_test';
const adminUrl = base.replace(/\/[^/?]+(\?|$)/, '/postgres$1');
const dbUrl = base.replace(/\/[^/?]+(\?|$)/, `/${DB_NAME}$1`);
const PASS = 'test-passphrase-not-a-secret';
const ROW_1 = '00000000-0000-4000-8000-000000000001';
const ROW_2 = '00000000-0000-4000-8000-000000000002';

let root: string;
let dataDir: string; // DATA_DIR: last-backup.json lives in <dataDir>/backups
let dir: string; // BACKUP_DIR: deliberately NOT <dataDir>/backups (an "external drive")

function psql(url: string, sql: string): string {
  return execFileSync('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', sql], {
    encoding: 'utf8',
  }).trim();
}

function psqlFile(url: string, file: string): void {
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url, '-f', file], {
    encoding: 'utf8',
  });
}

function run(script: string, args: string[], env: Record<string, string | undefined>) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
      DATA_DIR: dataDir,
      BACKUP_DIR: dir,
      BACKUP_PASSPHRASE: PASS,
      ...env,
    },
  });
}

const encFiles = () => readdirSync(dir).filter((f) => /^leadgen-.*\.dump\.enc$/.test(f));
const statusFile = () => join(dataDir, 'backups', 'last-backup.json');
const suppressionIds = () =>
  psql(dbUrl, `SELECT string_agg(id::text, ',' ORDER BY id) FROM suppression`);

beforeAll(() => {
  // Safety guard: only ever touch the dedicated backup test database.
  expect(DB_NAME).toMatch(/_backup_test(_[a-z0-9]+)?$/);
  root = mkdtempSync(join(tmpdir(), 'leadgen-backup-'));
  dataDir = join(root, 'data');
  dir = join(root, 'external');
  psql(adminUrl, `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  psql(adminUrl, `CREATE DATABASE ${DB_NAME}`);
  // The real schema, including the append-only suppression triggers.
  for (const f of readdirSync(migrations)
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    psqlFile(dbUrl, join(migrations, f));
  }
  psql(
    dbUrl,
    `CREATE TABLE sentinel (id int primary key, note text);
     INSERT INTO sentinel VALUES (1, 'round-trip-sentinel');
     INSERT INTO suppression (id, email, reason) VALUES ('${ROW_1}', 'suppressed@example.test', 'unsubscribed');`,
  );
});

afterAll(() => {
  psql(adminUrl, `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('backup.sh / restore.sh', () => {
  it('exits non-zero and leaves nothing behind without BACKUP_PASSPHRASE', () => {
    const r = run(backupSh, [], { BACKUP_PASSPHRASE: '' });
    expect(r.status).not.toBe(0);
    expect(existsSync(dir)).toBe(false);
  });

  it('leaves no partial file when pg_dump fails', () => {
    const r = run(backupSh, [], { DATABASE_URL: dbUrl.replace(DB_NAME, 'does_not_exist_db') });
    expect(r.status).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
    expect(existsSync(statusFile())).toBe(false);
  });

  it('writes an encrypted dump to BACKUP_DIR and its status to <DATA_DIR>/backups', () => {
    const r = run(backupSh, [], {});
    expect(r.status, r.stderr).toBe(0);
    const files = encFiles();
    expect(files).toHaveLength(1);
    const file = join(dir, files[0]!);

    // Not a valid pg_dump without decryption.
    const raw = readFileSync(file);
    expect(raw.subarray(0, 5).toString()).not.toBe('PGDMP');
    expect(spawnSync('pg_restore', ['--list', file]).status).not.toBe(0);

    // The System page reads <DATA_DIR>/backups/last-backup.json, wherever BACKUP_DIR points.
    expect(existsSync(join(dir, 'last-backup.json'))).toBe(false);
    const meta = JSON.parse(readFileSync(statusFile(), 'utf8')) as {
      at: string;
      file: string;
      bytes: number;
      dir: string;
    };
    expect(meta.file).toBe(files[0]);
    expect(meta.dir).toBe(dir);
    expect(meta.bytes).toBe(statSync(file).size);
    expect(meta.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Number.isNaN(Date.parse(meta.at))).toBe(false);
    // No temp files left behind.
    expect(readdirSync(dir).filter((f) => f.startsWith('.'))).toEqual([]);
    expect(readdirSync(join(dataDir, 'backups')).filter((f) => f.startsWith('.'))).toEqual([]);
  });

  it('defaults BACKUP_DIR to <DATA_DIR>/backups and records it as dir', () => {
    const r = run(backupSh, [], { BACKUP_DIR: undefined });
    expect(r.status, r.stderr).toBe(0);
    const backups = join(dataDir, 'backups');
    const meta = JSON.parse(readFileSync(statusFile(), 'utf8')) as { file: string; dir: string };
    expect(meta.dir).toBe(backups);
    expect(existsSync(join(backups, meta.file))).toBe(true);
    rmSync(join(backups, meta.file));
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

  it('round-trips a sentinel row (including the append-only suppression table)', () => {
    const file = join(dir, encFiles()[0]!);
    psql(dbUrl, `DELETE FROM sentinel; INSERT INTO sentinel VALUES (2, 'wrong')`);
    const r = run(restoreSh, [file, '--yes'], {});
    expect(r.status, r.stderr).toBe(0);
    expect(psql(dbUrl, `SELECT id || ':' || note FROM sentinel ORDER BY id`)).toBe(
      '1:round-trip-sentinel',
    );
    expect(psql(dbUrl, `SELECT email FROM suppression`)).toBe('suppressed@example.test');
  });

  it('keeps suppression rows recorded after the backup', () => {
    const file = join(dir, encFiles()[0]!);
    psql(
      dbUrl,
      `INSERT INTO suppression (id, domain, reason) VALUES ('${ROW_2}', 'later.example.test', 'legal_request')`,
    );
    const r = run(restoreSh, [file, '--yes'], {});
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('kept 1 suppression row(s)');
    expect(suppressionIds()).toBe(`${ROW_1},${ROW_2}`);
    expect(psql(dbUrl, `SELECT reason FROM suppression WHERE id = '${ROW_2}'`)).toBe(
      'legal_request',
    );
    // Restoring again adds nothing twice, and the saved copy is not left on disk.
    const again = run(restoreSh, [file, '--yes'], {});
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain('kept 1 suppression row(s)');
    expect(suppressionIds()).toBe(`${ROW_1},${ROW_2}`);
    expect(readdirSync(join(dataDir, 'backups')).filter((f) => f.includes('suppression'))).toEqual(
      [],
    );
  });

  it('fails to restore with the wrong passphrase and leaves the database unchanged', () => {
    const file = join(dir, encFiles()[0]!);
    psql(dbUrl, `INSERT INTO sentinel VALUES (3, 'after-backup')`);
    const r = run(restoreSh, [file, '--yes'], { BACKUP_PASSPHRASE: 'wrong' });
    expect(r.status).not.toBe(0);
    expect(psql(dbUrl, `SELECT count(*) FROM sentinel`)).toBe('2');
  });

  it('rolls back a restore that fails part-way (single transaction)', () => {
    const file = join(dir, encFiles()[0]!);
    // A view the backup does not know about makes `DROP TABLE sentinel` fail part-way through
    // --clean, after the indexes and constraints have already been dropped.
    psql(dbUrl, `CREATE VIEW sentinel_view AS SELECT * FROM sentinel`);
    const objects = () =>
      psql(
        dbUrl,
        `SELECT (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public') || '/' ||
                (SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
                  WHERE n.nspname = 'public')`,
      );
    const before = objects();
    const r = run(restoreSh, [file, '--yes'], {});
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('sentinel_view');
    expect(objects()).toBe(before);
    expect(psql(dbUrl, `SELECT string_agg(id::text, ',' ORDER BY id) FROM sentinel`)).toBe('1,3');
    expect(suppressionIds()).toBe(`${ROW_1},${ROW_2}`);
    psql(dbUrl, `DROP VIEW sentinel_view`);
  });

  it('retention deletes old backups and stale temp files, and keeps recent ones', () => {
    const day = 86_400_000;
    const age = (f: string, ms: number) =>
      utimesSync(f, new Date(Date.now() - ms), new Date(Date.now() - ms));
    const old = join(dir, 'leadgen-20000101-000000.dump.enc');
    const recent = join(dir, 'leadgen-20000102-000000.dump.enc');
    const unrelated = join(dir, 'notes.txt');
    const staleTmp = join(dir, '.backup.AbC123');
    const liveTmp = join(dir, '.backup.XyZ789');
    const staleMeta = join(dataDir, 'backups', '.last-backup.Old123');
    for (const f of [old, recent, unrelated, staleTmp, liveTmp, staleMeta]) writeFileSync(f, 'x');
    age(old, 31 * day);
    age(recent, day);
    age(unrelated, 90 * day);
    age(staleTmp, 2 * day);
    age(staleMeta, 2 * day);
    age(liveTmp, 60_000);
    const r = run(backupSh, [], { BACKUP_RETENTION_DAYS: '30' });
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
    expect(existsSync(staleTmp)).toBe(false);
    expect(existsSync(staleMeta)).toBe(false);
    expect(existsSync(liveTmp)).toBe(true);
  });
});

describe('backup.sh / restore.sh keep the database password out of argv', () => {
  const URL_WITH_SECRET = 'postgres://leadgen:s3cr%40t@127.0.0.1:5432/x';
  let shimRoot: string;
  let log: string;

  beforeAll(() => {
    shimRoot = mkdtempSync(join(tmpdir(), 'leadgen-pgshim-'));
    const bin = join(shimRoot, 'bin');
    mkdirSync(bin);
    log = join(shimRoot, 'calls.log');
    // Each shim records its argv and PGPASSWORD. pg_dump prints a fake dump; pg_restore drains
    // stdin; psql prints nothing (so restore.sh sees no suppression table to save).
    const shim = (name: string, body: string) => {
      const file = join(bin, name);
      writeFileSync(
        file,
        `#!/usr/bin/env bash\nprintf '%s argv=%s PGPASSWORD=%s\\n' "${name}" "$*" "\${PGPASSWORD-}" >>"${log}"\n${body}\n`,
      );
      chmodSync(file, 0o755);
    };
    shim('pg_dump', "printf 'fake dump'");
    shim('pg_restore', 'cat >/dev/null');
    shim('psql', 'cat >/dev/null 2>&1 || true');
  });

  afterAll(() => {
    if (shimRoot) rmSync(shimRoot, { recursive: true, force: true });
  });

  const shimmed = (script: string, args: string[], data: string) =>
    spawnSync('bash', [script, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(shimRoot, 'bin')}:${process.env.PATH ?? ''}`,
        DATABASE_URL: URL_WITH_SECRET,
        DATA_DIR: data,
        BACKUP_DIR: join(data, 'backups'),
        BACKUP_PASSPHRASE: PASS,
        PGPASSWORD: undefined,
      },
    });

  it('passes the decoded password only through PGPASSWORD', () => {
    const data = join(shimRoot, 'data');
    const b = shimmed(backupSh, [], data);
    expect(b.status, b.stderr).toBe(0);
    const [file] = readdirSync(join(data, 'backups')).filter((f) => f.endsWith('.dump.enc'));
    const r = shimmed(restoreSh, [join(data, 'backups', file!), '--yes'], data);
    expect(r.status, r.stderr).toBe(0);
    // The displayed target has no credentials either.
    expect(r.stdout).toContain('into postgres://127.0.0.1:5432/x');

    const calls = readFileSync(log, 'utf8').trim().split('\n');
    expect(calls.map((c) => c.split(' ')[0])).toEqual(
      expect.arrayContaining(['pg_dump', 'psql', 'pg_restore']),
    );
    for (const call of calls) {
      const argv = call.slice(0, call.indexOf(' PGPASSWORD='));
      expect(argv).not.toContain('s3cr');
      expect(argv).toContain('postgres://leadgen@127.0.0.1:5432/x');
      expect(call.endsWith(' PGPASSWORD=s3cr@t')).toBe(true);
    }
  });
});
