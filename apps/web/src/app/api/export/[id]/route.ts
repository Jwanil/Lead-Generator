import 'server-only';
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { auth } from '@/auth';
import { exportLog } from '@leadgen/db';
import { getDb } from '@/server/runtime';
import { downloadResponse } from '@/components/export/download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RETENTION_MS = 30 * 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id) return new Response('Unauthorized', { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return new Response('Not found', { status: 404 });

  const [row] = await getDb().select().from(exportLog).where(eq(exportLog.id, id)).limit(1);
  // Someone else's export looks the same as a missing one.
  if (!row || row.userId !== user.id) return new Response('Not found', { status: 404 });
  if (row.deletedAt || Date.now() - row.at.getTime() > RETENTION_MS || !row.filePath) {
    return new Response('Gone', { status: 410 });
  }
  try {
    const data = await readFile(row.filePath);
    return downloadResponse(data, row.fileName ?? 'export');
  } catch {
    return new Response('Gone', { status: 410 });
  }
}
