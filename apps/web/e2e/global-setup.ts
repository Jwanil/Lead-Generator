import { createDb, seedReference } from '@leadgen/db';
import { ensureDatabase, runMigrations } from '@leadgen/db/migrations';
import { E2E_DATABASE_URL, E2E_EMAIL } from './constants';

// Sign-in needs an app_user row for ADMIN_EMAIL; `pnpm db:migrate` creates it the same way.
export default async function globalSetup(): Promise<void> {
  await ensureDatabase(E2E_DATABASE_URL);
  const { db, pool } = createDb(E2E_DATABASE_URL);
  try {
    await runMigrations(db);
    await seedReference(db, { ADMIN_EMAIL: E2E_EMAIL });
  } finally {
    await pool.end();
  }
}
