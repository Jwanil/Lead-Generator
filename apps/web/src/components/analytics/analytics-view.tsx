'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { formatMoney } from '@leadgen/core/format';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import { BarChartWithTable } from '@/components/overview/bar-chart';
import { MarketSwitch } from '@/components/overview/market-switch';
import { useLiveInvalidate } from '@/lib/live-updates';
import { useTRPC } from '@/lib/trpc/client';

export function AnalyticsView() {
  const t = useTranslations('Analytics');
  const trpc = useTRPC();
  const [market, setMarket] = useState('ALL');
  useLiveInvalidate();
  const q = useQuery(trpc.analytics.analytics.queryOptions({ market }));

  const pct = (n: number | null) =>
    n === null
      ? t('comparison.none')
      : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(n);
  const usd = (n: number | null) => (n === null ? t('comparison.none') : formatMoney(n, 'USD'));

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <MarketSwitch
            label={t('market.label')}
            value={market}
            markets={[]}
            labels={{ ALL: t('market.ALL'), IN: t('market.IN'), US: t('market.US') }}
            onChange={setMarket}
          />
          <Link href="/analytics/learning" className="text-sm font-medium text-blue-700 underline">
            {t('learningLink')}
          </Link>
        </div>
      </div>

      {q.isError ? (
        <p role="alert">{t('error')}</p>
      ) : !q.data ? (
        <p role="status">{t('loading')}</p>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('yield.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              {q.data.campaigns.length === 0 ? (
                <p className="text-sm text-slate-600">{t('yield.empty')}</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      {(
                        [
                          'campaign',
                          'country',
                          'leads',
                          'gradeA',
                          'gradeB',
                          'contacted',
                          'replied',
                          'meetings',
                          'won',
                          'spend',
                        ] as const
                      ).map((h) => (
                        <th key={h} scope="col">
                          {t(`yield.${h}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.campaigns.map((c) => (
                      <tr key={c.campaignId}>
                        <th scope="row" className="font-normal">
                          {c.name}
                        </th>
                        <td>{c.country}</td>
                        <td>{c.yield.leads}</td>
                        <td>{c.yield.gradeA}</td>
                        <td>{c.yield.gradeB}</td>
                        <td>{c.yield.contacted}</td>
                        <td>{c.yield.replied}</td>
                        <td>{c.yield.meetings}</td>
                        <td>{c.yield.won}</td>
                        <td>{usd(c.spendUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('needs.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              {q.data.needs.length === 0 ? (
                <p className="text-sm text-slate-600">{t('needs.empty')}</p>
              ) : (
                <BarChartWithTable
                  title={t('needs.title')}
                  nameHeader={t('needs.service')}
                  valueHeader={t('needs.leads')}
                  tableCaption={t('chart.tableCaption')}
                  data={q.data.needs.map((n) => ({
                    name: t(`service.${n.service}`),
                    value: n.count,
                  }))}
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('comparison.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th scope="col">{t('comparison.metric')}</th>
                    <th scope="col">{t('comparison.IN')}</th>
                    <th scope="col">{t('comparison.US')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['discovered', (k) => String(k.discovered)],
                      ['contacted', (k) => String(k.contacted)],
                      ['replyRate', (k) => pct(k.replyRate)],
                      ['positiveReplyRate', (k) => pct(k.positiveReplyRate)],
                      ['meetings', (k) => String(k.meetings)],
                      ['won', (k) => String(k.won)],
                      ['costPerLead', (k) => usd(k.costPerLeadUsd)],
                      ['costPerMeeting', (k) => usd(k.costPerMeetingUsd)],
                    ] as [string, (k: NonNullable<typeof q.data>['comparison']['IN']) => string][]
                  ).map(([key, f]) => (
                    <tr key={key}>
                      <th scope="row" className="font-normal">
                        {t(`comparison.${key}` as 'comparison.won')}
                      </th>
                      <td>{f(q.data!.comparison.IN)}</td>
                      <td>{f(q.data!.comparison.US)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
