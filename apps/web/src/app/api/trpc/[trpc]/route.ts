import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { createContext } from '@/server/trpc/context';
import { appRouter } from '@/server/trpc/root';
import { getLogger } from '@/server/runtime';

export const dynamic = 'force-dynamic';

function handler(req: Request) {
  return fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    createContext: () => createContext({ req }),
    onError({ error, path }) {
      // Expected client errors (auth, validation) are not logged; server faults are.
      if (error.code === 'INTERNAL_SERVER_ERROR') {
        getLogger().error({ err: error, path }, 'trpc procedure failed');
      }
    },
  });
}

export { handler as GET, handler as POST };
