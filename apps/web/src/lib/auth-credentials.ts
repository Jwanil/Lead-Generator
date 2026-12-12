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
  id: string;
  email: string;
  role: Role;
}

/**
 * Checks sign-in input against the configured admin account. The password is
 * always compared (against a dummy hash when the email does not match) so
 * timing does not reveal whether the email was right.
 */
export async function verifyAdminCredentials(
  input: CredentialInput,
  env: CredentialEnv,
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
  return { id: 'admin', email: adminEmail, role: 'admin' };
}
