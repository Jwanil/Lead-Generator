import { createDb } from './client';
import { runMigrations } from './migrations';
import { seedReference } from './reference';

// `pnpm db:migrate`: apply migrations, then ensure the reference data (admin app_user and
// draft country policies). The compose `migrate` service runs this too. Fake demo data is
// separate: `pnpm db:seed` (development only).

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { db, pool } = createDb(url);
try {
  await runMigrations(db);
  console.log('Migrations applied');
  const { adminEmail } = await seedReference(db, process.env);
  console.log(
    'Reference data ensured (draft country policies IN, US, GB; mailboxes in, us; settings)',
  );
  if (adminEmail) {
    console.log('Admin app_user ensured for ADMIN_EMAIL');
  } else {
    console.warn(
      'warning: ADMIN_EMAIL is not set, so no admin app_user was created and nobody can sign in. ' +
        'Set it in .env.local and run pnpm db:migrate (or pnpm start) again.',
    );
  }
} finally {
  await pool.end();
}
