// The leads table query: filters, sort and paging, shared with the export query (Task 34).
// Rows carry Places-sourced working copies (company name); `nameSource` tells the UI to
// show the Google Maps attribution. Nothing here is exported by itself.
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { FieldSource, Grade, LeadStage, NeedService, Reason } from '@leadgen/core/domain';
import type { LeadFilters, LeadSort } from '@leadgen/core/export';
import { campaign, company, lead, message, needSignal } from '../schema';
import type { DbOrTx } from './activity';

export interface LeadRow {
  id: string;
  companyName: string;
  nameSource: FieldSource;
  city: string | null;
  country: string;
  /** The company's IANA time zone, for dates. */
  timezone: string | null;
  grade: Grade | null;
  conversion: number | null;
  fit: number | null;
  stage: LeadStage;
  reasons: Reason[];
  services: NeedService[];
  campaignName: string | null;
  lastContactAt: Date | null;
  nextActionAt: Date | null;
  updatedAt: Date;
}

/** A need counts for the table and the service filter at this confidence or above. */
export const SERVICE_MIN_CONFIDENCE = 0.5;

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The WHERE for a lead list. Expects `lead` joined to `company`. */
export function leadFilterWhere(f: LeadFilters): SQL {
  const c: (SQL | undefined)[] = [];
  if (f.country?.length) c.push(inArray(company.country, f.country));
  if (f.grade?.length) c.push(inArray(lead.grade, f.grade));
  if (f.stage?.length) c.push(inArray(lead.stage, f.stage));
  if (f.city?.length) c.push(inArray(company.city, f.city));
  if (f.campaignId?.length) c.push(inArray(lead.campaignId, f.campaignId));
  if (f.service?.length) {
    c.push(
      sql`exists (select 1 from ${needSignal} where ${needSignal.leadId} = ${lead.id}
        and ${needSignal.service} in (${sql.join(
          f.service.map((s) => sql`${s}`),
          sql`, `,
        )})
        and ${needSignal.confidence} >= ${SERVICE_MIN_CONFIDENCE})`,
    );
  }
  const q = f.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    c.push(or(ilike(company.name, pattern), ilike(company.domain, pattern)));
  }
  if (f.minConversion !== undefined) {
    c.push(sql`${lead.conversionScore} >= ${f.minConversion}`);
  }
  return and(...c) ?? sql`true`;
}

/** ORDER BY: nulls last whatever the direction, then lead.id so paging is stable. */
export function leadOrderBy(s: LeadSort): SQL[] {
  const dir = s.dir === 'asc' ? asc : desc;
  let expr: SQL;
  switch (s.key) {
    case 'conversion':
      expr = sql`${lead.conversionScore}`;
      break;
    case 'fit':
      expr = sql`${lead.fitScore}`;
      break;
    case 'grade':
      // Rank so that `desc` means best first (A), and an unscored lead is NULL.
      expr = sql`(case ${lead.grade} when 'A' then 5 when 'B' then 4 when 'C' then 3
        when 'D' then 2 when 'F' then 1 end)`;
      break;
    case 'updatedAt':
      expr = sql`${lead.updatedAt}`;
      break;
    case 'createdAt':
      expr = sql`${lead.createdAt}`;
      break;
    case 'name':
      expr = sql`lower(${company.name})`;
      break;
  }
  return [sql`${dir(expr)} nulls last`, asc(lead.id)];
}

function asReasons(v: unknown): Reason[] {
  if (!v || typeof v !== 'object') return [];
  const r = (v as { reasons?: unknown }).reasons;
  return Array.isArray(r) ? (r as Reason[]) : [];
}

export async function queryLeads(
  db: DbOrTx,
  a: { filters: LeadFilters; sort: LeadSort; page: number; pageSize: 25 | 50 | 100 },
): Promise<{ rows: LeadRow[]; total: number }> {
  const where = leadFilterWhere(a.filters);
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(lead)
    .innerJoin(company, eq(lead.companyId, company.id))
    .where(where);

  const services = sql<NeedService[] | null>`(select jsonb_agg(distinct ${needSignal.service}
    order by ${needSignal.service}) from ${needSignal}
    where ${needSignal.leadId} = ${lead.id} and ${needSignal.confidence} >= ${SERVICE_MIN_CONFIDENCE})`;
  const lastContact = sql<Date | null>`(select max(coalesce(${message.sentAt}, ${message.receivedAt}))
    from ${message} where ${message.leadId} = ${lead.id})`;

  const rows = await db
    .select({
      id: lead.id,
      companyName: company.name,
      nameSource: company.nameSource,
      city: company.city,
      country: company.country,
      timezone: company.timezone,
      grade: lead.grade,
      conversion: lead.conversionScore,
      fit: lead.fitScore,
      stage: lead.stage,
      explanation: lead.scoreExplanation,
      services,
      campaignName: campaign.name,
      lastContactAt: lastContact.mapWith((v) => (v === null ? null : new Date(v as string))),
      nextActionAt: lead.nextActionAt,
      updatedAt: lead.updatedAt,
    })
    .from(lead)
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(campaign, eq(lead.campaignId, campaign.id))
    .where(where)
    .orderBy(...leadOrderBy(a.sort))
    .limit(a.pageSize)
    .offset((Math.max(1, a.page) - 1) * a.pageSize);

  return {
    total: n,
    rows: rows.map(({ explanation, services: svc, grade, ...r }) => ({
      ...r,
      grade: (grade as Grade | null) ?? null,
      reasons: asReasons(explanation),
      services: svc ?? [],
    })),
  };
}

export async function filterOptions(db: DbOrTx): Promise<{
  cities: { country: string; city: string }[];
  campaigns: { id: string; name: string }[];
}> {
  const cities = await db
    .selectDistinct({ country: company.country, city: company.city })
    .from(company)
    .innerJoin(lead, eq(lead.companyId, company.id))
    .where(sql`${company.city} is not null`)
    .orderBy(asc(company.country), asc(company.city));
  const campaigns = await db
    .select({ id: campaign.id, name: campaign.name })
    .from(campaign)
    .orderBy(asc(campaign.name), asc(campaign.id));
  return {
    cities: cities.map((c) => ({ country: c.country, city: c.city! })),
    campaigns,
  };
}
