import { initTRPC, TRPCError } from '@trpc/server';
import superjson from 'superjson';
import type { Role } from '@leadgen/core/domain';
import type { Context } from './context';

const t = initTRPC.context<Context>().create({ transformer: superjson });

export const router = t.router;
export const createCallerFactory = t.createCallerFactory;

/** Signed in, any role (viewer included): reads. UNAUTHORIZED without a session. */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.session) throw new TRPCError({ code: 'UNAUTHORIZED' });
  return next({ ctx: { ...ctx, session: ctx.session } });
});

function roleProcedure(roles: readonly Role[]) {
  return protectedProcedure.use(({ ctx, next }) => {
    if (!roles.includes(ctx.session.role)) throw new TRPCError({ code: 'FORBIDDEN' });
    return next();
  });
}

/** Lead work: qualifying, notes, queueing drafts, exports. `viewer` is read-only and cannot export. */
export const staffProcedure = roleProcedure(['admin', 'reviewer', 'sales']);
/** Approvals, suppression adds, campaigns. */
export const reviewerProcedure = roleProcedure(['admin', 'reviewer']);
export const adminProcedure = roleProcedure(['admin']);
