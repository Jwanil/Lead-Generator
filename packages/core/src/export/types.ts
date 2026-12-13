import type { ContactStatus, FieldSource, Grade, LeadStage, NeedService, Reason } from '../domain';

export const EXPORT_FORMATS = [
  'csv',
  'xlsx',
  'pdf',
  'html',
  'json',
  'crm_preset',
  'gsheets',
] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type ExportPage = 'overview' | 'leads' | 'lead' | 'campaign' | 'compliance';
export type CrmPreset = 'hubspot' | 'zoho' | 'pipedrive';

export interface LeadFilters {
  country?: string[];
  grade?: Grade[];
  stage?: LeadStage[];
  service?: NeedService[];
  city?: string[];
  campaignId?: string[];
  q?: string;
  minConversion?: number;
}
export type LeadSortKey = 'conversion' | 'fit' | 'grade' | 'updatedAt' | 'createdAt' | 'name';
export interface LeadSort {
  key: LeadSortKey;
  dir: 'asc' | 'desc';
}

export const EXPORT_COLUMN_KEYS = [
  'grade',
  'conversionScore',
  'topReasons',
  'stage',
  'needs',
  'suggestedService',
  'companyName',
  'phone',
  'address',
  'website',
  'publicEmail',
  'googleMapsUrl',
  'campaign',
  'country',
  'city',
  'lastContactAt',
  'nextActionAt',
  'fitScore',
  'engagementScore',
] as const;
export type ExportColumnKey = (typeof EXPORT_COLUMN_KEYS)[number];

export interface ExportRequest {
  page: ExportPage;
  format: ExportFormat;
  filters: LeadFilters;
  sort: LeadSort;
  columns: ExportColumnKey[];
  leadId?: string;
  campaignId?: string;
  crmPreset?: CrmPreset;
  password?: string | null;
}

export interface ExportSourceRow {
  leadId: string;
  placeId: string | null;
  company: {
    name: string;
    nameSource: FieldSource;
    phoneE164: string | null;
    phoneSource: FieldSource | null;
    addressText: string | null;
    addressSource: FieldSource | null;
    websiteUrl: string | null;
    websiteSource: FieldSource | null;
    country: string;
    city: string | null;
  };
  grade: Grade | null;
  conversionScore: number | null;
  fitScore: number | null;
  engagementScore: number | null;
  reasons: Reason[];
  stage: LeadStage;
  needs: { service: NeedService; evidence: string; confidence: number }[];
  contacts: { email: string; status: ContactStatus; suppressed: boolean; roleAddress: boolean }[];
  campaignName: string | null;
  lastContactAt: Date | null;
  nextActionAt: Date | null;
  activity: { at: Date; type: string; summary: string }[];
}

declare const safe: unique symbol;

export interface SafeTable {
  readonly [safe]: true;
  name: string;
  columns: { key: string; header: string }[];
  rows: (string | number | null)[][];
}

export interface ExportSummary {
  byGrade: Record<Grade, number>;
  byStage: Record<LeadStage, number>;
  byCountry: Record<string, number>;
  funnel: { stage: LeadStage; count: number }[];
  topLeads: { label: string; grade: Grade | null; conversion: number | null; reasons: string[] }[];
}

export interface SafeExportBundle {
  readonly [safe]: true;
  page: ExportPage;
  generatedAt: Date;
  filters: LeadFilters;
  columns: string[];
  leads: SafeTable;
  needs: SafeTable;
  activity: SafeTable;
  summary: ExportSummary;
  excludedSuppressed: number;
  rowCount: number;
}
