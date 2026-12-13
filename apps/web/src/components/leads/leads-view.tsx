'use client';

import { useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { LeadFilters, LeadSort, LeadSortKey } from '@leadgen/core/export';
import type { LeadRow } from '@leadgen/db/repo/leads-query';
import { Button, GoogleAttribution } from '@leadgen/ui';
import { ExportButton } from '@/components/export-button';
import { useLiveInvalidate } from '@/lib/live-updates';
import { PAGE_SIZES, toLeadSearchParams, type LeadListState } from '@/lib/lead-filters';
import { BulkBar } from './bulk-bar';
import { LeadsFilters, type FilterOptions } from './leads-filters';
import { LeadsTable } from './leads-table';

/** The URL is the state: every control builds a new query string and navigates. */
export function LeadsView({
  state,
  rows,
  total,
  options,
  canAct,
}: {
  state: LeadListState;
  rows: LeadRow[];
  total: number;
  options: FilterOptions;
  canAct: boolean;
}) {
  const t = useTranslations('Leads');
  const common = useTranslations('Common');
  const router = useRouter();
  const pathname = usePathname();
  const [, startTransition] = useTransition();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  useLiveInvalidate(() => true);

  const go = (next: Partial<LeadListState>) => {
    const qs = toLeadSearchParams({ ...state, ...next }).toString();
    setSelected(new Set());
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
  };

  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  const toggleRow = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const toggleAll = () =>
    setSelected((cur) =>
      rows.every((r) => cur.has(r.id)) ? new Set() : new Set(rows.map((r) => r.id)),
    );
  const onSort = (key: LeadSortKey) => {
    const sort: LeadSort =
      state.sort.key === key
        ? { key, dir: state.sort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'name' ? 'asc' : 'desc' };
    go({ sort, page: 1 });
  };
  const showAttribution = rows.some((r) => r.nameSource === 'places');
  const filtersChanged = (filters: LeadFilters) => go({ filters, page: 1 });

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-600">{t('total', { count: total })}</span>
          <ExportButton page="leads" filters={state.filters} sort={state.sort} />
        </div>
      </div>
      <LeadsFilters filters={state.filters} options={options} onChange={filtersChanged} />
      {canAct ? (
        <BulkBar
          ids={[...selected]}
          onClear={() => setSelected(new Set())}
          onDone={() => {
            setSelected(new Set());
            router.refresh();
          }}
        />
      ) : null}
      {rows.length === 0 ? (
        <div className="rounded-md border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="font-medium">{t('emptyTitle')}</p>
          <p className="mt-1 text-sm text-slate-600">{t('emptyBody')}</p>
        </div>
      ) : (
        <LeadsTable
          rows={rows}
          sort={state.sort}
          selected={selected}
          onToggleRow={toggleRow}
          onToggleAll={toggleAll}
          onSort={onSort}
          canSelect={canAct}
        />
      )}
      {showAttribution ? (
        <div className="mt-2">
          <GoogleAttribution label={common('attribution')} />
        </div>
      ) : null}
      <nav
        aria-label={t('pagination.label')}
        className="mt-4 flex flex-wrap items-center justify-between gap-3"
      >
        <label className="flex items-center gap-2 text-sm text-slate-700">
          {t('pagination.pageSize')}
          <select
            className="h-9 rounded-md border border-slate-300 bg-white px-2"
            value={state.pageSize}
            onChange={(e) =>
              go({ pageSize: Number(e.target.value) as LeadListState['pageSize'], page: 1 })
            }
          >
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-600">
            {t('pagination.pageOf', { page: state.page, pages })}
          </span>
          <Button
            variant="outline"
            disabled={state.page <= 1}
            onClick={() => go({ page: state.page - 1 })}
          >
            {t('pagination.previous')}
          </Button>
          <Button
            variant="outline"
            disabled={state.page >= pages}
            onClick={() => go({ page: state.page + 1 })}
          >
            {t('pagination.next')}
          </Button>
        </div>
      </nav>
    </>
  );
}
