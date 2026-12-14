'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { CampaignForm } from './campaign-form';

const STATUS_TONE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  active: 'bg-emerald-50 text-emerald-800',
  paused: 'bg-amber-50 text-amber-900',
  archived: 'bg-slate-100 text-slate-500',
};

export function CampaignsView({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('Campaigns');
  const format = useFormatter();
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useQuery(trpc.campaigns.list.queryOptions());

  const refresh = () => qc.invalidateQueries({ queryKey: trpc.campaigns.list.queryKey() });
  const onError = () => {
    setNotice(null);
    setFailed(true);
  };
  const run = useMutation(
    trpc.campaigns.runDiscovery.mutationOptions({
      onSuccess: () => {
        setFailed(false);
        setNotice(t('discoveryQueued'));
        return refresh();
      },
      onError,
    }),
  );
  const pause = useMutation(trpc.campaigns.pause.mutationOptions({ onSuccess: refresh, onError }));
  const resume = useMutation(
    trpc.campaigns.resume.mutationOptions({ onSuccess: refresh, onError }),
  );
  const archive = useMutation(
    trpc.campaigns.archive.mutationOptions({ onSuccess: refresh, onError }),
  );

  const cols = [
    'name',
    'country',
    'status',
    'lastDiscovery',
    'leads',
    'gradeA',
    'gradeB',
    'qualified',
    'contacted',
    'replied',
    'meetings',
    'won',
  ] as const;

  return (
    <>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {canEdit && !creating ? (
          <Button onClick={() => setCreating(true)}>{t('new')}</Button>
        ) : null}
      </div>
      {notice ? (
        <p role="status" className="mb-4 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {notice}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="mb-4 rounded bg-red-50 px-3 py-2 text-sm text-red-800">
          {t('actionFailed')}
        </p>
      ) : null}
      {creating ? (
        <div className="mb-6">
          <CampaignForm onDone={() => setCreating(false)} />
        </div>
      ) : null}
      {list.isLoading ? <p>{t('loading')}</p> : null}
      {list.isError ? <p role="alert">{t('error')}</p> : null}
      {list.data && list.data.length === 0 ? (
        <p className="text-sm text-slate-600">{t('empty')}</p>
      ) : null}
      {list.data && list.data.length > 0 ? (
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                {cols.map((c) => (
                  <th key={c} scope="col" className="px-3 py-2 font-medium">
                    {t(`columns.${c}`)}
                  </th>
                ))}
                {canEdit ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('columns.actions')}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => {
                const d = c.lastDiscovery;
                return (
                  <tr key={c.id} className="border-t border-slate-200 align-top">
                    <td className="px-3 py-2 font-medium">
                      <Link className="underline" href={`/campaigns/${c.id}`}>
                        {c.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{t(`country.${c.country as 'IN' | 'US'}`)}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_TONE[c.status] ?? ''}`}
                      >
                        {t(`status.${c.status as 'draft' | 'active' | 'paused' | 'archived'}`)}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {c.lastDiscoveredAt && d ? (
                        <>
                          <p>
                            {format.dateTime(new Date(c.lastDiscoveredAt), {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </p>
                          <p className="text-xs text-slate-600">
                            {t('discoverySummary', {
                              found: format.number(d.placeIdsFound),
                              enqueued: format.number(d.enqueued),
                            })}
                          </p>
                          {d.stoppedBy === 'budget' ? (
                            <p className="text-xs text-amber-800">{t('stoppedBudget')}</p>
                          ) : d.stoppedBy === 'paused' ? (
                            <p className="text-xs text-amber-800">{t('stoppedPaused')}</p>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-slate-500">{t('never')}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">{format.number(c.yield.leads)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.gradeA)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.gradeB)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.qualified)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.contacted)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.replied)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.meetings)}</td>
                    <td className="px-3 py-2">{format.number(c.yield.won)}</td>
                    {canEdit ? (
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {c.status !== 'archived' && c.status !== 'paused' ? (
                            <Button
                              variant="outline"
                              aria-label={`${t('actions.runDiscovery')}: ${c.name}`}
                              onClick={() => run.mutate({ id: c.id })}
                            >
                              {t('actions.runDiscovery')}
                            </Button>
                          ) : null}
                          {c.status === 'paused' ? (
                            <Button variant="outline" onClick={() => resume.mutate({ id: c.id })}>
                              {t('actions.resume')}
                            </Button>
                          ) : null}
                          {c.status === 'active' || c.status === 'draft' ? (
                            <Button variant="outline" onClick={() => pause.mutate({ id: c.id })}>
                              {t('actions.pause')}
                            </Button>
                          ) : null}
                          {c.status !== 'archived' ? (
                            <Button variant="ghost" onClick={() => archive.mutate({ id: c.id })}>
                              {t('actions.archive')}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
