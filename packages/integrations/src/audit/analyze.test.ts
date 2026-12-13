import { describe, expect, it } from 'vitest';
import { analyzeSite, ROLE_LOCAL_PARTS } from './analyze';
import { crawlOf, fixtureHtml } from './fixtures';

const now = new Date('2026-06-01T00:00:00Z');
const IN = 'https://sharmadental.example';
const US = 'https://acmeplumbing.example';
const snippet = (body: string, head = '') =>
  `<html lang="en"><head>${head}</head><body>${body}</body></html>`;
const one = (body: string, head = '', url = US) =>
  analyzeSite(crawlOf(url, [['/', snippet(body, head)]]), null, null, now);

const inCrawl = () =>
  crawlOf(
    IN,
    [
      ['/', fixtureHtml('in-clinic-home')],
      ['/price-list', fixtureHtml('in-clinic-price-list')],
    ],
    { pdfLinks: [`${IN}/downloads/patient-registration-form.pdf`, `${IN}/downloads/map.pdf`] },
  );
const usCrawl = () =>
  crawlOf(US, [
    ['/', fixtureHtml('us-plumber-home')],
    ['/contact', fixtureHtml('us-plumber-contact')],
  ]);

describe('analyzeSite (IN fixture)', () => {
  const a = analyzeSite(
    inCrawl(),
    { html: '', mobileViewportOk: true, screenshotPath: null },
    null,
    now,
  );
  it('reads copyright year and old stack', () => {
    expect(a.summary.copyrightYear).toBe(2019);
    expect(a.summary.tech).toEqual(expect.arrayContaining(['WordPress', 'jQuery']));
    expect(a.summary.oldStack).toBe(true);
  });
  it('detects widgets and payments', () => {
    expect(a.summary.widgets.booking).toBe(true);
    expect(a.summary.widgets.whatsapp).toBe(true);
    expect(a.summary.payments).toMatchObject({ upi: true, razorpay: true, stripe: false });
  });
  it('counts forms, pdf forms and catalogue', () => {
    expect(a.summary.forms).toEqual({ html: 1, pdf: 1 });
    expect(a.summary.catalogue).toBe(true);
    expect(a.summary.contact.contactFormUrl).toBe(`${IN}/price-list`);
  });
  it('extracts contact data', () => {
    expect(a.emails).toEqual([
      { email: 'info@sharmadental.example', sourceUrl: `${IN}/`, role: true },
    ]);
    expect(a.summary.contact.emails).toEqual(['info@sharmadental.example']);
    expect(a.summary.contact.phoneOnly).toBe(false);
    expect(a.socialLinks).toHaveLength(2);
  });
  it('agency credit, language, mobile, status', () => {
    expect(a.summary.agencyCredit).toBe('Pixel Studio');
    expect(a.summary.siteLanguage).toBe('en');
    expect(a.summary.mobileOk).toBe(true);
    expect(a.summary.status).toBe('ok');
    expect(a.summary.https).toBe(true);
  });
  it('mobileOk is null without a render, lighthouse passes through', () => {
    const b = analyzeSite(
      inCrawl(),
      null,
      { performance: 40, seo: 80, accessibility: 70, bestPractices: 90 },
      now,
    );
    expect(b.summary.mobileOk).toBeNull();
    expect(b.summary.lighthouse?.performance).toBe(40);
  });
});

describe('analyzeSite (US fixture)', () => {
  const a = analyzeSite(usCrawl(), null, null, now);
  it('range copyright takes the later year', () => expect(a.summary.copyrightYear).toBe(2024));
  it('scheduling, quote form, chat, stripe', () => {
    expect(a.summary.widgets).toMatchObject({ scheduling: true, quoteForm: true, chat: true });
    expect(a.summary.payments.stripe).toBe(true);
    expect(a.summary.oldStack).toBe(false);
  });
  it('deobfuscates, lowercases, dedupes and filters emails', () => {
    expect(a.emails.map((e) => e.email)).toEqual(['office@acmeplumbing.example']);
    expect(a.emails[0]).toMatchObject({ sourceUrl: `${US}/`, role: true });
  });
  it('agency credit from text', () => expect(a.summary.agencyCredit).toBe('Lone Star Web'));
});

describe('tech and old stack', () => {
  it('jQuery plus a modern framework is not old', () => {
    const a = one(
      '',
      '<script src="/jquery.min.js"></script><script src="/vue.global.prod.js"></script>',
    );
    expect(a.summary.tech).toEqual(expect.arrayContaining(['jQuery', 'Vue.js']));
    expect(a.summary.oldStack).toBe(false);
  });
  it('WordPress 5+ is not old; WordPress via wp-content only is not old', () => {
    expect(one('', '<meta name="generator" content="WordPress 6.4">').summary.oldStack).toBe(false);
    expect(one('<img src="/wp-content/a.png">').summary.tech).toContain('WordPress');
    expect(one('<img src="/wp-content/a.png">').summary.oldStack).toBe(false);
  });
});

describe('widgets', () => {
  it.each([
    ['Calendly', '<a href="https://calendly.com/x/30min">b</a>'],
    ['Acuity', '<a href="https://x.as.acuityscheduling.com/schedule.php">b</a>'],
    ['Setmore', '<a href="https://x.setmore.com/">b</a>'],
    ['SimplyBook', '<a href="https://x.simplybook.me/v2/">b</a>'],
    ['Practo', '<a href="https://www.practo.com/c">b</a>'],
    ['Zocdoc', '<a href="https://www.zocdoc.com/practice/x">b</a>'],
    ['Fresha', '<a href="https://www.fresha.com/a/x">b</a>'],
  ])('booking: %s', (_n, body) => expect(one(body).summary.widgets.booking).toBe(true));

  it.each([
    ['Housecall Pro', '<script src="https://x.housecallpro.com/a.js"></script>'],
    ['Jobber', '<a href="https://clienthub.getjobber.com/x">b</a>'],
    ['ServiceTitan', '<script src="https://x.servicetitan.com/a.js"></script>'],
  ])('scheduling: %s', (_n, body) => expect(one(body).summary.widgets.scheduling).toBe(true));

  it('quote form by field name or placeholder', () => {
    expect(
      one('<form><input name="a"><input placeholder="Get an estimate"></form>').summary.widgets
        .quoteForm,
    ).toBe(true);
    expect(one('<form><input name="a"><input name="b"></form>').summary.widgets.quoteForm).toBe(
      false,
    );
  });

  it.each([
    ['Intercom', '<script src="https://widget.intercom.io/widget/x"></script>'],
    ['Tawk', '<script src="https://embed.tawk.to/x"></script>'],
    ['Crisp', '<script src="https://client.crisp.chat/l.js"></script>'],
    ['Drift', '<script src="https://js.driftt.com/include/x.js"></script>'],
    ['Tidio', '<script src="https://code.tidio.co/x.js"></script>'],
  ])('chat: %s', (_n, body) => expect(one(body).summary.widgets.chat).toBe(true));

  it.each([
    '<a href="https://wa.me/15125550100">w</a>',
    '<a href="https://api.whatsapp.com/send?phone=1">w</a>',
  ])('whatsapp: %s', (body) => expect(one(body).summary.widgets.whatsapp).toBe(true));

  it.each([
    ['Shopify', '<script src="https://cdn.shopify.com/s/x.js"></script>'],
    ['WooCommerce', '<body class="woocommerce">'],
    ['Instamojo', '<a href="https://www.instamojo.com/shop">s</a>'],
    ['Dukaan', '<a href="https://shop.mydukaan.io">s</a>'],
    ['cart button', '<button class="add-to-cart">Add</button>'],
  ])('ecommerce: %s', (_n, body) => expect(one(body).summary.widgets.ecommerce).toBe(true));

  it('payments', () => {
    expect(one('<p>UPI ID: a@upi</p>').summary.payments.upi).toBe(true);
    expect(one('<a href="upi://pay?pa=a@upi">p</a>').summary.payments.upi).toBe(true);
    expect(
      one('<script src="https://checkout.razorpay.com/v1/checkout.js"></script>').summary.payments
        .razorpay,
    ).toBe(true);
    expect(one('<script src="https://js.stripe.com/v3/"></script>').summary.payments.stripe).toBe(
      true,
    );
    expect(one('<a href="https://www.paypal.me/x">p</a>').summary.payments.paypal).toBe(true);
    expect(one('<p>plain</p>').summary.payments).toEqual({
      upi: false,
      razorpay: false,
      stripe: false,
      paypal: false,
      other: false,
    });
  });
});

describe('contact', () => {
  it('phoneOnly: no emails, no forms, tel link', () => {
    const a = one('<a href="tel:+15125550100">call</a>');
    expect(a.summary.contact).toMatchObject({ phoneOnly: true, whatsappOnly: false });
  });
  it('whatsappOnly: only WhatsApp links', () => {
    const a = one('<a href="https://wa.me/919800000001">w</a>');
    expect(a.summary.contact).toMatchObject({ phoneOnly: false, whatsappOnly: true });
  });
  it('non-role email is not role', () => {
    const a = one('<a href="mailto:Priya.Sharma@clinic.example">e</a>');
    expect(a.emails).toEqual([
      { email: 'priya.sharma@clinic.example', sourceUrl: `${US}/`, role: false },
    ]);
    expect(a.summary.contact.phoneOnly).toBe(false);
  });
  it('ROLE_LOCAL_PARTS has the spec list', () => {
    expect(ROLE_LOCAL_PARTS).toContain('reception');
    expect(ROLE_LOCAL_PARTS).toHaveLength(12);
  });
});

describe('language', () => {
  it('uses html lang primary subtag', () =>
    expect(one('<p>x</p>').summary.siteLanguage).toBe('en'));
  it('franc fallback maps Hindi', () => {
    const a = analyzeSite(crawlOf(IN, [['/', fixtureHtml('in-hindi-home')]]), null, null, now);
    expect(a.summary.siteLanguage).toBe('hi');
  });
  it('null when text too short', () => {
    const a = analyzeSite(crawlOf(IN, [['/', '<html><body>hi</body></html>']]), null, null, now);
    expect(a.summary.siteLanguage).toBeNull();
  });
});

describe('unreachable', () => {
  it('returns defaults', () => {
    const a = analyzeSite(
      {
        status: 'unreachable',
        startUrl: IN,
        pages: [],
        tls: { https: false, certValid: null },
        pdfLinks: [],
      },
      null,
      null,
      now,
    );
    expect(a.summary.status).toBe('unreachable');
    expect(a.emails).toEqual([]);
    expect(a.summary.copyrightYear).toBeNull();
  });
});
