'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
  DEFAULT_EXPORT_COLUMNS,
  EXPORT_COLUMN_KEYS,
  EXPORT_FORMATS,
  type CrmPreset,
  type ExportColumnKey,
  type ExportFormat,
  type ExportPage,
  type LeadFilters,
  type LeadSort,
} from '@leadgen/core/export';
import { Button, Input, Label } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

const PRESETS: CrmPreset[] = ['hubspot', 'zoho', 'pipedrive'];
const DEFAULT_SORT: LeadSort = { key: 'conversion', dir: 'desc' };

function fileNameOf(res: Response): string {
  const m = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '');
  return m?.[1] ?? 'export';
}

export function ExportDialog(p: {
  page: ExportPage;
  filters?: LeadFilters;
  sort?: LeadSort;
  leadId?: string;
  campaignId?: string;
  onClose: () => void;
}) {
  const t = useTranslations('Export');
  const trpc = useTRPC();
  const ref = useRef<HTMLDialogElement>(null);
  const options = useQuery({ ...trpc.exports.options.queryOptions(), retry: false });
  const recent = useQuery({ ...trpc.exports.recent.queryOptions(), retry: false });
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [columns, setColumns] = useState<ReadonlySet<ExportColumnKey>>(
    new Set(DEFAULT_EXPORT_COLUMNS),
  );
  const [preset, setPreset] = useState<CrmPreset>('hubspot');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'idle' | 'working' | 'failed' | 'sheets'>('idle');

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const formats = EXPORT_FORMATS.filter((f) => f !== 'gsheets' || options.data?.gsheets);
  const canZip = format !== 'gsheets';
  const passwordOk = password === '' || password.length >= 8;
  const submittable = columns.size > 0 && passwordOk && state !== 'working';

  const toggle = (k: ExportColumnKey) =>
    setColumns((cur) => {
      const n = new Set(cur);
      if (!n.delete(k)) n.add(k);
      return n;
    });

  async function submit() {
    setState('working');
    try {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          page: p.page,
          format,
          filters: p.filters ?? {},
          sort: p.sort ?? DEFAULT_SORT,
          columns: EXPORT_COLUMN_KEYS.filter((k) => columns.has(k)),
          leadId: p.leadId,
          campaignId: p.campaignId,
          crmPreset: format === 'crm_preset' ? preset : undefined,
          password: canZip && password ? password : undefined,
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      if (format === 'gsheets') {
        setState('sheets');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileNameOf(res);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      void recent.refetch();
      p.onClose();
    } catch {
      setState('failed');
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="export-title"
      onCancel={(e) => {
        e.preventDefault();
        p.onClose();
      }}
      className="m-auto w-full max-w-lg rounded-lg border border-slate-200 p-6 shadow-lg backdrop:bg-slate-900/40"
    >
      <h2 id="export-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="mt-2 text-sm text-slate-600">{t('notice')}</p>

      <div className="mt-4">
        <Label htmlFor="export-format">{t('format.label')}</Label>
        <select
          id="export-format"
          value={format}
          onChange={(e) => setFormat(e.target.value as ExportFormat)}
          className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm"
        >
          {formats.map((f) => (
            <option key={f} value={f}>
              {t(`format.${f}`)}
            </option>
          ))}
        </select>
      </div>

      {format === 'crm_preset' ? (
        <div className="mt-3">
          <Label htmlFor="export-crm">{t('crmPreset.label')}</Label>
          <select
            id="export-crm"
            value={preset}
            onChange={(e) => setPreset(e.target.value as CrmPreset)}
            className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm"
          >
            {PRESETS.map((c) => (
              <option key={c} value={c}>
                {t(`crmPreset.${c}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <fieldset className="mt-4">
        <legend className="text-sm font-medium">{t('columns')}</legend>
        <div className="mt-1 grid grid-cols-2 gap-1">
          {EXPORT_COLUMN_KEYS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={columns.has(k)} onChange={() => toggle(k)} />
              {t(`column.${k}`)}
            </label>
          ))}
        </div>
        {columns.size === 0 ? (
          <p role="alert" className="mt-1 text-sm text-red-700">
            {t('noColumns')}
          </p>
        ) : null}
      </fieldset>

      {canZip ? (
        <div className="mt-4">
          <Label htmlFor="export-password">{t('password')}</Label>
          <Input
            id="export-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
      ) : null}

      {state === 'failed' ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {t('failed')}
        </p>
      ) : null}
      {state === 'sheets' ? (
        <p role="status" className="mt-3 text-sm text-green-700">
          {t('sheetsDone')}
        </p>
      ) : null}

      {recent.data?.length ? (
        <section className="mt-4">
          <h3 className="text-sm font-medium">{t('recent.title')}</h3>
          <ul className="mt-1 max-h-24 overflow-auto text-xs text-slate-600">
            {recent.data
              .filter((r) => r.downloadable && !r.deletedAt)
              .map((r) => (
                <li key={r.id}>
                  <a className="underline" href={`/api/export/${r.id}`}>
                    {r.fileName}
                  </a>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={p.onClose}>
          {t('cancel')}
        </Button>
        <Button onClick={() => void submit()} disabled={!submittable}>
          {state === 'working' ? t('working') : t('submit')}
        </Button>
      </div>
    </dialog>
  );
}
