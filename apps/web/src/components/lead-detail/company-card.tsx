import { getTranslations } from 'next-intl/server';
import { formatPhone } from '@leadgen/core/format';
import { Card, CardContent, CardHeader, CardTitle } from '@leadgen/ui';
import type { LeadDetail } from '@leadgen/db/repo/lead-detail';
import { ConfirmDetailsDialog } from './confirm-details-dialog';
import { formatDateTime, safeHref } from './format';
import { LivePlacesPanel } from './live-places-panel';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2 py-1 text-sm">
      <dt className="text-slate-600">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export async function CompanyCard({
  leadId,
  company,
  canEdit,
}: {
  leadId: string;
  company: LeadDetail['company'];
  canEdit: boolean;
}) {
  const t = await getTranslations('LeadDetail');
  const site = safeHref(company.websiteUrl);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('company.title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl>
          <Row label={t('company.name')}>{company.name}</Row>
          <Row label={t('company.phone')}>
            {company.phoneVisible && company.phoneE164 ? (
              <span translate="no">{formatPhone(company.phoneE164)}</span>
            ) : (
              <span className="text-slate-500">{t('company.phoneHidden')}</span>
            )}
          </Row>
          <Row label={t('company.address')}>{company.addressText ?? t('none')}</Row>
          <Row label={t('company.website')}>
            {site ? (
              <a
                href={site}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 underline"
              >
                {company.websiteUrl}
              </a>
            ) : (
              (company.websiteUrl ?? t('company.noWebsite'))
            )}
          </Row>
          <Row label={t('company.location')}>
            {[company.city, company.country].filter(Boolean).join(', ')}
          </Row>
          <Row label={t('company.timezone')}>{company.timezone ?? t('none')}</Row>
          {company.socialLinks.length ? (
            <Row label={t('company.social')}>
              <ul>
                {company.socialLinks.map((u) => {
                  const href = safeHref(u);
                  return (
                    <li key={u}>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-700 underline"
                        >
                          {u}
                        </a>
                      ) : (
                        u
                      )}
                    </li>
                  );
                })}
              </ul>
            </Row>
          ) : null}
        </dl>
        <div className="flex items-center gap-3">
          <p className="text-sm text-slate-600">
            {company.confirmedAt
              ? t('company.confirmedAt', {
                  date: formatDateTime(company.confirmedAt, company.country, company.timezone),
                })
              : t('company.notConfirmed')}
          </p>
          {canEdit ? (
            <ConfirmDetailsDialog
              leadId={leadId}
              name={company.name}
              phoneE164={company.phoneE164}
              addressText={company.addressText}
              phoneVisible={company.phoneVisible}
            />
          ) : null}
        </div>
        {company.placeId ? <LivePlacesPanel leadId={leadId} country={company.country} /> : null}
      </CardContent>
    </Card>
  );
}
