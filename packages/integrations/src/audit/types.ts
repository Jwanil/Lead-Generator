import type { AuditSummary } from '@leadgen/core/needs';
import type { CallCtx } from '../places/types';

export interface RenderResult {
  html: string;
  mobileViewportOk: boolean;
  screenshotPath: string | null;
}
export interface PageRenderer {
  /** o.html: serve instead of network (fake mode) */
  render(url: string, o: { screenshotPath: string; html?: string }): Promise<RenderResult>;
  close(): Promise<void>;
}
export interface LighthouseScores {
  performance: number | null;
  seo: number | null;
  accessibility: number | null;
  bestPractices: number | null;
}
export interface PerformanceAuditor {
  readonly name: 'pagespeed' | 'lighthouse' | 'fake';
  audit(url: string, ctx?: CallCtx): Promise<LighthouseScores | null>;
}
export interface SiteAnalysis {
  summary: AuditSummary;
  emails: { email: string; sourceUrl: string; role: boolean }[];
  socialLinks: string[];
  locationsCount: number | null;
  raw: Record<string, unknown>;
}
