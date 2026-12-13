import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { TRPCError } from '@trpc/server';
import { createTestDb, resetData } from '@leadgen/db/testing';
import {
  adminProcedure,
  createCallerFactory,
  protectedProcedure,
  reviewerProcedure,
  router,
  staffProcedure,
} from './init';
import { createTestCaller, WEB_TEST_DB } from './test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(() => resetData(db));

const probe = router({
  read: protectedProcedure.query(({ ctx }) => ctx.session.role),
  staff: staffProcedure.query(() => 'ok'),
  reviewer: reviewerProcedure.query(() => 'ok'),
  admin: adminProcedure.query(() => 'ok'),
});
const probeCaller = createCallerFactory(probe);

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (err) {
    return err instanceof TRPCError ? err.code : 'OTHER';
  }
}

describe('procedures', () => {
  it.each([
    ['admin', ['OK', 'OK', 'OK', 'OK']],
    ['reviewer', ['OK', 'OK', 'OK', 'FORBIDDEN']],
    ['sales', ['OK', 'OK', 'FORBIDDEN', 'FORBIDDEN']],
    ['viewer', ['OK', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']],
  ] as const)('%s', async (role, expected) => {
    const { ctx } = await createTestCaller({ db, role });
    const c = probeCaller(ctx);
    expect(
      await Promise.all([code(c.read()), code(c.staff()), code(c.reviewer()), code(c.admin())]),
    ).toEqual(expected);
  });

  it('rejects a signed-out caller with UNAUTHORIZED', async () => {
    const { ctx, userId } = await createTestCaller({ db, role: null });
    expect(userId).toBeNull();
    expect(await code(probeCaller(ctx).read())).toBe('UNAUTHORIZED');
  });
});

describe('createTestCaller', () => {
  it('signs in as an inserted user and records enqueued jobs', async () => {
    const t = await createTestCaller({ db, role: 'sales' });
    expect(t.ctx.session).toMatchObject({ userId: t.userId, role: 'sales' });
    const data = { leadId: 'l1', messageId: 'm1' };
    await t.ctx.enqueue('notify', 'a-grade-reply', data, { jobId: 'notify.m1' });
    await t.ctx.enqueue('notify', 'a-grade-reply', data, { jobId: 'notify.m1' });
    expect(t.enqueued).toHaveLength(1);
  });

  it('builds fake integrations on first use', async () => {
    const t = await createTestCaller({ db });
    const i = t.ctx.getIntegrations();
    expect(i.places).toBe(t.ctx.getIntegrations().places);
    expect(i.mailers.size).toBe(0);
    expect(i.grounding).toBeNull();
  });
});
