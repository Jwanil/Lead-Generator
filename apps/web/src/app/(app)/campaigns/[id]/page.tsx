import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import { ExportButton } from '@/components/export-button';
import { getServerCaller } from '@/lib/trpc/server';

export const dynamic = 'force-dynamic';

export default async function CampaignDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations('Campaigns');
  const format = await getFormatter();
  const caller = await getServerCaller();
  const c = await caller.campaigns.get({ id }).catch(() => null);
  if (!c) notFound();
  const row = (await caller.campaigns.list()).find((x) => x.id === id);
  const locations = Array.isArray(c.locations)
    ? (c.locations as { city: string; region?: string; radiusM?: number }[])
    : [];
  const none = t('detail.none');
  return (
    <>
      <Link href="/campaigns" className="text-sm underline">
        {t('detail.back')}
      </Link>
      <div className="my-4 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{c.name}</h1>
        <ExportButton page="campaign" campaignId={id} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            {t(`country.${c.country as 'IN' | 'US'}`)} · {t(`status.${c.status as 'draft'}`)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid max-w-2xl grid-cols-[10rem_1fr] gap-y-2 text-sm">
            <dt className="text-slate-600">{t('detail.industries')}</dt>
            <dd>{c.industries.join(', ') || none}</dd>
            <dt className="text-slate-600">{t('detail.locations')}</dt>
            <dd>
              {locations.map((l) => [l.city, l.region].filter(Boolean).join(', ')).join('; ') ||
                none}
            </dd>
            <dt className="text-slate-600">{t('detail.services')}</dt>
            <dd>
              {c.servicesFocus.map((s) => t(`services.${s as 'website'}`)).join(', ') || none}
            </dd>
            <dt className="text-slate-600">{t('detail.dailySendCap')}</dt>
            <dd>{c.dailySendCap === null ? none : format.number(c.dailySendCap)}</dd>
            {row ? (
              <>
                <dt className="text-slate-600">{t('detail.yield')}</dt>
                <dd>
                  {t('columns.leads')} {format.number(row.yield.leads)} · {t('columns.gradeA')}{' '}
                  {format.number(row.yield.gradeA)} · {t('columns.contacted')}{' '}
                  {format.number(row.yield.contacted)} · {t('columns.replied')}{' '}
                  {format.number(row.yield.replied)}
                </dd>
              </>
            ) : null}
          </dl>
          <p className="mt-4">
            <Link className="underline" href={`/leads?campaignId=${id}`}>
              {t('detail.viewLeads')}
            </Link>
          </p>
        </CardContent>
      </Card>
    </>
  );
}
