import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { HonoAdapter } from '@bull-board/hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { handle } from 'hono/vercel';
import { QUEUE_NAMES } from '@leadgen/integrations';
import { auth } from '@/auth';
import { getWebQueue } from '@/server/runtime';

export const dynamic = 'force-dynamic';

const BASE_PATH = '/admin/queues';

let app: Hono | undefined;

function buildApp(): Hono {
  const serverAdapter = new HonoAdapter(serveStatic).setBasePath(BASE_PATH);
  createBullBoard({
    queues: QUEUE_NAMES.map((n) => new BullMQAdapter(getWebQueue(n))),
    serverAdapter,
  });
  return new Hono().route(BASE_PATH, serverAdapter.registerPlugin());
}

async function handler(req: Request): Promise<Response> {
  // The proxy already redirects anonymous requests; check again here so the
  // route is safe even if the proxy matcher changes.
  const session = await auth();
  if (!session?.user) return new Response('Unauthorized', { status: 401 });
  app ??= buildApp();
  return handle(app)(req);
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
