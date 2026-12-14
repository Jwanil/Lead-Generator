import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';
import { formatDateTime } from './format';
import { blockReasons, lookupLabel } from './timeline-labels';

export async function TimelineSection({ detail }: { detail: LeadDetail }) {
  const t = await getTranslations('LeadDetail.timeline');
  const common = await getTranslations('Common');
  const { timeline, company } = detail;
  const label = (type: string) => lookupLabel(t, 'type', type);
  const stage = (s: unknown) =>
    typeof s === 'string' && common.has(`stage.${s}`) ? common(`stage.${s}`) : '';
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {timeline.length ? (
          <ol className="flex flex-col gap-2" data-testid="timeline">
            {timeline.map((a, i) => (
              <li key={i} className="border-l-2 border-slate-200 pl-3 text-sm">
                <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                  <span>{formatDateTime(a.at, company.country, company.timezone)}</span>
                  <span>{t(`actor.${a.actor as 'system' | 'user' | 'llm'}`)}</span>
                </div>
                <p className="font-medium">{label(a.type)}</p>
                {a.type === 'note' && typeof a.payload.text === 'string' ? (
                  <p className="whitespace-pre-wrap break-words text-slate-800">{a.payload.text}</p>
                ) : null}
                {a.type === 'send.blocked' && blockReasons(a.payload).length ? (
                  <p className="text-slate-700" data-testid="timeline-reasons">
                    {t('reasons', {
                      reasons: blockReasons(a.payload)
                        .map((r) => lookupLabel(t, 'reason', r))
                        .join(', '),
                    })}
                  </p>
                ) : null}
                {a.type === 'stage.changed' ? (
                  <p className="text-slate-700">
                    {t('stageChange', { from: stage(a.payload.from), to: stage(a.payload.to) })}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-slate-600">{t('empty')}</p>
        )}
      </CardContent>
    </Card>
  );
}
