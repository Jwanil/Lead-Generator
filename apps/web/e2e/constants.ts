// Fixed credentials for the e2e run only. The hash is bcrypt of E2E_PASSWORD (cost 12); it protects
// nothing real: the e2e server is local, throwaway, and these values are public in the repo.
export const E2E_EMAIL = 'e2e-admin@example.com';
export const E2E_PASSWORD = 'e2e-test-password';
export const E2E_PASSWORD_HASH = '$2b$12$Nt/LbLnBWQJuMPOMM4QRgOMpHdn.V79qEVIHkPa1FSmbaG/fVtBmy';
export const E2E_AUTH_SECRET = 'e2e-only-secret-not-for-real-use-0123456789abcdef';
export const E2E_BASE_URL = 'http://127.0.0.1:3000';

// The e2e server gets its own database on the DATABASE_URL server (created, migrated and given
// the e2e admin app_user by global-setup.ts), so the e2e admin row never lands in the database
// you use for real work.
const e2eDb = new URL(
  process.env.DATABASE_URL ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
);
e2eDb.pathname = '/leadgen_e2e';
export const E2E_DATABASE_URL = e2eDb.toString();
