// Startup check of the sign-in settings. Without it every misconfiguration shows up only as
// "Invalid email or password". Reports key names only, never values.

export interface AuthEnv {
  AUTH_SECRET?: string | undefined;
  ADMIN_EMAIL?: string | undefined;
  ADMIN_PASSWORD_HASH?: string | undefined;
}

/** bcrypt modular crypt format: $2a$/$2b$/$2y$, two-digit cost, 53 chars of salt+hash (60 total). */
export const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export function authEnvProblems(env: AuthEnv): string[] {
  const problems: string[] = [];
  if (!env.AUTH_SECRET?.trim()) problems.push('AUTH_SECRET is not set');
  if (!env.ADMIN_EMAIL?.trim()) problems.push('ADMIN_EMAIL is not set');
  if (!env.ADMIN_PASSWORD_HASH) {
    problems.push('ADMIN_PASSWORD_HASH is not set');
  } else if (!BCRYPT_HASH.test(env.ADMIN_PASSWORD_HASH)) {
    problems.push(
      'ADMIN_PASSWORD_HASH is not a bcrypt hash ($2a$/$2b$/$2y$, 60 characters); wrap it in single quotes in .env.local',
    );
  }
  return problems;
}

/** Returns a function that logs one warning, the first time it finds a problem. */
export function createAuthEnvWarner() {
  let warned = false;
  return (env: AuthEnv, logger: { warn: (obj: object, msg: string) => void }): boolean => {
    if (warned) return false;
    const problems = authEnvProblems(env);
    if (problems.length === 0) return false;
    warned = true;
    logger.warn(
      { problems },
      'sign-in is misconfigured and will fail with "Invalid email or password" until .env.local is fixed (see .env.example)',
    );
    return true;
  };
}

/** One per process (see instrumentation.ts). */
export const warnAuthEnvOnce = createAuthEnvWarner();
