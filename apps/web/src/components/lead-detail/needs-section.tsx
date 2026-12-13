import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';

export async function NeedsSection({ detail }: { detail: LeadDetail }) {
  const t = await getTranslations('LeadDetail.needs');
  const s = await getTranslations('LeadDetail.service');
  const { needs, lead } = detail;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {needs.length ? (
          <ul className="flex flex-col gap-3">
            {needs.map((n, i) => (
              <li key={`${n.service}-${i}`} className="rounded border border-slate-200 p-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{s(n.service)}</span>
                  <span className="text-xs text-slate-600">
                    {t('confidence', { value: Math.round(n.confidence * 100) })} ·{' '}
                    {t(`source.${n.source}`)}
                  </span>
                </div>
                {/* Evidence quotes crawled pages: rendered as text only. */}
                <p className="mt-1 text-slate-700">{n.evidence}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-600">{t('none')}</p>
        )}
        {lead.analysis?.bestAngle ? (
          <p className="text-sm">
            <span className="font-medium">{t('bestAngle')}:</span> {lead.analysis.bestAngle}
          </p>
        ) : null}
        {lead.analysis?.digitalMaturity ? (
          <p className="text-sm text-slate-600">
            {t('maturity', { value: lead.analysis.digitalMaturity })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
