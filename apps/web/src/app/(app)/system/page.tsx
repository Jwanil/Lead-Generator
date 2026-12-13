import { getFormatter, getTimeZone, getTranslations } from 'next-intl/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';
import { getSystemHealth } from '@/server/system-health';
import { systemHealthDeps } from '@/server/runtime';

export const dynamic = 'force-dynamic';

function Status({ tone, children }: { tone: 'ok' | 'warn' | 'muted'; children: React.ReactNode }) {
  const color =
    tone === 'ok'
      ? 'bg-emerald-50 text-emerald-800'
      : tone === 'warn'
        ? 'bg-amber-50 text-amber-900'
        : 'bg-slate-100 text-slate-700';
  return (
    <p className={`inline-block rounded px-2 py-1 text-sm font-medium ${color}`}>{children}</p>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export default async function SystemPage() {
  const [t, format, timeZone, health] = await Promise.all([
    getTranslations('System'),
    getFormatter(),
    getTimeZone(),
    getSystemHealth(systemHealthDeps()),
  ]);
  // In the server's zone (next-intl timeZone), with its short label, e.g. "GMT+5:30".
  const dt = (iso: string) =>
    format.dateTime(new Date(iso), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  const { heartbeat, backup } = health;

  return (
    <>
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <div className="text-right text-sm text-slate-600">
          <p>{t('refreshed', { at: dt(health.generatedAt) })}</p>
          <p>{t('timeZone', { zone: timeZone })}</p>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t('queues.title')}</CardTitle>
            <CardDescription>{t('queues.description')}</CardDescription>
          </CardHeader>
          <CardContent>
            {health.queuesError ? <Status tone="warn">{t('queues.error')}</Status> : null}
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-600">
                  <th className="py-2 font-medium">{t('queues.name')}</th>
                  <th className="py-2 text-right font-medium">{t('queues.waiting')}</th>
                  <th className="py-2 text-right font-medium">{t('queues.active')}</th>
                  <th className="py-2 text-right font-medium">{t('queues.failed')}</th>
                  <th className="py-2 text-right font-medium">{t('queues.delayed')}</th>
                </tr>
              </thead>
              <tbody>
                {health.queues.map(({ name, counts }) => (
                  <tr key={name} className="border-b border-slate-100">
                    <th scope="row" className="py-2 text-left font-normal">
                      {name}
                    </th>
                    <td className="py-2 text-right tabular-nums">
                      {format.number(counts.waiting)}
                    </td>
                    <td className="py-2 text-right tabular-nums">{format.number(counts.active)}</td>
                    <td className="py-2 text-right tabular-nums">{format.number(counts.failed)}</td>
                    <td className="py-2 text-right tabular-nums">
                      {format.number(counts.delayed)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-sm">
              {/* A full page load on purpose: /admin/queues is Bull Board (a route handler), not a
                  Next page, so client-side <Link> navigation cannot render it. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="font-medium text-slate-900 underline" href="/admin/queues">
                {t('queues.board')}
              </a>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('apiUsage.title')}</CardTitle>
            <CardDescription>{t('apiUsage.description', { zone: timeZone })}</CardDescription>
          </CardHeader>
          <CardContent>
            {health.apiUsageError ? (
              <Status tone="warn">{t('apiUsage.error')}</Status>
            ) : health.apiUsage.length === 0 ? (
              <Status tone="muted">{t('apiUsage.empty')}</Status>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-600">
                    <th className="py-2 font-medium">{t('apiUsage.provider')}</th>
                    <th className="py-2 text-right font-medium">{t('apiUsage.units')}</th>
                    <th className="py-2 text-right font-medium">{t('apiUsage.cost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {health.apiUsage.map((row) => (
                    <tr key={row.provider} className="border-b border-slate-100">
                      <th scope="row" className="py-2 text-left font-normal">
                        {row.provider}
                      </th>
                      <td className="py-2 text-right tabular-nums">{format.number(row.units)}</td>
                      <td className="py-2 text-right tabular-nums">
                        {format.number(row.costUsd, { style: 'currency', currency: 'USD' })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('mailbox.title')}</CardTitle>
            <CardDescription>{t('mailbox.description')}</CardDescription>
          </CardHeader>
          <CardContent>
            {health.mailbox.error ? (
              <Status tone="warn">{t('mailbox.error')}</Status>
            ) : health.mailbox.mailboxes.length === 0 ? (
              <Status tone="muted">{t('mailbox.empty')}</Status>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-600">
                    <th className="py-2 font-medium">{t('mailbox.name')}</th>
                    <th className="py-2 font-medium">{t('mailbox.provider')}</th>
                    <th className="py-2 font-medium">{t('mailbox.state')}</th>
                    <th className="py-2 font-medium">{t('mailbox.lastPolled')}</th>
                  </tr>
                </thead>
                <tbody>
                  {health.mailbox.mailboxes.map((m) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <th scope="row" className="py-2 text-left font-normal">
                        {m.country}
                      </th>
                      <td className="py-2">{m.provider}</td>
                      <td className="py-2">
                        <Status tone={m.paused ? 'warn' : 'ok'}>
                          {m.paused
                            ? m.pausedReason
                              ? t('mailbox.paused', { reason: m.pausedReason })
                              : t('mailbox.pausedNoReason')
                            : t('mailbox.running')}
                        </Status>
                      </td>
                      <td className="py-2">
                        {m.lastPolledAt ? dt(m.lastPolledAt) : t('mailbox.never')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('backup.title')}</CardTitle>
            <CardDescription>{t('backup.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {backup.at === null ? (
              <Status tone="warn">{t('backup.none')}</Status>
            ) : (
              <>
                <Status tone={backup.stale ? 'warn' : 'ok'}>
                  {backup.stale ? t('backup.stale') : t('backup.ok')}
                </Status>
                <p className="text-sm text-slate-700">{dt(backup.at)}</p>
                <p className="text-sm text-slate-600">
                  {t('backup.file', {
                    file: backup.file ?? '',
                    size: formatBytes(backup.bytes ?? 0),
                  })}
                </p>
                {backup.dir ? (
                  <p className="text-sm break-all text-slate-600">
                    {t('backup.dir', { dir: backup.dir })}
                  </p>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('heartbeat.title')}</CardTitle>
            <CardDescription>{t('heartbeat.description')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {heartbeat.at === null ? (
              <Status tone="warn">{t('heartbeat.none')}</Status>
            ) : (
              <>
                <Status tone={heartbeat.stale ? 'warn' : 'ok'}>
                  {heartbeat.stale ? t('heartbeat.stale') : t('heartbeat.ok')}
                </Status>
                <p className="text-sm text-slate-600">
                  {t('heartbeat.last', { at: dt(heartbeat.at) })}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
