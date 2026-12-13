import { describe, expect, it } from 'vitest';
import {
  EXPORT_COLUMN_KEYS,
  FORBIDDEN_EXPORT_KEYS,
  applyCrmPreset,
  exportFileName,
  googleMapsUrl,
  prepareExport,
} from './index';
import type { ExportColumnKey, ExportPage, ExportRequest, ExportSourceRow } from './index';

const now = new Date('2026-12-13T10:20:30Z');

function row(over: Partial<ExportSourceRow> = {}, co: Partial<ExportSourceRow['company']> = {}) {
  return {
    leadId: 'L_IN_1',
    placeId: 'FAKE_IN_001',
    company: {
      name: 'Sharma Dental',
      nameSource: 'places',
      phoneE164: '+919800000001',
      phoneSource: 'places',
      addressText: '1 MG Road, Pune',
      addressSource: 'places',
      websiteUrl: 'https://sharma-dental.example',
      websiteSource: 'website',
      country: 'IN',
      city: 'Pune',
      ...co,
    },
    grade: 'A',
    conversionScore: 82,
    fitScore: 70,
    engagementScore: 10,
    reasons: [
      { code: 'no_site', text: 'No website', points: 10 },
      { code: 'slow', text: 'Slow site', points: 5 },
    ],
    stage: 'new',
    needs: [
      { service: 'website', evidence: 'No site found', confidence: 0.6 },
      { service: 'booking', evidence: 'No booking form', confidence: 0.9 },
    ],
    contacts: [
      {
        email: 'info@sharma-dental.example',
        status: 'active',
        suppressed: false,
        roleAddress: true,
      },
    ],
    campaignName: 'Pune dentists',
    lastContactAt: new Date('2026-12-01T20:00:00Z'),
    nextActionAt: null,
    activity: [{ at: new Date('2026-12-01T20:00:00Z'), type: 'email.sent', summary: 'Sent' }],
    ...over,
  } as ExportSourceRow;
}
const usRow = (over: Partial<ExportSourceRow> = {}, co: Partial<ExportSourceRow['company']> = {}) =>
  row(
    {
      leadId: 'L_US_1',
      placeId: 'FAKE_US_001',
      ...over,
    },
    {
      name: 'Austin Dental',
      phoneE164: '+15125550101',
      country: 'US',
      city: 'Austin',
      websiteUrl: 'https://austin-dental.example',
      ...co,
    },
  );

const req = (
  columns: ExportColumnKey[],
  page: ExportPage = 'leads',
  extra: Partial<ExportRequest> = {},
): ExportRequest => ({
  page,
  format: 'csv',
  filters: {},
  sort: { key: 'conversion', dir: 'desc' },
  columns,
  ...extra,
});
const cell = (rows: ExportSourceRow[], key: ExportColumnKey, r: Partial<ExportRequest> = {}) => {
  const b = prepareExport(rows, req([key], 'leads', r), { now });
  return b.leads.rows[0]?.[0];
};

describe('Places guard', () => {
  it('blanks Places-sourced name, phone, address and links to Maps (IN)', () => {
    const b = prepareExport([row()], req(['companyName', 'phone', 'address', 'googleMapsUrl']), {
      now,
    });
    expect(b.leads.rows[0]).toEqual([
      null,
      null,
      null,
      'https://www.google.com/maps/place/?q=place_id:FAKE_IN_001',
    ]);
  });
  it('exports own fields after Confirm details (IN and US)', () => {
    const co = { nameSource: 'manual', phoneSource: 'manual', addressSource: 'manual' } as const;
    expect(cell([row({}, co)], 'companyName')).toBe('Sharma Dental');
    expect(cell([row({}, co)], 'phone')).toBe('+919800000001');
    expect(cell([usRow({}, co)], 'companyName')).toBe('Austin Dental');
    expect(cell([usRow({}, co)], 'address')).toBe('1 MG Road, Pune');
  });
  it('exports website only from website or manual', () => {
    expect(cell([row()], 'website')).toBe('https://sharma-dental.example');
    expect(cell([row({}, { websiteSource: 'manual' })], 'website')).toBe(
      'https://sharma-dental.example',
    );
    expect(cell([row({}, { websiteSource: 'places' })], 'website')).toBeNull();
    expect(cell([row({}, { websiteSource: null })], 'website')).toBeNull();
  });
  it('throws on unknown column and never emits forbidden keys', () => {
    expect(() =>
      prepareExport([row()], req(['rating' as unknown as ExportColumnKey]), { now }),
    ).toThrow();
    const b = prepareExport(
      [row(), usRow()],
      req([...EXPORT_COLUMN_KEYS], 'leads', { format: 'json' }),
      {
        now,
      },
    );
    const all = [b.leads, b.needs, b.activity, applyCrmPreset(b, 'hubspot')].flatMap((t) =>
      t.columns.flatMap((c) => [c.key, c.header]),
    );
    for (const k of all)
      for (const f of FORBIDDEN_EXPORT_KEYS) expect(k.toLowerCase()).not.toContain(f.toLowerCase());
  });
});

describe('suppression', () => {
  const sup = (status: 'unsubscribed' | 'do_not_contact') =>
    row({
      leadId: 'S',
      contacts: [{ email: 'x@a.example', status, suppressed: false, roleAddress: false }],
    });
  it('excludes suppressed leads everywhere except compliance', () => {
    const rows = [
      row(),
      sup('unsubscribed'),
      sup('do_not_contact'),
      usRow({
        contacts: [
          { email: 'y@a.example', status: 'active', suppressed: true, roleAddress: false },
        ],
      }),
    ];
    const b = prepareExport(rows, req(['grade']), { now });
    expect(b.rowCount).toBe(1);
    expect(b.excludedSuppressed).toBe(3);
    expect(b.needs.rows.every((r) => r[0] === 'L_IN_1')).toBe(true);
    expect(b.activity.rows.every((r) => r[0] === 'L_IN_1')).toBe(true);
    expect(b.summary.byCountry).toEqual({ IN: 1 });
    const c = prepareExport(rows, req(['grade'], 'compliance'), { now });
    expect(c.rowCount).toBe(4);
    expect(c.excludedSuppressed).toBe(0);
  });
  it('skips bounced email and uses the next active role address', () => {
    const r = row({
      contacts: [
        { email: 'bad@a.example', status: 'bounced', suppressed: false, roleAddress: true },
        { email: 'owner@a.example', status: 'active', suppressed: false, roleAddress: false },
        { email: 'info@a.example', status: 'active', suppressed: false, roleAddress: true },
      ],
    });
    expect(cell([r], 'publicEmail')).toBe('info@a.example');
    const only = row({
      contacts: [
        { email: 'bad@a.example', status: 'bounced', suppressed: false, roleAddress: true },
      ],
    });
    expect(cell([only], 'publicEmail')).toBeNull();
  });
});

describe('cells', () => {
  it('formats reasons, needs, service and dates in company time zone', () => {
    const b = prepareExport(
      [row(), usRow()],
      req(['topReasons', 'needs', 'suggestedService', 'lastContactAt']),
      { now },
    );
    expect(b.leads.rows[0]).toEqual([
      'No website; Slow site',
      'booking, website',
      'booking',
      '2 Dec 2026',
    ]);
    expect(b.leads.rows[1]?.[3]).toBe('Dec 1, 2026');
  });
  it('adds ISO columns only for json', () => {
    const j = prepareExport([row()], req(['lastContactAt'], 'leads', { format: 'json' }), { now });
    expect(j.leads.columns.map((c) => c.key)).toEqual(['lastContactAt', 'lastContactAtIso']);
    expect(j.leads.rows[0]?.[1]).toBe('2026-12-01T20:00:00.000Z');
    const c = prepareExport([row()], req(['lastContactAt']), { now });
    expect(c.leads.columns).toHaveLength(1);
  });
});

describe('summary', () => {
  it('counts and ranks top leads with safe labels', () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      i % 2 ? usRow({ conversionScore: i, grade: 'B' }) : row({ conversionScore: i }),
    );
    const b = prepareExport(rows, req(['grade']), { now });
    expect(b.summary.byGrade).toMatchObject({ A: 15, B: 15 });
    expect(b.summary.byStage.new).toBe(30);
    expect(b.summary.byCountry).toEqual({ IN: 15, US: 15 });
    expect(b.summary.topLeads).toHaveLength(25);
    expect(b.summary.topLeads[0]).toMatchObject({ conversion: 29, label: 'Lead in Austin' });
    const m = prepareExport([row({}, { nameSource: 'manual' })], req(['grade']), { now });
    expect(m.summary.topLeads[0]?.label).toBe('Sharma Dental');
  });
});

describe('CRM presets', () => {
  const own = { nameSource: 'manual', phoneSource: 'manual', addressSource: 'manual' } as const;
  const b = prepareExport([row({ stage: 'contacted' }, own), usRow()], req(['grade']), { now });
  it('hubspot', () => {
    const t = applyCrmPreset(b, 'hubspot');
    expect(t.columns.map((c) => c.header)).toEqual([
      'Company name',
      'Company Domain Name',
      'Phone Number',
      'City',
      'Country/Region',
      'Email',
      'Lead Status',
      'Description',
    ]);
    expect(t.rows[0]).toEqual([
      'Sharma Dental',
      'sharma-dental.example',
      '+919800000001',
      'Pune',
      'IN',
      'info@sharma-dental.example',
      'Attempted to contact',
      'No website; Slow site',
    ]);
    expect(t.rows[1]?.[0]).toBeNull();
    expect(t.rows[1]?.[2]).toBeNull();
  });
  it('zoho', () => {
    const t = applyCrmPreset(b, 'zoho');
    expect(t.columns.map((c) => c.header)).toEqual([
      'Company',
      'Website',
      'Phone',
      'City',
      'Country',
      'Email',
      'Lead Status',
      'Lead Source',
      'Description',
    ]);
    expect(t.rows[1]?.[7]).toBe('Lead Generator');
    expect(t.rows[1]?.[6]).toBe('New');
  });
  it('pipedrive', () => {
    const t = applyCrmPreset(b, 'pipedrive');
    expect(t.columns.map((c) => c.header)).toEqual([
      'Organization - Name',
      'Organization - Address',
      'Person - Email',
      'Deal - Title',
      'Note',
    ]);
    expect(t.rows[0]?.[1]).toBe('1 MG Road, Pune');
    expect(t.rows[1]?.[1]).toBeNull();
  });
});

describe('helpers', () => {
  it('file name and maps url', () => {
    expect(exportFileName('leads', 'csv', now, 'csv')).toBe('leadgen-leads-20261213-102030.csv');
    expect(googleMapsUrl('X')).toBe('https://www.google.com/maps/place/?q=place_id:X');
  });
});
