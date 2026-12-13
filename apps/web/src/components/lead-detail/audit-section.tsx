import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';
import { formatDateTime, safeHref } from './format';

const WIDGETS = ['booking', 'scheduling', 'quoteForm', 'chat', 'ecommerce', 'whatsapp'] as const;

/** The key is `screenshots/<companyId>/<date>.png`; the route serves it without the prefix. */
function screenshotSrc(key: string): string | null {
  const m = /^screenshots\/([0-9a-f-]{36})\/(\d{8}\.png)$/.exec(key);
  return m ? `/api/screenshots/${m[1]}/${m[2]}` : null;
}

export async function AuditSection({
  audit,
  country,
  timezone,
}: {
  audit: LeadDetail['audit'];
  country: string;
  timezone: string | null;
}) {
  const t = await getTranslations('LeadDetail.audit');
  const yn = await getTranslations('LeadDetail');
  const flag = (v: boolean | null) => (v === null ? yn('none') : v ? yn('yes') : yn('no'));
  if (!audit) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-slate-600">{t('none')}</p>
        </CardContent>
      </Card>
    );
  }
  const s = audit.summary;
  const src = audit.screenshotKey ? screenshotSrc(audit.screenshotKey) : null;
  const contactForm = safeHref(s.contact.contactFormUrl);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-slate-600">
          {t('ranAt', { date: formatDateTime(audit.runAt, country, timezone) })}
        </p>
        <p
          className={
            s.status === 'ok'
              ? 'text-sm text-slate-700'
              : 'rounded bg-amber-50 px-2 py-1 text-sm text-amber-900'
          }
        >
          {t(`status.${s.status}`)}
        </p>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route
          <img
            src={src}
            alt={t('screenshot')}
            className="max-h-80 w-full rounded border border-slate-200 object-cover object-top"
          />
        ) : null}
        {s.status === 'ok' ? (
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t('findings')}</h3>
            <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <li>
                {t('https')}: {flag(s.https)}
              </li>
              <li>
                {t('certValid')}: {flag(s.certValid)}
              </li>
              <li>
                {t('mobileOk')}: {flag(s.mobileOk)}
              </li>
              <li>
                {t('performance')}: {s.lighthouse?.performance ?? yn('none')}
              </li>
              <li>
                {t('seo')}: {s.lighthouse?.seo ?? yn('none')}
              </li>
              <li>
                {t('copyrightYear')}: {s.copyrightYear ?? yn('none')}
              </li>
              <li>
                {t('oldStack')}: {flag(s.oldStack)}
              </li>
              {WIDGETS.map((w) => (
                <li key={w}>
                  {t(w)}: {flag(s.widgets[w])}
                </li>
              ))}
              {s.tech.length ? (
                <li className="sm:col-span-2">
                  {t('tech')}: {s.tech.join(', ')}
                </li>
              ) : null}
              {s.contact.emails.length ? (
                <li className="sm:col-span-2">
                  {t('emails')}: {s.contact.emails.join(', ')}
                </li>
              ) : null}
              {contactForm ? (
                <li className="sm:col-span-2">
                  {t('contactForm')}:{' '}
                  <a
                    href={contactForm}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-700 underline"
                  >
                    {s.contact.contactFormUrl}
                  </a>
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
