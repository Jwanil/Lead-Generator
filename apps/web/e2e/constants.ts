// Fixed credentials for the e2e run only. The hash is bcrypt of E2E_PASSWORD (cost 12); it protects
// nothing real: the e2e server is local, throwaway, and these values are public in the repo.
export const E2E_EMAIL = 'e2e-admin@example.com';
export const E2E_PASSWORD = 'e2e-test-password';
export const E2E_PASSWORD_HASH = '$2b$12$Nt/LbLnBWQJuMPOMM4QRgOMpHdn.V79qEVIHkPa1FSmbaG/fVtBmy';
export const E2E_AUTH_SECRET = 'e2e-only-secret-not-for-real-use-0123456789abcdef';
export const E2E_BASE_URL = 'http://127.0.0.1:3000';
