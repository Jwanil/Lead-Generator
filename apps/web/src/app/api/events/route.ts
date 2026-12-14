import pg from 'pg';
import { auth } from '@/auth';

// Live updates: a dedicated connection LISTENs on the activity_notify trigger's channel and
// forwards each payload as a server-sent event. Signed-in users only; the connection is
// closed when the client goes away.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CHANNEL = 'leadgen_activity';
const PING_MS = 25_000;

export async function GET(request: Request): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return new Response('Unauthorized', { status: 401 });

  const client = new pg.Client({
    connectionString:
      process.env.DATABASE_URL ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
    application_name: 'leadgen-events',
  });
  const encoder = new TextEncoder();
  let ping: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  let controller!: ReadableStreamDefaultController<Uint8Array>;

  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    request.signal.removeEventListener('abort', close);
    try {
      controller.close();
    } catch {
      // already closed by the client
    }
    try {
      await client.query(`UNLISTEN ${CHANNEL}`);
    } catch {
      // the connection may already be gone
    }
    await client.end().catch(() => undefined);
  };

  const send = (text: string) => {
    if (!closed) controller.enqueue(encoder.encode(text));
  };

  // Listening before the response goes out: anything inserted after the client sees headers
  // is delivered.
  client.on('notification', (n) => {
    if (n.channel !== CHANNEL || !n.payload) return;
    try {
      // Postgres' json text has spaces around colons; send it compact.
      send(`data: ${JSON.stringify(JSON.parse(n.payload))}\n\n`);
    } catch {
      // not JSON: ignore
    }
  });
  client.on('error', () => void close());
  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
  } catch (err) {
    await client.end().catch(() => undefined);
    throw err;
  }

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      if (request.signal.aborted) return void close();
      request.signal.addEventListener('abort', close);
      send(': connected\n\n');
      ping = setInterval(() => send(': ping\n\n'), PING_MS);
    },
    cancel: close,
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
