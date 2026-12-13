'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { LeadRow } from '@leadgen/db/repo/leads-query';
import { formatDate } from '@leadgen/core/format';
import type { LeadSort, LeadSortKey } from '@leadgen/core/export';
import { GradeBadge, ScoreReasons, StageBadge } from '@leadgen/ui';

// Server mode: rows arrive already filtered, sorted and paged by the server (the URL is the
// state), so the table only needs the core model: no client-side row models are registered.
const features = tableFeatures({});
const helper = createColumnHelper<typeof features, LeadRow>();

const SORTABLE: Partial<Record<string, LeadSortKey>> = {
  grade: 'grade',
  conversion: 'conversion',
  company: 'name',
};

export function LeadsTable({
  rows,
  sort,
  selected,
  onToggleRow,
  onToggleAll,
  onSort,
  canSelect,
}: {
  rows: LeadRow[];
  sort: LeadSort;
  selected: ReadonlySet<string>;
  onToggleRow: (id: string) => void;
  onToggleAll: () => void;
  onSort: (key: LeadSortKey) => void;
  canSelect: boolean;
}) {
  const t = useTranslations('Leads');
  const common = useTranslations('Common');
  const none = t('none');

  const date = (d: Date | null, r: LeadRow) =>
    d ? formatDate(new Date(d), r.country, r.timezone ?? 'UTC') : none;

  const columns = helper.columns([
    ...(canSelect
      ? [
          helper.display({
            id: 'select',
            header: () => (
              <input
                type="checkbox"
                aria-label={t('columns.selectAll')}
                checked={rows.length > 0 && rows.every((r) => selected.has(r.id))}
                onChange={onToggleAll}
              />
            ),
            cell: ({ row }) => (
              <input
                type="checkbox"
                aria-label={t('columns.selectRow', { name: row.original.companyName })}
                checked={selected.has(row.original.id)}
                onChange={() => onToggleRow(row.original.id)}
              />
            ),
          }),
        ]
      : []),
    helper.display({
      id: 'grade',
      header: t('columns.grade'),
      cell: ({ row }) =>
        row.original.grade ? (
          <GradeBadge grade={row.original.grade} label={common(`grade.${row.original.grade}`)} />
        ) : (
          none
        ),
    }),
    helper.display({
      id: 'conversion',
      header: t('columns.conversion'),
      cell: ({ row }) => row.original.conversion ?? none,
    }),
    helper.display({
      id: 'company',
      header: t('columns.company'),
      cell: ({ row }) => (
        <Link
          href={`/leads/${row.original.id}`}
          className="font-medium text-blue-700 hover:underline"
        >
          {row.original.companyName}
        </Link>
      ),
    }),
    helper.display({
      id: 'city',
      header: t('columns.city'),
      cell: ({ row }) => row.original.city ?? none,
    }),
    helper.display({
      id: 'stage',
      header: t('columns.stage'),
      cell: ({ row }) => (
        <StageBadge stage={row.original.stage} label={common(`stage.${row.original.stage}`)} />
      ),
    }),
    helper.display({
      id: 'needs',
      header: t('columns.needs'),
      cell: ({ row }) =>
        row.original.services.length
          ? row.original.services.map((s) => t(`service.${s}`)).join(', ')
          : none,
    }),
    helper.display({
      id: 'reasons',
      header: t('columns.reasons'),
      cell: ({ row }) => <ScoreReasons reasons={row.original.reasons} max={3} />,
    }),
    helper.display({
      id: 'campaign',
      header: t('columns.campaign'),
      cell: ({ row }) => row.original.campaignName ?? none,
    }),
    helper.display({
      id: 'lastContact',
      header: t('columns.lastContact'),
      cell: ({ row }) => date(row.original.lastContactAt, row.original),
    }),
    helper.display({
      id: 'nextAction',
      header: t('columns.nextAction'),
      cell: ({ row }) => date(row.original.nextActionAt, row.original),
    }),
  ]);

  const table = useTable({ features, columns, data: rows, getRowId: (r) => r.id });

  return (
    <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-600">
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id}>
              {g.headers.map((h) => {
                const key = SORTABLE[h.column.id];
                const active = key !== undefined && sort.key === key;
                return (
                  <th
                    key={h.id}
                    scope="col"
                    className="px-3 py-2 font-medium"
                    aria-sort={
                      active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                    }
                  >
                    {h.isPlaceholder ? null : key ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase"
                        onClick={() => onSort(key)}
                        title={active ? t(sort.dir === 'asc' ? 'sortAsc' : 'sortDesc') : undefined}
                      >
                        <table.FlexRender header={h} />
                        <span aria-hidden>{active ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
                      </button>
                    ) : (
                      <table.FlexRender header={h} />
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="border-t border-slate-100 align-top">
              {row.getAllCells().map((cell) => (
                <td key={cell.id} className="px-3 py-2">
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
