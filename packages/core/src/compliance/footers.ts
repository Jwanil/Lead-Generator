// Per-country footers (hard rules 5 and 10). The footer is appended here, never written by
// the LLM, and the approved body excludes it.
import type { CompanyDetails, ComposedEmail, CountryPolicyView } from './types';

export const UNSUBSCRIBE_LINE = "Reply 'unsubscribe' and we will not contact you again.";

const present = (s: string | null | undefined): s is string => !!s && s.trim() !== '';

/** null when a required detail is missing. Any key other than footer_in_en renders the US footer. */
export function renderFooter(
  templateKey: string,
  v: {
    companyDetails: CompanyDetails;
    privacyNoticeUrl: string | null;
    contactEmail: string;
    sourceUrl: string | null;
  },
): string | null {
  const { legalName, postalAddress, grievanceEmail } = v.companyDetails;
  const privacy = present(v.privacyNoticeUrl)
    ? v.privacyNoticeUrl
    : v.companyDetails.privacyNoticeUrl;
  if (!present(legalName) || !present(postalAddress) || !present(privacy)) return null;
  if (templateKey === 'footer_in_en') {
    if (!present(grievanceEmail) || !present(v.sourceUrl) || !present(v.contactEmail)) return null;
    return [
      '--',
      `${legalName}, ${postalAddress}`,
      `We found ${v.contactEmail} published on ${v.sourceUrl} and wrote because our services may help your business. We hold only your business name, this public email address and what we saw on your website. Privacy notice: ${privacy}`,
      `To ask what data we hold or to have it deleted, reply to this email. Grievance contact: ${grievanceEmail}`,
      UNSUBSCRIBE_LINE,
    ].join('\n');
  }
  return [
    '--',
    `${legalName}, ${postalAddress}`,
    `Privacy notice: ${privacy}`,
    UNSUBSCRIBE_LINE,
  ].join('\n');
}

/** A bare address safe to put inside `<mailto:…>`: no spaces, angle brackets, or query. */
const MAILTO_ADDRESS = /^[^\s<>?@]+@[^\s<>?@]+$/;

/** The country default when a policy row has no footer key: IN always gets the DPDP footer. */
function footerKeyFor(policy: CountryPolicyView): string {
  if (policy.footerTemplateKey) return policy.footerTemplateKey;
  return policy.country === 'IN' ? 'footer_in_en' : 'footer_us_en';
}

/**
 * The email as it will be sent: the approved body (trailing whitespace trimmed), a blank
 * line, the country footer, and a mailto List-Unsubscribe header (no List-Unsubscribe-Post:
 * the tool is local and has no web endpoint). null when the footer or the unsubscribe
 * address cannot be made.
 */
export function composeOutbound(a: {
  subject: string;
  body: string;
  policy: CountryPolicyView;
  companyDetails: CompanyDetails;
  mailbox: { unsubscribeAddress: string };
  contactEmail: string;
  sourceUrl: string | null;
}): ComposedEmail | null {
  const unsub = a.mailbox.unsubscribeAddress.trim();
  if (!MAILTO_ADDRESS.test(unsub)) return null;
  const footer = renderFooter(footerKeyFor(a.policy), {
    companyDetails: a.companyDetails,
    privacyNoticeUrl: a.policy.privacyNoticeUrl,
    contactEmail: a.contactEmail,
    sourceUrl: a.sourceUrl,
  });
  if (footer === null) return null;
  return {
    subject: a.subject,
    text: a.body.trimEnd() + '\n\n' + footer,
    headers: { 'List-Unsubscribe': '<mailto:' + unsub + '?subject=unsubscribe>' },
  };
}
