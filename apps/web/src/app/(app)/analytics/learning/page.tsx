import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { auth } from '@/auth';
import { ExperimentsTable } from '@/components/learning/experiments-table';
import { ModelCard } from '@/components/learning/model-card';
import { RejectionReasons } from '@/components/learning/rejection-reasons';
import { getServerCaller } from '@/lib/trpc/server';

export const dynamic = 'force-dynamic';

export default async function LearningPage() {
  const [t, format, session, caller] = await Promise.all([
    getTranslations('Learning'),
    getFormatter(),
    auth(),
    getServerCaller(),
  ]);
  const isAdmin = session?.user?.role === 'admin';
  const [status, experiments, rejection] = await Promise.all([
    caller.learning.trainingStatus(),
    caller.learning.experiments(),
    caller.learning.weeklyReports({ kind: 'rejection_summary', limit: 1 }),
  ]);
  const latest = rejection[0] ?? null;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <Link href="/analytics" className="text-sm font-medium text-blue-700 underline">
          {t('back')}
        </Link>
      </div>
      <div className="grid gap-6">
        <ModelCard status={status} />
        <ExperimentsTable
          isAdmin={isAdmin}
          experiments={experiments.map((e) => ({
            key: e.key,
            status: e.status,
            report: e.report,
          }))}
        />
        <RejectionReasons
          report={
            latest
              ? {
                  periodStart: format.dateTime(new Date(`${latest.periodStart}T00:00:00Z`), {
                    dateStyle: 'medium',
                    timeZone: 'UTC',
                  }),
                  payload: latest.payload as RejectionPayload,
                }
              : null
          }
        />
      </div>
    </>
  );
}

type RejectionPayload = import('@/components/learning/rejection-reasons').RejectionPayload;
