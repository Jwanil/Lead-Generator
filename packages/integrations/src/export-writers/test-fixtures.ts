// Test-only fixtures: IN and US source rows run through prepareExport.
import { DEFAULT_EXPORT_COLUMNS, prepareExport } from '@leadgen/core/export';
import type { ExportSourceRow, SafeExportBundle } from '@leadgen/core/export';
import type { HtmlStrings } from './types';

export const NOW = new Date('2026-12-13T10:20:30Z');

export const STRINGS: HtmlStrings = {
  title: 'Lead export',
  generatedAt: 'Generated at',
  filters: 'Filters',
  search: 'Search',
  byGrade: 'By grade',
  byStage: 'By stage',
  byCountry: 'India vs US',
  topLeads: 'Top leads',
  rows: 'Rows',
};

function base(over: Partial<ExportSourceRow>, co: Partial<ExportSourceRow['company']>) {
  return {
    leadId: 'L1',
    placeId: 'FAKE_IN_001',
    company: {
      name: 'Sharma Dental',
      nameSource: 'manual',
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
    reasons: [{ code: 'no_site', text: 'No website', points: 10 }],
    stage: 'new',
    needs: [{ service: 'website', evidence: 'No site found', confidence: 0.9 }],
    contacts: [
      { email: 'info@sharma.example', status: 'active', suppressed: false, roleAddress: true },
    ],
    campaignName: 'Pune dentists',
    lastContactAt: null,
    nextActionAt: null,
    activity: [{ at: new Date('2026-12-01T20:00:00Z'), type: 'email.sent', summary: 'Sent' }],
    ...over,
  } as ExportSourceRow;
}

export function sourceRows(): ExportSourceRow[] {
  return [
    base({ leadId: 'L_IN', grade: 'A' }, { name: 'स्माइल डेंटल क्लिनिक' }),
    base(
      {
        leadId: 'L_US',
        placeId: 'FAKE_US_001',
        grade: 'C',
        stage: 'qualified',
        conversionScore: 40,
        campaignName: 'Austin, "plumbers"',
        reasons: [{ code: 'x', text: '=SUM(A1)', points: 1 }],
      },
      { name: 'Acme Plumbing, Inc', country: 'US', city: 'Austin' },
    ),
    base(
      { leadId: 'L_PL', placeId: 'FAKE_IN_002', grade: 'B', conversionScore: 60 },
      { name: 'Places Name Hidden', nameSource: 'places', city: 'Surat' },
    ),
  ];
}

export function bundle(columns = [...DEFAULT_EXPORT_COLUMNS]): SafeExportBundle {
  return prepareExport(
    sourceRows(),
    {
      page: 'leads',
      format: 'csv',
      filters: {},
      sort: { key: 'conversion', dir: 'desc' },
      columns,
    },
    { now: NOW },
  );
}
