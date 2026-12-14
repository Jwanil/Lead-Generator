import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '@leadgen/db';
import { recordActivity } from '@leadgen/db/repo/activity';
import { insertCompanyLead, resetData, testDatabaseUrlFor } from '@leadgen/db/testing';

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string } } }));
vi.mock('@/auth', () => ({ auth: async () => session.current }));

import { GET } from './route';

const url = testDatabaseUrlFor('leadgen_web_test');
const { db, pool } = createDb(url);

beforeAll(() => {
  process.env.DATABASE_URL = url;
});
beforeEach(async () => {
  await resetData(db);
  session.current = { user: { id: 'u1' } };
});
afterAll(() => pool.end());

const listeners = async () =>
  (
    await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'leadgen-events' AND datname = current_database()`,
    )
  ).rows[0]!.n;

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 3000) {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 50));
    v = await fn();
  }
  return v;
}

describe('GET /api/events', () => {
  it('answers 401 without a session', async () => {
    session.current = null;
    const res = await GET(new Request('http://localhost/api/events'));
    expect(res.status).toBe(401);
  });

  for (const preset of ['IN', 'US'] as const) {
    it(`streams a new activity row within 2 s and closes LISTEN on abort (${preset})`, async () => {
      const { lead } = await insertCompanyLead(db, preset);
      const ac = new AbortController();
      const res = await GET(new Request('http://localhost/api/events', { signal: ac.signal }));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/event-stream');
      expect(await listeners()).toBe(1);

      await recordActivity(db, { leadId: lead.id, actor: 'user', type: 'note' });

      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let text = '';
      const deadline = Date.now() + 2000;
      while (!text.includes('data:') && Date.now() < deadline) {
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise<{ value: undefined; done: true }>((r) =>
            setTimeout(() => r({ value: undefined, done: true }), 2000),
          ),
        ]);
        if (done) break;
        text += dec.decode(value);
      }
      expect(text).toContain(`data: {"leadId":"${lead.id}","type":"note"}\n\n`);

      ac.abort();
      expect(await waitFor(listeners, (n) => n === 0)).toBe(0);
    });
  }
});
