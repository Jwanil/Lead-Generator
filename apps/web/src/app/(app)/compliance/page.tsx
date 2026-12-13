import { getTranslations } from 'next-intl/server';
import { auth } from '@/auth';
import { CountryPolicies } from '@/components/compliance/country-policies';
import { DataRequests } from '@/components/compliance/data-requests';
import { Holidays } from '@/components/compliance/holidays';
import { KillSwitch } from '@/components/compliance/kill-switch';
import { MailboxLimits } from '@/components/compliance/mailbox-limits';
import { SuppressionList } from '@/components/compliance/suppression-list';
import { ExportButton } from '@/components/export-button';

export const dynamic = 'force-dynamic';

export default async function CompliancePage() {
  const [t, session] = await Promise.all([getTranslations('Compliance'), auth()]);
  const role = session?.user?.role;
  const isAdmin = role === 'admin';
  const canAdd = isAdmin || role === 'reviewer';
  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {isAdmin ? <ExportButton page="compliance" /> : null}
      </div>
      {isAdmin ? null : <p className="mb-4 text-sm text-slate-600">{t('readOnlyNote')}</p>}
      <div className="space-y-6">
        <KillSwitch isAdmin={isAdmin} />
        <SuppressionList canAdd={canAdd} />
        <DataRequests isAdmin={isAdmin} canCreate={canAdd} />
        <CountryPolicies isAdmin={isAdmin} />
        <MailboxLimits isAdmin={isAdmin} />
        <Holidays isAdmin={isAdmin} initialYear={new Date().getUTCFullYear()} />
      </div>
    </>
  );
}
