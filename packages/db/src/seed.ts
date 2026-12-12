import { pathToFileURL } from 'node:url';
import { and, eq, inArray } from 'drizzle-orm';
import { toE164 } from '@leadgen/core';
import { createDb, type Db } from './client';
import { findUserByEmail, seedReference } from './reference';
import { campaign, company, lead } from './schema';

// `pnpm db:seed`: FAKE demo data for development only (campaigns, companies, leads).
// Do not run it against the database you use for real work. All data here is fake:
// `.example` domains, reserved/fictional phone ranges, obviously placeholder names.
// Nothing refers to a real business. Reference data (admin user, draft country policies)
// comes from reference.ts, which `pnpm db:migrate` already applies; it is re-applied here so
// the fake campaigns have an owner.

const MARKETS = {
  IN: {
    campaignName: 'Dental clinics in Ahmedabad',
    industries: ['dental'],
    placeTypes: ['dentist'],
    servicesFocus: ['website', 'seo'],
    locations: [{ city: 'Ahmedabad', region: 'Gujarat' }],
    category: 'Dental clinic',
    namePrefix: 'Sample Dental Care',
    region: 'Gujarat',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    cityTier: 2,
    phone: (n: number) => `+91 98${String(n).padStart(3, '0')} 00${String(n).padStart(3, '0')}`,
  },
  US: {
    campaignName: 'Plumbers in Austin, TX',
    industries: ['plumbing'],
    placeTypes: ['plumber'],
    servicesFocus: ['website', 'local_seo'],
    locations: [{ city: 'Austin', region: 'TX' }],
    category: 'Plumber',
    namePrefix: 'Sample Plumbing Co',
    region: 'TX',
    timezone: 'America/Chicago',
    currency: 'USD',
    cityTier: null,
    phone: (n: number) => `+1 512-555-01${String(n).padStart(2, '0')}`,
  },
} as const;

const COMPANIES_PER_MARKET = 10;

export async function seed(db: Db, env: { ADMIN_EMAIL?: string } = {}): Promise<void> {
  // Idempotency: every write is insert-if-missing keyed on a natural key
  // (email, country, campaign name, company domain, company_id). Nothing is updated,
  // deleted or truncated, so human edits (e.g. legal review) and the
  // append-only `suppression` table are never disturbed.
  const { adminEmail } = await seedReference(db, env);
  const admin = adminEmail ? await findUserByEmail(db, adminEmail) : null;

  for (const [country, m] of Object.entries(MARKETS)) {
    let [camp] = await db
      .select()
      .from(campaign)
      .where(and(eq(campaign.name, m.campaignName), eq(campaign.country, country)));
    if (!camp) {
      [camp] = await db
        .insert(campaign)
        .values({
          name: m.campaignName,
          country,
          industries: [...m.industries],
          placeTypes: [...m.placeTypes],
          servicesFocus: [...m.servicesFocus],
          locations: m.locations,
          createdBy: admin?.id ?? null,
        })
        .returning();
    }

    const rows = Array.from({ length: COMPANIES_PER_MARKET }, (_, i) => {
      const n = i + 1;
      const nn = String(n).padStart(2, '0');
      const phone = toE164(m.phone(n), country);
      if (!phone) throw new Error(`Seed phone for ${country} #${n} is not valid E.164`);
      return {
        name: `${m.namePrefix} ${nn}`,
        domain: `${country.toLowerCase()}-sample-${nn}.example`,
        phoneE164: phone,
        addressText: `${n} Sample Street, Fake Town`,
        nameSource: 'manual' as const,
        phoneSource: 'manual' as const,
        addressSource: 'manual' as const,
        category: m.category,
        country,
        region: m.region,
        timezone: m.timezone,
        currency: m.currency,
        siteLanguage: 'en',
        websiteUrl: `https://${country.toLowerCase()}-sample-${nn}.example`,
        hasWebsite: true,
        source: 'manual' as const,
        cityTier: m.cityTier,
      };
    });
    // place_id stays NULL (Google data only); domains are the idempotency key.
    const domains = rows.map((r) => r.domain);
    const present = await db
      .select({ domain: company.domain })
      .from(company)
      .where(inArray(company.domain, domains));
    const have0 = new Set(present.map((c) => c.domain));
    const toInsert = rows.filter((r) => !have0.has(r.domain));
    if (toInsert.length > 0) await db.insert(company).values(toInsert);

    const companies = await db
      .select({ id: company.id })
      .from(company)
      .where(inArray(company.domain, domains));
    const existing = await db
      .select({ companyId: lead.companyId })
      .from(lead)
      .where(
        inArray(
          lead.companyId,
          companies.map((c) => c.id),
        ),
      );
    const have = new Set(existing.map((l) => l.companyId));
    const missing = companies.filter((c) => !have.has(c.id));
    if (missing.length > 0 && camp) {
      await db
        .insert(lead)
        .values(
          missing.map((c) => ({ companyId: c.id, campaignId: camp.id, stage: 'new' as const })),
        );
    }
  }
}

// Run as a script (`pnpm db:seed`), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  const { db, pool } = createDb(url);
  try {
    await seed(db, { ADMIN_EMAIL: process.env.ADMIN_EMAIL });
    console.log('Seed complete');
  } finally {
    await pool.end();
  }
}
