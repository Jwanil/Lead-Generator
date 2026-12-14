'use client';

import { useTranslations } from 'next-intl';
import { REJECTION_REASONS, type RejectionReason } from '@leadgen/core/domain';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import { BarChartWithTable } from '@/components/overview/bar-chart';

export interface RejectionPayload {
  total: number;
  byReason: Partial<Record<RejectionReason, number>>;
  byPromptVersion: Record<string, number>;
  examples: { reason: RejectionReason; note: string }[];
}

export function RejectionReasons({
  report,
}: {
  report: { periodStart: string; payload: RejectionPayload } | null;
}) {
  const t = useTranslations('Learning.rejections');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {report ? (
          <p className="text-sm text-slate-600">{t('period', { date: report.periodStart })}</p>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {!report ? (
          <p className="text-sm text-slate-600">{t('empty')}</p>
        ) : report.payload.total === 0 ? (
          <p className="text-sm text-slate-600">{t('none')}</p>
        ) : (
          <>
            <p className="text-sm">{t('total', { total: report.payload.total })}</p>
            <BarChartWithTable
              title={t('chartTitle')}
              tableCaption={t('tableCaption')}
              nameHeader={t('reason')}
              valueHeader={t('count')}
              data={REJECTION_REASONS.map((r) => ({
                name: t(`reasons.${r}`),
                value: report.payload.byReason[r] ?? 0,
              }))}
            />
            {Object.keys(report.payload.byPromptVersion).length > 0 ? (
              <p className="text-sm text-slate-700">
                {t('byVersion')}:{' '}
                {Object.entries(report.payload.byPromptVersion)
                  .map(([v, n]) => `${v} (${n})`)
                  .join(', ')}
              </p>
            ) : null}
            {report.payload.examples.length > 0 ? (
              <div>
                <h3 className="mb-1 text-sm font-medium">{t('examples')}</h3>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {report.payload.examples.map((e, i) => (
                    <li key={i}>
                      <span className="font-medium">{t(`reasons.${e.reason}`)}:</span> {e.note}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
