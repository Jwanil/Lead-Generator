import { describe, expect, it } from 'vitest';
import { composeOutbound, renderFooter, UNSUBSCRIBE_LINE } from './index';
import { DETAILS, policyFor } from './test-fixtures';

const IN_FOOTER = [
  '--',
  'Example Outreach Services LLP, 1 Example Road, Navrangpura, Ahmedabad 380009, India',
  'We found info@sample-dental-1.example published on https://sample-dental-1.example/contact and wrote because our services may help your business. We hold only your business name, this public email address and what we saw on your website. Privacy notice: https://example.com/privacy',
  'To ask what data we hold or to have it deleted, reply to this email. Grievance contact: grievance@example.com',
  "Reply 'unsubscribe' and we will not contact you again.",
].join('\n');

const US_FOOTER = [
  '--',
  'Example Outreach Services LLP, 1 Example Road, Navrangpura, Ahmedabad 380009, India',
  'Privacy notice: https://example.com/privacy',
  "Reply 'unsubscribe' and we will not contact you again.",
].join('\n');

const IN_VARS = {
  companyDetails: DETAILS,
  privacyNoticeUrl: null,
  contactEmail: 'info@sample-dental-1.example',
  sourceUrl: 'https://sample-dental-1.example/contact',
};

describe('UNSUBSCRIBE_LINE', () => {
  it('is the exact plain line', () => {
    expect(UNSUBSCRIBE_LINE).toBe("Reply 'unsubscribe' and we will not contact you again.");
  });
});

describe('renderFooter', () => {
  it('renders the exact IN footer', () => {
    expect(renderFooter('footer_in_en', IN_VARS)).toBe(IN_FOOTER);
  });

  it('renders the exact US footer', () => {
    expect(
      renderFooter('footer_us_en', {
        companyDetails: DETAILS,
        privacyNoticeUrl: null,
        contactEmail: 'info@sample-plumbing-2.example',
        sourceUrl: null,
      }),
    ).toBe(US_FOOTER);
  });

  it('an unknown key falls back to the US footer', () => {
    expect(renderFooter('footer_xx', { ...IN_VARS, sourceUrl: null })).toBe(US_FOOTER);
  });

  it('a privacyNoticeUrl argument (from the policy) wins over the company one', () => {
    const f = renderFooter('footer_us_en', {
      ...IN_VARS,
      privacyNoticeUrl: 'https://example.com/us-privacy',
    });
    expect(f).toContain('Privacy notice: https://example.com/us-privacy');
    expect(f).not.toContain('https://example.com/privacy\n');
  });

  it.each(['legalName', 'postalAddress', 'privacyNoticeUrl'] as const)(
    'returns null when %s is missing (both templates)',
    (k) => {
      const cd = { ...DETAILS, [k]: null };
      expect(renderFooter('footer_us_en', { ...IN_VARS, companyDetails: cd })).toBeNull();
      expect(renderFooter('footer_in_en', { ...IN_VARS, companyDetails: cd })).toBeNull();
    },
  );

  it('IN returns null without a grievance email, source URL or contact email; US does not need them', () => {
    expect(
      renderFooter('footer_in_en', {
        ...IN_VARS,
        companyDetails: { ...DETAILS, grievanceEmail: null },
      }),
    ).toBeNull();
    expect(renderFooter('footer_in_en', { ...IN_VARS, sourceUrl: null })).toBeNull();
    expect(renderFooter('footer_in_en', { ...IN_VARS, contactEmail: '' })).toBeNull();
    expect(
      renderFooter('footer_us_en', {
        ...IN_VARS,
        companyDetails: { ...DETAILS, grievanceEmail: null },
        sourceUrl: null,
      }),
    ).toBe(US_FOOTER);
  });

  it('treats blank strings as missing', () => {
    expect(
      renderFooter('footer_us_en', { ...IN_VARS, companyDetails: { ...DETAILS, legalName: '  ' } }),
    ).toBeNull();
  });
});

describe('composeOutbound', () => {
  const body = 'Hello,\n\nA short note about your booking page.\n\nThanks\n\n\n';

  it('IN: appends the IN footer after the trimmed body and sets a mailto List-Unsubscribe', () => {
    const c = composeOutbound({
      subject: 'A quick idea for your website',
      body,
      policy: policyFor('IN'),
      companyDetails: DETAILS,
      mailbox: { unsubscribeAddress: 'unsubscribe-in@example.com' },
      contactEmail: IN_VARS.contactEmail,
      sourceUrl: IN_VARS.sourceUrl,
    });
    expect(c).toEqual({
      subject: 'A quick idea for your website',
      text: 'Hello,\n\nA short note about your booking page.\n\nThanks\n\n' + IN_FOOTER,
      headers: { 'List-Unsubscribe': '<mailto:unsubscribe-in@example.com?subject=unsubscribe>' },
    });
    expect(c!.headers).not.toHaveProperty('List-Unsubscribe-Post');
  });

  it('US: appends the US footer', () => {
    const c = composeOutbound({
      subject: 'A quick idea',
      body,
      policy: policyFor('US'),
      companyDetails: DETAILS,
      mailbox: { unsubscribeAddress: 'unsubscribe-us@example.com' },
      contactEmail: 'info@sample-plumbing-2.example',
      sourceUrl: null,
    });
    expect(c!.text.endsWith('\n\n' + US_FOOTER)).toBe(true);
    expect(c!.headers).toEqual({
      'List-Unsubscribe': '<mailto:unsubscribe-us@example.com?subject=unsubscribe>',
    });
    expect(Object.keys(c!.headers)).toEqual(['List-Unsubscribe']);
  });

  it('IN with no footer key still uses the IN footer (never a footer without the DPDP notice)', () => {
    const c = composeOutbound({
      subject: 's',
      body: 'b',
      policy: { ...policyFor('IN'), footerTemplateKey: null },
      companyDetails: DETAILS,
      mailbox: { unsubscribeAddress: 'unsubscribe-in@example.com' },
      contactEmail: IN_VARS.contactEmail,
      sourceUrl: IN_VARS.sourceUrl,
    });
    expect(c!.text).toBe('b\n\n' + IN_FOOTER);
  });

  it('returns null when a footer detail is missing', () => {
    expect(
      composeOutbound({
        subject: 's',
        body: 'b',
        policy: policyFor('IN'),
        companyDetails: DETAILS,
        mailbox: { unsubscribeAddress: 'unsubscribe-in@example.com' },
        contactEmail: IN_VARS.contactEmail,
        sourceUrl: null,
      }),
    ).toBeNull();
  });

  it('returns null without a usable unsubscribe address', () => {
    for (const unsubscribeAddress of ['', 'not-an-address', 'a@b.example>', 'a b@c.example']) {
      expect(
        composeOutbound({
          subject: 's',
          body: 'b',
          policy: policyFor('US'),
          companyDetails: DETAILS,
          mailbox: { unsubscribeAddress },
          contactEmail: 'x@y.example',
          sourceUrl: null,
        }),
      ).toBeNull();
    }
  });
});
