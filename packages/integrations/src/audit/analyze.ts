/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 13 implements this */
import { NotImplementedError } from '../not-implemented';
import type { CrawlResult } from '../crawler/types';
import type { LighthouseScores, RenderResult, SiteAnalysis } from './types';

/** Local parts that make an address a role address. */
export const ROLE_LOCAL_PARTS: readonly string[] = [
  'info',
  'contact',
  'hello',
  'sales',
  'enquiry',
  'enquiries',
  'office',
  'admin',
  'support',
  'appointments',
  'bookings',
  'reception',
];

export function analyzeSite(
  crawl: CrawlResult,
  rendered: RenderResult | null,
  perf: LighthouseScores | null,
  now: Date,
): SiteAnalysis {
  throw new NotImplementedError('analyzeSite');
}
