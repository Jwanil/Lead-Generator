import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyAdminCredentials } from './auth-credentials';

let env: { ADMIN_EMAIL: string; ADMIN_PASSWORD_HASH: string };

beforeAll(async () => {
  env = {
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_PASSWORD_HASH: await bcrypt.hash('correct horse', 4),
  };
});

describe('verifyAdminCredentials', () => {
  it('accepts the right email and password', async () => {
    const user = await verifyAdminCredentials(
      { email: 'admin@example.com', password: 'correct horse' },
      env,
    );
    expect(user).toEqual({ id: 'admin', email: 'admin@example.com', role: 'admin' });
  });

  it('matches the email case-insensitively', async () => {
    const user = await verifyAdminCredentials(
      { email: ' Admin@Example.com ', password: 'correct horse' },
      env,
    );
    expect(user?.role).toBe('admin');
  });

  it('rejects a wrong password', async () => {
    expect(
      await verifyAdminCredentials({ email: 'admin@example.com', password: 'nope' }, env),
    ).toBeNull();
  });

  it('rejects a wrong email', async () => {
    expect(
      await verifyAdminCredentials({ email: 'other@example.com', password: 'correct horse' }, env),
    ).toBeNull();
  });

  it('rejects when the hash is missing', async () => {
    expect(
      await verifyAdminCredentials(
        { email: 'admin@example.com', password: 'correct horse' },
        { ADMIN_EMAIL: 'admin@example.com' },
      ),
    ).toBeNull();
  });

  it('rejects a malformed hash and non-string input', async () => {
    expect(
      await verifyAdminCredentials(
        { email: 'admin@example.com', password: 'x' },
        { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: 'not-a-hash' },
      ),
    ).toBeNull();
    expect(await verifyAdminCredentials({ email: 1, password: {} }, env)).toBeNull();
  });
});
