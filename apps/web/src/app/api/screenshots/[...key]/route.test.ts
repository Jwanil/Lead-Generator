import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/auth', () => ({ auth: async () => session.current }));
vi.mock('server-only', () => ({}));

import { GET } from './route';

const ID = '3f2b8c1e-5d4a-4b7e-9c10-0a1b2c3d4e5f';
const dataDir = mkdtempSync(join(tmpdir(), 'leadgen-shots-'));
mkdirSync(join(dataDir, 'screenshots', ID), { recursive: true });
writeFileSync(
  join(dataDir, 'screenshots', ID, '20261214.png'),
  Buffer.from([0x89, 0x50, 0x4e, 0x47]),
);
writeFileSync(join(dataDir, 'secret.txt'), 'secret');

beforeEach(() => {
  process.env.DATA_DIR = dataDir;
  session.current = { user: { id: 'u1', email: 'a@example.com', role: 'viewer' } };
});

const call = (...key: string[]) =>
  GET(new Request('http://127.0.0.1/api/screenshots/x'), { params: Promise.resolve({ key }) });

describe('GET /api/screenshots/[...key]', () => {
  it('is 401 without a session', async () => {
    session.current = null;
    expect((await call(ID, '20261214.png')).status).toBe(401);
  });

  it('serves an existing file as a private, cacheable png', async () => {
    const res = await call(ID, '20261214.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it('is 404 for a missing file', async () => {
    expect((await call(ID, '20250101.png')).status).toBe(404);
  });

  it.each([
    [['..', '..', 'etc', 'passwd']],
    [['%2e%2e', '%2e%2e', 'etc', 'passwd']],
    [['..%2f..%2fetc', 'passwd']],
    [[ID, '..', '..', 'secret.txt']],
    [['not-a-uuid', '20261214.png']],
    [[ID, 'photo.png']],
    [[ID, '2026121.png']],
    [[ID, '20261214.png', 'extra']],
    [[ID]],
    [[ID, '20261214.PNG']],
  ])('is 404 for %j', async (key) => {
    expect((await call(...key)).status).toBe(404);
  });
});
