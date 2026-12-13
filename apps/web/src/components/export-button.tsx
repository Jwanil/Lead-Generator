'use client';
/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 34 implements this */

import type { ExportPage, LeadFilters, LeadSort } from '@leadgen/core/export';

export interface ExportButtonProps {
  page: ExportPage;
  filters?: LeadFilters;
  sort?: LeadSort;
  leadId?: string;
  campaignId?: string;
}

// Task 2 stub: renders nothing until Task 34 replaces this file. Pages may mount it already.
export function ExportButton(_props: ExportButtonProps) {
  return null;
}
