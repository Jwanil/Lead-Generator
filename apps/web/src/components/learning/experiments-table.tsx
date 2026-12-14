'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

export interface ExperimentView {
  key: string;
  status: 'running' | 'stopped';
  report: {
    status: 'collecting' | 'no_difference' | 'winner';
    winner: string | null;
    arms: {
      arm: string;
      sends: number;
      replies: number;
      positiveReplies: number;
      replyRate: number;
      ci: { low: number; high: number };
    }[];
  };
}

const pct = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(n);

export function ExperimentsTable({
  experiments,
  isAdmin,
}: {
  experiments: ExperimentView[];
  isAdmin: boolean;
}) {
  const t = useTranslations('Learning.experiments');
  const trpc = useTRPC();
  const router = useRouter();
  const [key, setKey] = useState('');
  const [arms, setArms] = useState('draft.v1, draft.v2');
  const refresh = { onSuccess: () => router.refresh() };
  const start = useMutation(
    trpc.learning.startExperiment.mutationOptions({
      onSuccess: () => {
        setKey('');
        router.refresh();
      },
    }),
  );
  const stop = useMutation(trpc.learning.stopExperiment.mutationOptions(refresh));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {experiments.length === 0 ? (
          <p className="text-sm text-slate-600">{t('empty')}</p>
        ) : (
          experiments.map((e) => (
            <div key={e.key} className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-medium">{e.key}</h3>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">
                  {e.status === 'running' ? t('running') : t('stopped')}
                </span>
                <span className="text-sm text-slate-700">
                  {t(`statuses.${e.report.status}`, { winner: e.report.winner ?? '' })}
                </span>
                {isAdmin && e.status === 'running' ? (
                  <Button
                    variant="outline"
                    disabled={stop.isPending}
                    onClick={() => stop.mutate({ key: e.key })}
                  >
                    {stop.isPending ? t('stopping') : t('stop')}
                  </Button>
                ) : null}
              </div>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th scope="col" className="py-2 pr-3">
                      {t('arm')}
                    </th>
                    <th scope="col" className="py-2 pr-3">
                      {t('sends')}
                    </th>
                    <th scope="col" className="py-2 pr-3">
                      {t('replyRate')}
                    </th>
                    <th scope="col" className="py-2">
                      {t('positive')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {e.report.arms.map((a) => (
                    <tr key={a.arm} className="border-b border-slate-100">
                      <th scope="row" className="py-2 pr-3 font-normal">
                        {a.arm}
                      </th>
                      <td className="py-2 pr-3">{a.sends}</td>
                      <td className="py-2 pr-3">
                        {a.sends === 0
                          ? '-'
                          : `${pct(a.replyRate)} (${pct(a.ci.low)} to ${pct(a.ci.high)})`}
                      </td>
                      <td className="py-2">{a.positiveReplies}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
        {stop.error ? (
          <p role="alert" className="text-sm text-red-700">
            {t('stopError', { message: stop.error.message })}
          </p>
        ) : null}

        {isAdmin ? (
          <form
            className="space-y-2 border-t border-slate-200 pt-4"
            onSubmit={(ev) => {
              ev.preventDefault();
              start.mutate({
                key: key.trim(),
                arms: arms
                  .split(',')
                  .map((a) => a.trim())
                  .filter(Boolean),
              });
            }}
          >
            <h3 className="font-medium">{t('start.title')}</h3>
            <label className="block text-sm">
              {t('start.key')}
              <input
                className="mt-1 block w-full max-w-sm rounded border border-slate-300 px-2 py-1"
                value={key}
                onChange={(ev) => setKey(ev.target.value)}
                aria-describedby="exp-key-hint"
                required
              />
            </label>
            <p id="exp-key-hint" className="text-xs text-slate-600">
              {t('start.keyHint')}
            </p>
            <label className="block text-sm">
              {t('start.arms')}
              <input
                className="mt-1 block w-full max-w-sm rounded border border-slate-300 px-2 py-1"
                value={arms}
                onChange={(ev) => setArms(ev.target.value)}
                aria-describedby="exp-arms-hint"
                required
              />
            </label>
            <p id="exp-arms-hint" className="text-xs text-slate-600">
              {t('start.armsHint')}
            </p>
            <Button type="submit" disabled={start.isPending}>
              {start.isPending ? t('start.starting') : t('start.submit')}
            </Button>
            {start.error ? (
              <p role="alert" className="text-sm text-red-700">
                {t('start.error', { message: start.error.message })}
              </p>
            ) : null}
          </form>
        ) : (
          <p className="text-sm text-slate-600">{t('adminOnly')}</p>
        )}
      </CardContent>
    </Card>
  );
}
