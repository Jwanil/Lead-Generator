import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';
import { formatDateTime } from './format';

export async function PeopleSection({ detail }: { detail: LeadDetail }) {
  const t = await getTranslations('LeadDetail.people');
  const { contacts, drafts, consents, meetings, company } = detail;
  const dt = (d: Date) => formatDateTime(d, company.country, company.timezone);
  const h = 'mb-1 text-sm font-semibold';
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <div>
          <h3 className={h}>{t('contacts')}</h3>
          {contacts.length ? (
            <ul className="flex flex-col gap-1">
              {contacts.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <span className="break-all" translate="no">
                    {c.email}
                  </span>
                  <span className="text-xs text-slate-600">{t(`status.${c.status}`)}</span>
                  {c.roleAddress ? (
                    <span className="text-xs text-slate-600">{t('roleAddress')}</span>
                  ) : null}
                  {c.suppressed ? (
                    <span className="rounded bg-red-50 px-1.5 text-xs text-red-800">
                      {t('suppressed')}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-600">{t('noContacts')}</p>
          )}
        </div>
        <div>
          <h3 className={h}>{t('drafts')}</h3>
          {drafts.length ? (
            <ul>
              {drafts.map((d) => (
                <li key={d.id}>
                  {d.subject}{' '}
                  <span className="text-xs text-slate-600">
                    ({d.status}, {dt(d.updatedAt)})
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-600">{t('noDrafts')}</p>
          )}
        </div>
        <div>
          <h3 className={h}>{t('consents')}</h3>
          {consents.length ? (
            <ul>
              {consents.map((c, i) => (
                <li key={i}>
                  {c.channel} · {dt(c.grantedAt)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-600">{t('noConsents')}</p>
          )}
        </div>
        <div>
          <h3 className={h}>{t('meetings')}</h3>
          {meetings.length ? (
            <ul>
              {meetings.map((m, i) => (
                <li key={i}>{dt(m.startsAt)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-600">{t('noMeetings')}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
