import { useTranslations } from 'next-intl';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';

export interface TrainingStatusView {
  closed: number;
  needed: number;
  activeModel: { version: number; metrics: unknown } | null;
}

const METRIC_KEYS = ['auc', 'rulesAuc', 'brier', 'rulesBrier', 'nTrain', 'nHoldout'] as const;

/** Numeric metrics the trainer saved, by known key only (unknown keys are not rendered). */
export function metricEntries(
  metrics: unknown,
): { key: (typeof METRIC_KEYS)[number]; value: number }[] {
  if (!metrics || typeof metrics !== 'object') return [];
  const m = metrics as Record<string, unknown>;
  return METRIC_KEYS.flatMap((key) =>
    typeof m[key] === 'number' ? [{ key, value: m[key] as number }] : [],
  );
}

export function ModelCard({ status }: { status: TrainingStatusView }) {
  const t = useTranslations('Learning.model');
  const entries = status.activeModel ? metricEntries(status.activeModel.metrics) : [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>
          {status.activeModel
            ? t('active', { version: status.activeModel.version })
            : t('notEnough', { closed: status.closed, needed: status.needed })}
        </CardDescription>
      </CardHeader>
      {status.activeModel ? (
        <CardContent className="space-y-2">
          {entries.length === 0 ? (
            <p className="text-sm text-slate-600">{t('noMetrics')}</p>
          ) : (
            <dl className="grid gap-1 text-sm sm:grid-cols-[12rem_1fr]">
              {entries.map((e) => (
                <div key={e.key} className="contents">
                  <dt className="text-slate-600">{t(`metricLabels.${e.key}`)}</dt>
                  <dd>{Number.isInteger(e.value) ? e.value : e.value.toFixed(3)}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-sm text-slate-600">{t('rules')}</p>
        </CardContent>
      ) : null}
    </Card>
  );
}
