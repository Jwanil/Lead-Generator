'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { GoogleAttribution } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { safeHref } from './format';

/** Rating, hours and reviews fetched live from Google Maps. Never stored. */
export function LivePlacesPanel({ leadId, country }: { leadId: string; country: string }) {
  const t = useTranslations('LeadDetail.live');
  const common = useTranslations('Common');
  const trpc = useTRPC();
  const q = useQuery({
    ...trpc.leadDetail.livePlaces.queryOptions({ leadId }),
    staleTime: 5 * 60_000,
  });
  const nf = new Intl.NumberFormat(country === 'IN' ? 'en-IN' : 'en-US');

  return (
    <section aria-labelledby="live-places-title" className="rounded-md border border-slate-200 p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 id="live-places-title" className="text-sm font-semibold">
          {t('title')}
        </h3>
        <GoogleAttribution label={common('attribution')} />
      </div>
      {q.isPending ? <p className="text-sm text-slate-600">{t('loading')}</p> : null}
      {q.isError ? (
        <p role="alert" className="text-sm text-red-700">
          {t('error')}
        </p>
      ) : null}
      {q.data && 'unavailable' in q.data ? (
        <p className="text-sm text-slate-700">{t(`unavailable.${q.data.unavailable}`)}</p>
      ) : null}
      {q.data && 'displayName' in q.data ? (
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-medium">{q.data.displayName}</p>
          {q.data.rating !== null ? (
            <p>
              {t('rating')}:{' '}
              {t('ratingValue', {
                rating: q.data.rating,
                count: nf.format(q.data.userRatingCount ?? 0),
              })}
            </p>
          ) : null}
          {q.data.openingHours?.length ? (
            <div>
              <p className="font-medium">{t('hours')}</p>
              <ul className="text-slate-700">
                {q.data.openingHours.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div>
            <p className="font-medium">{t('reviews')}</p>
            {q.data.reviews.length ? (
              <ul className="flex flex-col gap-1 text-slate-700">
                {q.data.reviews.map((r, i) => (
                  <li key={i}>
                    {r.rating !== null ? `${r.rating}/5: ` : ''}
                    {r.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-600">{t('noReviews')}</p>
            )}
          </div>
          {safeHref(q.data.googleMapsUri) ? (
            <a
              href={safeHref(q.data.googleMapsUri)!}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-700 underline"
            >
              {t('mapsLink')}
            </a>
          ) : null}
          <p className="text-xs text-slate-500">{t('note')}</p>
        </div>
      ) : null}
    </section>
  );
}
