import { eq } from 'drizzle-orm';
import type { FieldSource } from '@leadgen/core/domain';
import { company, lead } from '../schema';
import type { DbOrTx } from './activity';

export interface EnrichTarget {
  leadId: string;
  companyId: string;
  name: string;
  nameSource: FieldSource;
  city: string | null;
  country: string;
  region: string | null;
  websiteUrl: string | null;
  websiteSource: FieldSource | null;
  timezone: string | null;
  currency: string | null;
  cityTier: number | null;
  socialLinks: string[];
}

function asStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export async function loadEnrichTarget(db: DbOrTx, leadId: string): Promise<EnrichTarget | null> {
  const [r] = await db
    .select({
      leadId: lead.id,
      companyId: company.id,
      name: company.name,
      nameSource: company.nameSource,
      city: company.city,
      country: company.country,
      region: company.region,
      websiteUrl: company.websiteUrl,
      websiteSource: company.websiteSource,
      timezone: company.timezone,
      currency: company.currency,
      cityTier: company.cityTier,
      socialLinks: company.socialLinks,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(eq(lead.id, leadId));
  return r ? { ...r, socialLinks: asStrings(r.socialLinks) } : null;
}

/** Writes only the fields that are present (undefined means leave unchanged). */
export async function saveEnrichment(
  db: DbOrTx,
  companyId: string,
  p: {
    websiteUrl?: string;
    websiteSource?: FieldSource;
    domain?: string | null;
    hasWebsite?: boolean;
    socialLinks?: string[];
    timezone?: string | null;
    currency?: string | null;
    cityTier?: number | null;
  },
): Promise<void> {
  const set: Partial<typeof company.$inferInsert> = {};
  if (p.websiteUrl !== undefined) set.websiteUrl = p.websiteUrl;
  if (p.websiteSource !== undefined) set.websiteSource = p.websiteSource;
  if (p.domain !== undefined) set.domain = p.domain;
  if (p.hasWebsite !== undefined) set.hasWebsite = p.hasWebsite;
  if (p.socialLinks !== undefined) set.socialLinks = p.socialLinks;
  if (p.timezone !== undefined) set.timezone = p.timezone;
  if (p.currency !== undefined) set.currency = p.currency;
  if (p.cityTier !== undefined) set.cityTier = p.cityTier;
  if (Object.keys(set).length === 0) return;
  await db.update(company).set(set).where(eq(company.id, companyId));
}
