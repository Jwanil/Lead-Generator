// Export rules. prepareExport is the ONLY constructor of SafeTable / SafeExportBundle, so the
// Places guard and suppression filter cannot be bypassed by a writer (Task 34).
import { formatDate } from '../format';
import { GRADES, LEAD_STAGES } from '../domain';
import type { Grade, LeadStage } from '../domain';
import { EXPORT_COLUMN_KEYS } from './types';
import type {
  CrmPreset,
  ExportColumnKey,
  ExportFormat,
  ExportPage,
  ExportRequest,
  ExportSourceRow,
  ExportSummary,
  SafeExportBundle,
  SafeTable,
} from './types';

export * from './types';

/** ARCHITECTURE §10.1 CSV list + companyName. */
export const DEFAULT_EXPORT_COLUMNS: readonly ExportColumnKey[] = [
  'grade',
  'conversionScore',
  'topReasons',
  'stage',
  'needs',
  'suggestedService',
  'companyName',
  'website',
  'publicEmail',
  'googleMapsUrl',
  'campaign',
  'country',
  'city',
  'lastContactAt',
  'nextActionAt',
];

/** rating, userRatingCount, reviews, regularOpeningHours, openingHours, reviewCount */
export const FORBIDDEN_EXPORT_KEYS: readonly string[] = [
  'rating',
  'userRatingCount',
  'reviews',
  'regularOpeningHours',
  'openingHours',
  'reviewCount',
];

const HEADERS: Record<ExportColumnKey, string> = {
  grade: 'Grade',
  conversionScore: 'Conversion score',
  topReasons: 'Top reasons',
  stage: 'Stage',
  needs: 'Needs',
  suggestedService: 'Suggested service',
  companyName: 'Company name',
  phone: 'Phone',
  address: 'Address',
  website: 'Website',
  publicEmail: 'Public email',
  googleMapsUrl: 'Google Maps link',
  campaign: 'Campaign',
  country: 'Country',
  city: 'City',
  lastContactAt: 'Last contact',
  nextActionAt: 'Next action',
  fitScore: 'Fit score',
  engagementScore: 'Engagement score',
};

const TZ_BY_COUNTRY: Record<string, string> = {
  IN: 'Asia/Kolkata',
  US: 'America/Chicago',
  GB: 'Europe/London',
  CA: 'America/Toronto',
  AU: 'Australia/Sydney',
  SG: 'Asia/Singapore',
  AE: 'Asia/Dubai',
};

const SUPPRESSING_STATUSES = new Set(['unsubscribed', 'do_not_contact']);

const brand = <T extends object>(v: T): T & { readonly [k: symbol]: true } =>
  v as T & { readonly [k: symbol]: true };

type Cell = string | number | null;

interface CrmRow {
  name: string | null;
  website: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  country: string;
  email: string | null;
  stage: LeadStage;
  reasons: string;
  suggestedService: string | null;
}
const crmRows = new WeakMap<object, CrmRow[]>();

export function googleMapsUrl(placeId: string): string {
  return `https://www.google.com/maps/place/?q=place_id:${placeId}`;
}

export function exportFileName(
  page: ExportPage,
  format: ExportFormat,
  now: Date,
  ext: string,
): string {
  void format;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const d = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}`;
  const t = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
  return `leadgen-${page}-${d}-${t}.${ext}`;
}

function isSuppressedRow(row: ExportSourceRow): boolean {
  return row.contacts.some((c) => c.suppressed || SUPPRESSING_STATUSES.has(c.status));
}

function pickEmail(row: ExportSourceRow, page: ExportPage): string | null {
  const usable = row.contacts.filter((c) =>
    page === 'compliance' ? true : c.status === 'active' && !c.suppressed,
  );
  const preferred = usable.find((c) => c.roleAddress && c.status === 'active') ?? usable[0];
  return preferred?.email ?? null;
}

function ownName(row: ExportSourceRow): string | null {
  return row.company.nameSource === 'places' ? null : row.company.name;
}

function label(row: ExportSourceRow): string {
  return ownName(row) ?? `Lead in ${row.company.city ?? row.company.country}`;
}

function sortedNeeds(row: ExportSourceRow) {
  return [...row.needs].sort((a, b) => b.confidence - a.confidence);
}

function fmt(row: ExportSourceRow, d: Date | null): string | null {
  if (!d) return null;
  const tz = TZ_BY_COUNTRY[row.company.country] ?? 'UTC';
  return formatDate(d, row.company.country, tz);
}

function cellFor(row: ExportSourceRow, key: ExportColumnKey, page: ExportPage): Cell {
  const c = row.company;
  switch (key) {
    case 'grade':
      return row.grade;
    case 'conversionScore':
      return row.conversionScore;
    case 'topReasons':
      return row.reasons.map((r) => r.text).join('; ');
    case 'stage':
      return row.stage;
    case 'needs':
      return sortedNeeds(row)
        .map((n) => n.service)
        .join(', ');
    case 'suggestedService':
      return sortedNeeds(row)[0]?.service ?? null;
    case 'companyName':
      return ownName(row);
    case 'phone':
      return c.phoneSource === 'places' || c.phoneSource === null ? null : c.phoneE164;
    case 'address':
      return c.addressSource === 'places' || c.addressSource === null ? null : c.addressText;
    case 'website':
      return c.websiteSource === 'website' || c.websiteSource === 'manual' ? c.websiteUrl : null;
    case 'publicEmail':
      return pickEmail(row, page);
    case 'googleMapsUrl':
      return row.placeId ? googleMapsUrl(row.placeId) : null;
    case 'campaign':
      return row.campaignName;
    case 'country':
      return c.country;
    case 'city':
      return c.city;
    case 'lastContactAt':
      return fmt(row, row.lastContactAt);
    case 'nextActionAt':
      return fmt(row, row.nextActionAt);
    case 'fitScore':
      return row.fitScore;
    case 'engagementScore':
      return row.engagementScore;
  }
}

function assertNoForbidden(keys: string[]): void {
  const forbidden = FORBIDDEN_EXPORT_KEYS.map((k) => k.toLowerCase());
  for (const k of keys) {
    const l = k.toLowerCase().replace(/[\s_-]/g, '');
    if (forbidden.some((f) => l === f.toLowerCase() || l.includes(f.toLowerCase()))) {
      throw new Error(`Forbidden export column: ${k}`);
    }
  }
}

function makeTable(name: string, columns: { key: string; header: string }[], rows: Cell[][]) {
  assertNoForbidden(columns.flatMap((c) => [c.key, c.header]));
  return brand({ name, columns, rows }) as unknown as SafeTable;
}

export function prepareExport(
  rows: ExportSourceRow[],
  req: ExportRequest,
  opts: { now: Date },
): SafeExportBundle {
  const known = new Set<string>(EXPORT_COLUMN_KEYS);
  for (const k of req.columns) {
    if (!known.has(k)) throw new Error(`Unknown export column: ${String(k)}`);
  }
  const page = req.page;
  const included = page === 'compliance' ? rows : rows.filter((r) => !isSuppressedRow(r));
  const excludedSuppressed = rows.length - included.length;

  const isJson = req.format === 'json';
  const cols: { key: string; header: string }[] = req.columns.map((k) => ({
    key: k,
    header: HEADERS[k],
  }));
  const isoKeys: ExportColumnKey[] = isJson
    ? req.columns.filter((k) => k === 'lastContactAt' || k === 'nextActionAt')
    : [];
  for (const k of isoKeys) cols.push({ key: `${k}Iso`, header: `${HEADERS[k]} (ISO)` });

  const leadRows = included.map((r) => {
    const cells: Cell[] = req.columns.map((k) => cellFor(r, k, page));
    for (const k of isoKeys) {
      const d = k === 'lastContactAt' ? r.lastContactAt : r.nextActionAt;
      cells.push(d ? d.toISOString() : null);
    }
    return cells;
  });

  const needsRows: Cell[][] = [];
  const activityRows: Cell[][] = [];
  for (const r of included) {
    for (const n of sortedNeeds(r)) {
      needsRows.push([r.leadId, label(r), n.service, n.evidence, n.confidence]);
    }
    for (const a of r.activity) {
      activityRows.push([r.leadId, label(r), fmt(r, a.at), a.type, a.summary]);
    }
  }

  const byGrade = Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;
  const byStage = Object.fromEntries(LEAD_STAGES.map((s) => [s, 0])) as Record<LeadStage, number>;
  const byCountry: Record<string, number> = {};
  for (const r of included) {
    if (r.grade) byGrade[r.grade]++;
    byStage[r.stage]++;
    byCountry[r.company.country] = (byCountry[r.company.country] ?? 0) + 1;
  }
  const summary: ExportSummary = {
    byGrade,
    byStage,
    byCountry,
    funnel: LEAD_STAGES.map((stage) => ({ stage, count: byStage[stage] })),
    topLeads: [...included]
      .sort((a, b) => (b.conversionScore ?? -1) - (a.conversionScore ?? -1))
      .slice(0, 25)
      .map((r) => ({
        label: label(r),
        grade: r.grade,
        conversion: r.conversionScore,
        reasons: r.reasons.map((x) => x.text),
      })),
  };

  const bundle = brand({
    page,
    generatedAt: opts.now,
    filters: req.filters,
    columns: cols.map((c) => c.key),
    leads: makeTable('Leads', cols, leadRows),
    needs: makeTable(
      'Needs',
      [
        { key: 'leadId', header: 'Lead ID' },
        { key: 'lead', header: 'Lead' },
        { key: 'service', header: 'Service' },
        { key: 'evidence', header: 'Evidence' },
        { key: 'confidence', header: 'Confidence' },
      ],
      needsRows,
    ),
    activity: makeTable(
      'Activity',
      [
        { key: 'leadId', header: 'Lead ID' },
        { key: 'lead', header: 'Lead' },
        { key: 'at', header: 'When' },
        { key: 'type', header: 'Type' },
        { key: 'summary', header: 'Summary' },
      ],
      activityRows,
    ),
    summary,
    excludedSuppressed,
    rowCount: included.length,
  }) as unknown as SafeExportBundle;

  crmRows.set(
    bundle,
    included.map((r) => ({
      name: ownName(r),
      website: cellFor(r, 'website', page) as string | null,
      phone: cellFor(r, 'phone', page) as string | null,
      address: cellFor(r, 'address', page) as string | null,
      city: r.company.city,
      country: r.company.country,
      email: pickEmail(r, page),
      stage: r.stage,
      reasons: r.reasons.map((x) => x.text).join('; '),
      suggestedService: sortedNeeds(r)[0]?.service ?? null,
    })),
  );
  return bundle;
}

const LEAD_STATUS: Record<LeadStage, string> = {
  new: 'New',
  qualified: 'Qualified',
  approved_to_contact: 'Qualified',
  contacted: 'Attempted to contact',
  replied: 'Connected',
  meeting_booked: 'Connected',
  proposal_sent: 'Qualified',
  won: 'Qualified',
  lost: 'Lost',
  disqualified: 'Unqualified',
};

function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(
      /^www\./,
      '',
    );
  } catch {
    return null;
  }
}

export function applyCrmPreset(bundle: SafeExportBundle, preset: CrmPreset): SafeTable {
  const src = crmRows.get(bundle);
  if (!src) throw new Error('applyCrmPreset requires a bundle created by prepareExport');
  const h = (headers: string[]) => headers.map((x) => ({ key: x, header: x }));
  switch (preset) {
    case 'hubspot':
      return makeTable(
        'HubSpot',
        h([
          'Company name',
          'Company Domain Name',
          'Phone Number',
          'City',
          'Country/Region',
          'Email',
          'Lead Status',
          'Description',
        ]),
        src.map((r) => [
          r.name,
          domainOf(r.website),
          r.phone,
          r.city,
          r.country,
          r.email,
          LEAD_STATUS[r.stage],
          r.reasons,
        ]),
      );
    case 'zoho':
      return makeTable(
        'Zoho CRM',
        h([
          'Company',
          'Website',
          'Phone',
          'City',
          'Country',
          'Email',
          'Lead Status',
          'Lead Source',
          'Description',
        ]),
        src.map((r) => [
          r.name,
          r.website,
          r.phone,
          r.city,
          r.country,
          r.email,
          LEAD_STATUS[r.stage],
          'Lead Generator',
          r.reasons,
        ]),
      );
    case 'pipedrive':
      return makeTable(
        'Pipedrive',
        h([
          'Organization - Name',
          'Organization - Address',
          'Person - Email',
          'Deal - Title',
          'Note',
        ]),
        src.map((r) => [
          r.name,
          r.address,
          r.email,
          r.name
            ? `${r.name}${r.suggestedService ? ` - ${r.suggestedService}` : ''}`
            : r.suggestedService,
          r.reasons,
        ]),
      );
  }
}
