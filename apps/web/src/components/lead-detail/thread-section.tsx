import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';
import { formatDateTime } from './format';

export async function ThreadSection({ detail }: { detail: LeadDetail }) {
  const t = await getTranslations('LeadDetail.thread');
  const { thread, company } = detail;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {thread.length ? (
          <ol className="flex flex-col gap-4">
            {thread.map((m) => (
              <li
                key={m.id}
                className={
                  m.direction === 'in'
                    ? 'rounded border border-blue-200 bg-blue-50 p-3'
                    : 'rounded border border-slate-200 p-3'
                }
              >
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-medium">{m.direction === 'in' ? t('in') : t('out')}</span>
                  <span>{formatDateTime(m.at, company.country, company.timezone)}</span>
                  {m.nonEnglish ? (
                    <span className="rounded bg-slate-200 px-1.5">{t('nonEnglish')}</span>
                  ) : null}
                  {m.classification ? (
                    <>
                      <span className="rounded-full bg-slate-900 px-2 py-0.5 text-white">
                        {t(`intent.${m.classification.intent}`)}
                      </span>
                      <span className="rounded-full border border-slate-300 px-2 py-0.5">
                        {t(`sentiment.${m.classification.sentiment}`)}
                      </span>
                    </>
                  ) : null}
                </div>
                {/* Inbound mail is untrusted: React escapes it, whitespace is kept. */}
                <p className="text-sm font-medium">{m.subject ?? t('noSubject')}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
                  {m.text}
                </p>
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
