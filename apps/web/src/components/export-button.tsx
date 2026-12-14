'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ExportPage, LeadFilters, LeadSort } from '@leadgen/core/export';
import { Button } from '@leadgen/ui';
import { ExportDialog } from './export/export-dialog';

export interface ExportButtonProps {
  page: ExportPage;
  filters?: LeadFilters;
  sort?: LeadSort;
  leadId?: string;
  campaignId?: string;
}

/** Opens the export dialog for the page it is mounted on. */
export function ExportButton(props: ExportButtonProps) {
  const t = useTranslations('Export');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t('button')}
      </Button>
      {open ? <ExportDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
