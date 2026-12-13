import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle, GradeBadge, ScoreReasons } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';
import { formatDay } from './format';
import { ScoreChart } from './score-chart';

export async function ScoreSection({ detail }: { detail: LeadDetail }) {
  const t = await getTranslations('LeadDetail.score');
  const common = await getTranslations('Common');
  const { lead, scoreHistory, company } = detail;
  const points = scoreHistory.map((p) => ({
    label: formatDay(p.at, company.country, company.timezone),
    conversion: p.conversion,
    fit: p.fit,
  }));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {lead.grade ? (
          <div className="flex flex-wrap items-center gap-6 text-sm">
            <GradeBadge grade={lead.grade} label={common(`grade.${lead.grade}`)} />
            <span>
              {t('conversion')}: <strong>{lead.conversion ?? '-'}</strong>
            </span>
            <span>
              {t('fit')}: <strong>{lead.fit ?? '-'}</strong>
            </span>
            <span>
              {t('engagement')}: <strong>{lead.engagement ?? '-'}</strong>
            </span>
          </div>
        ) : (
          <p className="text-sm text-slate-600">{t('notScored')}</p>
        )}
        {lead.explanation?.dealBand ? (
          <p className="text-sm">{t('dealBand', { band: lead.explanation.dealBand })}</p>
        ) : null}
        {lead.explanation?.reasons.length ? (
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t('reasons')}</h3>
            <ScoreReasons reasons={lead.explanation.reasons} max={8} />
          </div>
        ) : null}
        <div>
          <h3 className="mb-1 text-sm font-semibold">{t('history')}</h3>
          {points.length ? (
            <ScoreChart
              points={points}
              ariaLabel={t('chartLabel')}
              conversionLabel={t('conversion')}
              fitLabel={t('fit')}
            />
          ) : (
            <p className="text-sm text-slate-600">{t('noHistory')}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
