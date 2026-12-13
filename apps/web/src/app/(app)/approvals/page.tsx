import { getTranslations } from 'next-intl/server';
import { WORD_LIMITS } from '@leadgen/core/drafting';
import { auth } from '@/auth';
import { ApprovalsQueue } from '@/components/approvals/approvals-queue';
import { StuckSends } from '@/components/approvals/stuck-sends';

export const dynamic = 'force-dynamic';

export default async function ApprovalsPage() {
  const [t, session] = await Promise.all([getTranslations('Approvals'), auth()]);
  const role = session?.user?.role ?? 'viewer';
  const canReview = role === 'admin' || role === 'reviewer';
  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold">{t('title')}</h1>
      <p className="mb-6 text-sm text-slate-600">{t('intro')}</p>
      {role === 'admin' ? <StuckSends /> : null}
      <ApprovalsQueue canReview={canReview} wordLimits={WORD_LIMITS} />
    </>
  );
}
