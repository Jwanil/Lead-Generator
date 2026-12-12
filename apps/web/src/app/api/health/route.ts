// Unauthenticated liveness probe for the compose healthcheck and scripts/start.sh.
// Returns no data on purpose; the proxy matcher exempts exactly /api/health.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ ok: true });
}
