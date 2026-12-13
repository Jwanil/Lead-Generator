import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { auth } from '@/auth';
import { resolveDataDir } from '@leadgen/integrations';

export const dynamic = 'force-dynamic';

// screenshots/<companyId>/<YYYYMMDD>.png (see screenshotKeyFor in @leadgen/db/repo/audit).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^\d{8}\.png$/;

const notFound = () => new Response(null, { status: 404 });

/** Serves one audit screenshot from DATA_DIR/screenshots to a signed-in user. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ key: string[] }> },
): Promise<Response> {
  const session = await auth();
  if (!session?.user) return new Response(null, { status: 401 });

  const { key } = await params;
  // Exactly <uuid>/<YYYYMMDD>.png, nothing else: no dots-only segments, no separators, no
  // encoded dots or slashes survive these two patterns.
  if (key.length !== 2 || !UUID.test(key[0]!) || !FILE.test(key[1]!)) return notFound();

  const root = resolve(resolveDataDir(), 'screenshots') + sep;
  const path = resolve(join(root, key[0]!, key[1]!));
  if (!path.startsWith(root)) return notFound();

  try {
    const bytes = await readFile(path);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return notFound();
  }
}
