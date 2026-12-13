'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { formatMoney } from '@leadgen/core/format';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';
import { ExportButton } from '@/components/export-button';
import { useLiveInvalidate } from '@/lib/live-updates';
import { useTRPC } from '@/lib/trpc/client';
import { BarChartWithTable } from './bar-chart';
import { MarketSwitch } from './market-switch';

// Same colours as GradeBadge (packages/ui), as hex for the SVG chart.
const GRADE_HEX: Record<string, string> = {
  A: '#16a34a',
  B: '#84cc16',
  C: '#facc15',
  D: '#f97316',
  F: '#dc2626',
};

// Warning levels for the deliverability panel.
const BOUNCE_WARN = 0.02;
const COMPLAINT_WARN = 0.001;

const DAY = 86_400_000;

export function OverviewView() {
  const t = useTranslations('Overview');
  const common = useTranslations('Common');
  const trpc = useTRPC();
  const [market, setMarket] = useState('ALL');
  useLiveInvalidate();

  // Whole days, so the query key stays stable between renders.
  const { from, to } = useMemo(() => {
    const today = Math.floor(Date.now() / DAY) * DAY;
    return { from: new Date(today - 29 * DAY), to: new Date(today + DAY) };
  }, []);

  const q = useQuery(trpc.analytics.overview.queryOptions({ market, from, to }));
  const pct = (n: number | null) =>
    n === null
      ? t('kpi.none')
      : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(n);
  const usd = (n: number | null) => (n === null ? t('kpi.none') : formatMoney(n, 'USD'));

  const marketLabels = {
    ALL: t('market.ALL'),
    IN: t('market.IN'),
    US: t('market.US'),
  };

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-slate-600">{t('period')}</span>
          <MarketSwitch
            label={t('market.label')}
            value={market}
            markets={q.data?.markets ?? []}
            labels={marketLabels}
            onChange={setMarket}
          />
          <ExportButton page="overview" />
        </div>
      </div>

      {q.isError ? (
        <p role="alert">{t('error')}</p>
      ) : !q.data ? (
        <p role="status">{t('loading')}</p>
      ) : (
        <Body />
      )}
    </>
  );

  function Body() {
    const d = q.data!;
    const k = d.kpis;
    const totalLeads = d.funnel.reduce((n, s) => n + s.count, 0);
    if (totalLeads === 0 && d.markets.length === 0) {
      return (
        <Card>
          <CardHeader>
            <CardTitle>{t('emptyTitle')}</CardTitle>
            <CardDescription>{t('emptyBody')}</CardDescription>
          </CardHeader>
          <CardContent />
        </Card>
      );
    }
    const tiles: { key: string; label: string; value: string }[] = [
      { key: 'discovered', label: t('kpi.discovered'), value: String(k.discovered) },
      { key: 'qualified', label: t('kpi.qualified'), value: String(k.qualified) },
      { key: 'contacted', label: t('kpi.contacted'), value: String(k.contacted) },
      { key: 'replied', label: t('kpi.replied'), value: String(k.replied) },
      { key: 'positiveReplied', label: t('kpi.positiveReplied'), value: String(k.positiveReplied) },
      { key: 'replyRate', label: t('kpi.replyRate'), value: pct(k.replyRate) },
      {
        key: 'positiveReplyRate',
        label: t('kpi.positiveReplyRate'),
        value: pct(k.positiveReplyRate),
      },
      { key: 'meetings', label: t('kpi.meetings'), value: String(k.meetings) },
      { key: 'won', label: t('kpi.won'), value: String(k.won) },
      { key: 'apiSpend', label: t('kpi.apiSpend'), value: usd(k.apiSpendUsd) },
      { key: 'costPerLead', label: t('kpi.costPerLead'), value: usd(k.costPerLeadUsd) },
      { key: 'costPerMeeting', label: t('kpi.costPerMeeting'), value: usd(k.costPerMeetingUsd) },
      { key: 'repliesToday', label: t('kpi.repliesToday'), value: String(d.repliesToday) },
    ];
    return (
      <div className="space-y-6">
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="kpi-tiles">
          {tiles.map((x) => (
            <div
              key={x.key}
              className="rounded-lg border border-slate-200 bg-white p-4"
              data-testid={`kpi-${x.key}`}
            >
              <dt className="text-sm text-slate-600">{x.label}</dt>
              <dd className="mt-1 text-2xl font-semibold">{x.value}</dd>
            </div>
          ))}
        </dl>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('funnel.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              <BarChartWithTable
                title={t('funnel.title')}
                nameHeader={t('funnel.stage')}
                valueHeader={t('funnel.leads')}
                tableCaption={t('chart.tableCaption')}
                data={d.funnel.map((s) => ({ name: common(`stage.${s.stage}`), value: s.count }))}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('grades.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              <BarChartWithTable
                title={t('grades.title')}
                nameHeader={t('grades.grade')}
                valueHeader={t('grades.leads')}
                tableCaption={t('chart.tableCaption')}
                data={d.grades.map((g) => ({
                  name: g.grade,
                  value: g.count,
                  colour: GRADE_HEX[g.grade],
                }))}
              />
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{t('campaigns.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            {d.campaigns.length === 0 ? (
              <p className="text-sm text-slate-600">{t('campaigns.empty')}</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th scope="col">{t('campaigns.name')}</th>
                    <th scope="col">{t('campaigns.country')}</th>
                    <th scope="col">{t('campaigns.leads')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.campaigns.map((c) => (
                    <tr key={c.campaignId}>
                      <th scope="row" className="font-normal">
                        {c.name}
                      </th>
                      <td>{c.country}</td>
                      <td>{c.yield.leads}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('spend.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {d.spend.map((s) => {
                const limit = s.budget.monthlyUnits;
                const usdLimit = s.budget.monthlyUsd;
                const ratio = limit ? s.usedUnits / limit : usdLimit ? s.usedUsd / usdLimit : 0;
                const text = limit
                  ? t('spend.of', {
                      used: t('spend.units', { count: s.usedUnits }),
                      limit: t('spend.units', { count: limit }),
                    })
                  : usdLimit
                    ? t('spend.of', {
                        used: formatMoney(s.usedUsd, 'USD'),
                        limit: formatMoney(usdLimit, 'USD'),
                      })
                    : t('spend.unlimited', { used: t('spend.units', { count: s.usedUnits }) });
                return (
                  <div key={s.key}>
                    <div className="flex justify-between text-sm">
                      <span>{s.key}</span>
                      <span>{text}</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={s.key}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, Math.round(ratio * 100))}
                      className="mt-1 h-2 rounded bg-slate-100"
                    >
                      <div
                        className={`h-2 rounded ${ratio >= 0.9 ? 'bg-red-600' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-slate-700'}`}
                        style={{ width: `${Math.min(100, ratio * 100)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('deliverability.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th scope="col">{t('deliverability.mailbox')}</th>
                    <th scope="col">{t('deliverability.sends')}</th>
                    <th scope="col">{t('deliverability.bounceRate')}</th>
                    <th scope="col">{t('deliverability.complaintRate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.deliverability.map((m) => {
                    const bad = (m.bounceRate ?? 0) >= BOUNCE_WARN;
                    const badC = (m.complaintRate ?? 0) >= COMPLAINT_WARN;
                    return (
                      <tr key={m.mailboxId} data-testid={`mailbox-${m.mailboxId}`}>
                        <th scope="row" className="font-normal">
                          {m.mailboxId}
                        </th>
                        <td>{m.sends}</td>
                        <td className={bad ? 'font-semibold text-red-700' : undefined}>
                          {pct(m.bounceRate)}
                          {bad ? (
                            <span className="sr-only"> {t('deliverability.warning')}</span>
                          ) : null}
                        </td>
                        <td className={badC ? 'font-semibold text-red-700' : undefined}>
                          {pct(m.complaintRate)}
                          {badC ? (
                            <span className="sr-only"> {t('deliverability.warning')}</span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }
}
