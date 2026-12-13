import { GRADES, LEAD_STAGES, NEED_SERVICES } from '@leadgen/core/domain';
import type { LeadFilters, LeadSort, LeadSortKey } from '@leadgen/core/export';

export type PageSize = 25 | 50 | 100;
export interface LeadListState {
  filters: LeadFilters;
  sort: LeadSort;
  page: number;
  pageSize: PageSize;
}

export const PAGE_SIZES: readonly PageSize[] = [25, 50, 100];
export const SORT_KEYS: readonly LeadSortKey[] = [
  'conversion',
  'fit',
  'grade',
  'updatedAt',
  'createdAt',
  'name',
];
export const DEFAULT_SORT: LeadSort = { key: 'conversion', dir: 'desc' };
export const DEFAULT_PAGE_SIZE: PageSize = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function enumValues<T extends string>(
  sp: URLSearchParams,
  key: string,
  allowed: readonly T[],
): T[] {
  const out: T[] = [];
  for (const v of sp.getAll(key)) {
    const hit = allowed.find((a) => a === v);
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

function uniq(values: string[]): string[] {
  return [...new Set(values)];
}

/** Reads the leads page URL. Anything invalid is dropped; nothing here throws. */
export function parseLeadSearchParams(sp: URLSearchParams): LeadListState {
  const filters: LeadFilters = {};

  const country = uniq(
    sp
      .getAll('country')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^[A-Z]{2}$/.test(c)),
  );
  if (country.length) filters.country = country;
  const grade = enumValues(sp, 'grade', GRADES);
  if (grade.length) filters.grade = grade;
  const stage = enumValues(sp, 'stage', LEAD_STAGES);
  if (stage.length) filters.stage = stage;
  const service = enumValues(sp, 'service', NEED_SERVICES);
  if (service.length) filters.service = service;
  const city = uniq(
    sp
      .getAll('city')
      .map((c) => c.trim())
      .filter((c) => c.length > 0 && c.length <= 120),
  );
  if (city.length) filters.city = city;
  const campaignId = uniq(sp.getAll('campaignId').filter((c) => UUID.test(c)));
  if (campaignId.length) filters.campaignId = campaignId;
  const q = (sp.get('q') ?? '').trim().slice(0, 200);
  if (q) filters.q = q;
  const mc = sp.get('minConversion');
  if (mc !== null && mc.trim() !== '' && Number.isFinite(Number(mc))) {
    filters.minConversion = Math.min(100, Math.max(0, Math.round(Number(mc))));
  }

  const key = SORT_KEYS.find((k) => k === sp.get('sort')) ?? DEFAULT_SORT.key;
  const dirParam = sp.get('dir');
  const dir: LeadSort['dir'] =
    dirParam === 'asc' || dirParam === 'desc'
      ? dirParam
      : key === DEFAULT_SORT.key
        ? DEFAULT_SORT.dir
        : 'desc';
  const pageNum = Number(sp.get('page'));
  const page = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;
  const sizeNum = Number(sp.get('pageSize'));
  const pageSize = PAGE_SIZES.find((s) => s === sizeNum) ?? DEFAULT_PAGE_SIZE;

  return { filters, sort: { key, dir }, page, pageSize };
}

/** The inverse of parseLeadSearchParams. Defaults are omitted to keep URLs short. */
export function toLeadSearchParams(v: {
  filters: LeadFilters;
  sort: LeadSort;
  page: number;
  pageSize: number;
}): URLSearchParams {
  const sp = new URLSearchParams();
  const f = v.filters;
  for (const key of ['country', 'grade', 'stage', 'service', 'city', 'campaignId'] as const) {
    for (const value of f[key] ?? []) sp.append(key, value);
  }
  if (f.q) sp.set('q', f.q);
  if (f.minConversion !== undefined) sp.set('minConversion', String(f.minConversion));
  if (v.sort.key !== DEFAULT_SORT.key || v.sort.dir !== DEFAULT_SORT.dir) {
    sp.set('sort', v.sort.key);
    sp.set('dir', v.sort.dir);
  }
  if (v.page > 1) sp.set('page', String(v.page));
  if (v.pageSize !== DEFAULT_PAGE_SIZE) sp.set('pageSize', String(v.pageSize));
  return sp;
}
