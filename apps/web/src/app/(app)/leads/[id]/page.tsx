import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TRPCError } from '@trpc/server';
import { getTranslations } from 'next-intl/server';
import { GoogleAttribution, StageBadge } from '@leadgen/ui';
import { auth } from '@/auth';
import {
  ActionsPanel,
  AuditSection,
  CompanyCard,
  LiveRefresh,
  NeedsSection,
  PeopleSection,
  ScoreSection,
  ThreadSection,
  TimelineSection,
} from '@/components/lead-detail';
import { ExportButton } from '@/components/export-button';
import { getServerCaller } from '@/lib/trpc/server';

export const dynamic = 'force-dynamic';

/** YYYY-MM-DD of `d` in `timeZone`, for the date input. */
function dayInput(d: Date | null, timeZone: string | null): string {
  if (!d) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A malformed id is just "not found"; other failures surface.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const [t, common, session, caller] = await Promise.all([
    getTranslations('LeadDetail'),
    getTranslations('Common'),
    auth(),
    getServerCaller(),
  ]);
  let detail;
  try {
    detail = await caller.leadDetail.get({ leadId: id });
  } catch (err) {
    if (err instanceof TRPCError && err.code === 'NOT_FOUND') notFound();
    throw err;
  }
  const role = session?.user?.role;
  const canEdit = role === 'admin' || role === 'reviewer' || role === 'sales';
  const { lead, company } = detail;

  return (
    <>
      <LiveRefresh leadId={id} />
      <div className="mb-2">
        <Link href="/leads" className="text-sm text-blue-700 underline">
          {t('back')}
        </Link>
      </div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{company.name}</h1>
          <StageBadge stage={lead.stage} label={common(`stage.${lead.stage}`)} />
          {company.nameSource === 'places' ? (
            <GoogleAttribution label={common('attribution')} />
          ) : null}
        </div>
        <ExportButton page="lead" leadId={id} />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="flex flex-col gap-6">
          <CompanyCard leadId={id} company={company} canEdit={canEdit} />
          <AuditSection
            audit={detail.audit}
            country={company.country}
            timezone={company.timezone}
          />
          <NeedsSection detail={detail} />
          <PeopleSection detail={detail} />
        </div>
        <div className="flex flex-col gap-6">
          <ScoreSection detail={detail} />
          <ActionsPanel
            leadId={id}
            canEdit={canEdit}
            groundingOn={process.env.GEMINI_GROUNDING === 'on'}
            nextActionDate={dayInput(lead.nextActionAt, company.timezone)}
          />
          <ThreadSection detail={detail} />
          <TimelineSection detail={detail} />
        </div>
      </div>
    </>
  );
}
