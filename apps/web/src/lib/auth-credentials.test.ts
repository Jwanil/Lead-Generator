import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyAdminCredentials, type CredentialDeps } from './auth-credentials';

const ADMIN_ID = '0b8e4f5e-2c1d-4a8b-9f3e-1d2c3b4a5f60';
let env: { ADMIN_EMAIL: string; ADMIN_PASSWORD_HASH: string };

beforeAll(async () => {
  env = {
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_PASSWORD_HASH: await bcrypt.hash('correct horse', 4),
  };
});

function makeDeps(overrides: Partial<CredentialDeps> = {}) {
  return {
    findUser: vi.fn(async () => ({ id: ADMIN_ID, role: 'admin' as const })),
    logger: { warn: vi.fn() },
    ...overrides,
  };
}

describe('verifyAdminCredentials', () => {
  it('accepts the right email and password and returns the app_user id and role', async () => {
    const deps = makeDeps();
    const user = await verifyAdminCredentials(
      { email: 'admin@example.com', password: 'correct horse' },
      env,
      deps,
    );
    expect(user).toEqual({ id: ADMIN_ID, email: 'admin@example.com', role: 'admin' });
    expect(deps.findUser).toHaveBeenCalledWith('admin@example.com');
  });

  it('uses the role stored on the app_user row', async () => {
    const deps = makeDeps({ findUser: async () => ({ id: ADMIN_ID, role: 'reviewer' }) });
    const user = await verifyAdminCredentials(
      { email: 'admin@example.com', password: 'correct horse' },
      env,
      deps,
    );
    expect(user?.role).toBe('reviewer');
  });

  it('matches the email case-insensitively and looks up the normalised email', async () => {
    const deps = makeDeps();
    const user = await verifyAdminCredentials(
      { email: ' Admin@Example.com ', password: 'correct horse' },
      { ...env, ADMIN_EMAIL: 'ADMIN@example.com ' },
      deps,
    );
    expect(user?.id).toBe(ADMIN_ID);
    expect(deps.findUser).toHaveBeenCalledWith('admin@example.com');
  });

  it('rejects and warns when the app_user row is missing', async () => {
    const deps = makeDeps({ findUser: async () => null });
    expect(
      await verifyAdminCredentials(
        { email: 'admin@example.com', password: 'correct horse' },
        env,
        deps,
      ),
    ).toBeNull();
    expect(deps.logger.warn).toHaveBeenCalledWith({}, expect.stringMatching(/no app_user row/));
  });

  it('rejects and warns when the lookup fails', async () => {
    const deps = makeDeps({
      findUser: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    });
    expect(
      await verifyAdminCredentials(
        { email: 'admin@example.com', password: 'correct horse' },
        env,
        deps,
      ),
    ).toBeNull();
    expect(deps.logger.warn).toHaveBeenCalledOnce();
  });

  it('rejects a wrong password without a lookup', async () => {
    const deps = makeDeps();
    expect(
      await verifyAdminCredentials({ email: 'admin@example.com', password: 'nope' }, env, deps),
    ).toBeNull();
    expect(deps.findUser).not.toHaveBeenCalled();
  });

  it('rejects a wrong email', async () => {
    expect(
      await verifyAdminCredentials(
        { email: 'other@example.com', password: 'correct horse' },
        env,
        makeDeps(),
      ),
    ).toBeNull();
  });

  it('rejects when the hash is missing', async () => {
    expect(
      await verifyAdminCredentials(
        { email: 'admin@example.com', password: 'correct horse' },
        { ADMIN_EMAIL: 'admin@example.com' },
        makeDeps(),
      ),
    ).toBeNull();
  });

  it('rejects a malformed hash and non-string input', async () => {
    expect(
      await verifyAdminCredentials(
        { email: 'admin@example.com', password: 'x' },
        { ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: 'not-a-hash' },
        makeDeps(),
      ),
    ).toBeNull();
    expect(await verifyAdminCredentials({ email: 1, password: {} }, env, makeDeps())).toBeNull();
  });
});
