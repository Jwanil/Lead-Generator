/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 8 implements these */
// Task 2 stub. Task 8 replaces the bodies, not the signatures.
import type {
  CrmPreset,
  ExportColumnKey,
  ExportFormat,
  ExportPage,
  ExportRequest,
  ExportSourceRow,
  SafeExportBundle,
  SafeTable,
} from './types';

export * from './types';

/** ARCHITECTURE §10.1 CSV list + companyName. Task 8 fills it in. */
export const DEFAULT_EXPORT_COLUMNS: readonly ExportColumnKey[] = [];

/** rating, userRatingCount, reviews, regularOpeningHours, openingHours, reviewCount */
export const FORBIDDEN_EXPORT_KEYS: readonly string[] = [
  'rating',
  'userRatingCount',
  'reviews',
  'regularOpeningHours',
  'openingHours',
  'reviewCount',
];

export function prepareExport(
  rows: ExportSourceRow[],
  req: ExportRequest,
  opts: { now: Date },
): SafeExportBundle {
  throw new Error('not implemented: prepareExport');
}

export function applyCrmPreset(bundle: SafeExportBundle, preset: CrmPreset): SafeTable {
  throw new Error('not implemented: applyCrmPreset');
}

/** https://www.google.com/maps/place/?q=place_id:<id> */
export function googleMapsUrl(placeId: string): string {
  throw new Error('not implemented: googleMapsUrl');
}

/** leadgen-<page>-YYYYMMDD-HHmmss.<ext> */
export function exportFileName(
  page: ExportPage,
  format: ExportFormat,
  now: Date,
  ext: string,
): string {
  throw new Error('not implemented: exportFileName');
}
