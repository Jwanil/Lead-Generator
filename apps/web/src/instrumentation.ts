// Runs once when the Next.js server starts.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const [{ createLogger }, { warnAuthEnvOnce }] = await Promise.all([
    import('@leadgen/integrations'),
    import('./lib/auth-env'),
  ]);
  const { AUTH_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD_HASH } = process.env;
  warnAuthEnvOnce({ AUTH_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD_HASH }, createLogger('web'));
}
