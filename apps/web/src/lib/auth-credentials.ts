import bcrypt from 'bcryptjs';
import type { Role } from '@leadgen/db';

export interface CredentialEnv {
  ADMIN_EMAIL?: string | undefined;
  ADMIN_PASSWORD_HASH?: string | undefined;
}

export interface CredentialInput {
  email?: unknown;
  password?: unknown;
}

export interface AuthenticatedUser {
  /** app_user.id (uuid): becomes the JWT `sub` and `session.user.id`. */
  id: string;
  email: string;
  role: Role;
}

export interface CredentialDeps {
  /** The app_user row for the (normalised) admin email, or null. */
  findUser: (email: string) => Promise<{ id: string; role: Role } | null>;
  logger: { warn: (obj: object, msg: string) => void };
}

/**
 * Checks sign-in input against the configured admin account, then loads its app_user row
 * (created from ADMIN_EMAIL by the reference seed in `pnpm db:migrate`). The password is
 * always compared (against a dummy hash when the email does not match) so timing does not
 * reveal whether the email was right.
 */
export async function verifyAdminCredentials(
  input: CredentialInput,
  env: CredentialEnv,
  deps: CredentialDeps,
): Promise<AuthenticatedUser | null> {
  const adminEmail = env.ADMIN_EMAIL?.trim().toLowerCase();
  const hash = env.ADMIN_PASSWORD_HASH;
  if (!adminEmail || !hash) return null;
  if (typeof input.email !== 'string' || typeof input.password !== 'string') return null;
  if (input.password.length === 0) return null;

  const emailMatches = input.email.trim().toLowerCase() === adminEmail;
  let passwordMatches: boolean;
  try {
    passwordMatches = await bcrypt.compare(input.password, hash);
  } catch {
    return null;
  }
  if (!emailMatches || !passwordMatches) return null;

  let row: { id: string; role: Role } | null;
  try {
    row = await deps.findUser(adminEmail);
  } catch (err) {
    deps.logger.warn(
      { err },
      'sign-in rejected: could not look up the admin app_user (is Postgres running?)',
    );
    return null;
  }
  if (!row) {
    deps.logger.warn(
      {},
      'sign-in rejected: ADMIN_EMAIL has no app_user row. Run `pnpm db:migrate` (or `pnpm start`), which creates it from ADMIN_EMAIL.',
    );
    return null;
  }
  return { id: row.id, email: adminEmail, role: row.role };
}
