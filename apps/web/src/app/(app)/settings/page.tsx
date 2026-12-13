import { getFormatter, getTimeZone, getTranslations } from 'next-intl/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';
import { auth } from '@/auth';
import { BudgetsEditor } from '@/components/settings/budgets-editor';
import { KillSwitchCard } from '@/components/settings/kill-switch-card';
import { ScoringEditor } from '@/components/settings/scoring-editor';
import { getServerCaller } from '@/lib/trpc/server';

export const dynamic = 'force-dynamic';

const RUNBOOK: Record<string, string> = {
  places: 'docs/runbooks/google-cloud-setup.md',
  perf: 'docs/runbooks/google-cloud-setup.md',
  calendar: 'docs/runbooks/google-cloud-setup.md',
  sheets: 'docs/runbooks/google-cloud-setup.md',
  search: 'docs/runbooks/search-api-keys.md',
  grounding: 'docs/runbooks/search-api-keys.md',
  llm: 'docs/runbooks/llm-provider.md',
  mail: 'docs/runbooks/mailbox-setup.md',
};

const COMPANY_FIELDS = [
  'legalName',
  'postalAddress',
  'grievanceEmail',
  'privacyNoticeUrl',
] as const;

export default async function SettingsPage() {
  const [t, format, timeZone, session, caller] = await Promise.all([
    getTranslations('Settings'),
    getFormatter(),
    getTimeZone(),
    auth(),
    getServerCaller(),
  ]);
  const isAdmin = session?.user?.role === 'admin';
  const [company, mailboxes, killSwitch] = await Promise.all([
    caller.settings.companyDetails(),
    caller.settings.mailboxes(),
    caller.settings.killSwitch(),
  ]);
  const admin = isAdmin
    ? await Promise.all([
        caller.settings.apiKeyStatus(),
        caller.settings.budgets(),
        caller.settings.usage(),
        caller.settings.scoringConfigs(),
        caller.settings.users(),
      ])
    : null;
  const activeConfig = admin
    ? await caller.settings.scoringConfig({ version: admin[3].active })
    : null;
  const dt = (d: Date) => format.dateTime(d, { dateStyle: 'medium', timeStyle: 'short', timeZone });

  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('title')}</h1>
      <div className="grid gap-6">
        {company.missing.length > 0 ? (
          <p
            role="alert"
            className="rounded bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900"
          >
            {t('company.warning', { keys: company.missing.join(', ') })}
          </p>
        ) : null}

        <KillSwitchCard status={killSwitch} isAdmin={isAdmin} />

        {admin ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>{t('apiKeys.title')}</CardTitle>
                <CardDescription>{t('apiKeys.description')}</CardDescription>
              </CardHeader>
              <CardContent>
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="py-2 pr-3">{t('apiKeys.area')}</th>
                      <th className="py-2 pr-3">{t('apiKeys.provider')}</th>
                      <th className="py-2 pr-3">{t('apiKeys.status')}</th>
                      <th className="py-2">{t('apiKeys.runbook')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {admin[0].map((s) => (
                      <tr key={s.area} className="border-b border-slate-100">
                        <th scope="row" className="py-2 pr-3 font-normal">
                          {t(`apiKeys.areas.${s.area}`)}
                        </th>
                        <td className="py-2 pr-3">{s.selected}</td>
                        <td className="py-2 pr-3">
                          {s.missing.length > 0 ? (
                            <span className="text-red-700">
                              {t('apiKeys.missing', { keys: s.missing.join(', ') })}
                            </span>
                          ) : s.required.length > 0 ? (
                            <span className="text-emerald-800">✓ {t('apiKeys.ok')}</span>
                          ) : (
                            <span className="text-slate-600">{t('apiKeys.notNeeded')}</span>
                          )}
                        </td>
                        <td className="py-2 font-mono text-xs">{RUNBOOK[s.area]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            <BudgetsEditor budgets={admin[1]} usage={admin[2]} />

            <ScoringEditor
              versions={admin[3].versions.map((v) => ({
                version: v.version,
                note: v.note,
                createdAt: v.createdAt.toISOString(),
                isActive: v.isActive,
              }))}
              activeVersion={admin[3].active}
              initialConfig={activeConfig?.config}
            />

            <Card>
              <CardHeader>
                <CardTitle>{t('users.title')}</CardTitle>
                <CardDescription>{t('users.description')}</CardDescription>
              </CardHeader>
              <CardContent>
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="py-2 pr-3">{t('users.email')}</th>
                      <th className="py-2">{t('users.role')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {admin[4].map((u) => (
                      <tr key={u.id} className="border-b border-slate-100">
                        <td className="py-2 pr-3">{u.email}</td>
                        <td className="py-2">{u.role}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{t('company.title')}</CardTitle>
            <CardDescription>{t('company.description')}</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 text-sm sm:grid-cols-[12rem_1fr]">
              {COMPANY_FIELDS.map((f) => (
                <div key={f} className="contents">
                  <dt className="text-slate-600">{t(`company.${f}`)}</dt>
                  <dd>
                    {company.details[f] ?? (
                      <span className="text-amber-900">{t('company.notSet')}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('mailboxes.title')}</CardTitle>
            <CardDescription>{t('mailboxes.description')}</CardDescription>
          </CardHeader>
          <CardContent>
            {mailboxes.length === 0 ? (
              <p className="text-sm text-slate-600">{t('mailboxes.empty')}</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="py-2 pr-3">{t('mailboxes.id')}</th>
                    <th className="py-2 pr-3">{t('mailboxes.country')}</th>
                    <th className="py-2 pr-3">{t('mailboxes.provider')}</th>
                    <th className="py-2 pr-3">{t('mailboxes.from')}</th>
                    <th className="py-2 pr-3">{t('mailboxes.state')}</th>
                    <th className="py-2 pr-3">{t('mailboxes.lastPolled')}</th>
                    <th className="py-2">{t('mailboxes.sentToday')}</th>
                  </tr>
                </thead>
                <tbody>
                  {mailboxes.map((m) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3">{m.id}</td>
                      <td className="py-2 pr-3">{m.country}</td>
                      <td className="py-2 pr-3">{m.provider}</td>
                      <td className="py-2 pr-3">{m.fromAddress}</td>
                      <td className="py-2 pr-3">
                        {m.paused
                          ? m.pausedReason
                            ? t('mailboxes.paused', { reason: m.pausedReason })
                            : t('mailboxes.pausedNoReason')
                          : t('mailboxes.running')}
                      </td>
                      <td className="py-2 pr-3">
                        {m.lastPolledAt ? dt(m.lastPolledAt) : t('mailboxes.never')}
                      </td>
                      <td className="py-2">
                        {format.number(m.sentToday)} / {format.number(m.dailyNewContactCap)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
