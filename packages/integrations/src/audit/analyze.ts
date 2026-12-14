import * as cheerio from 'cheerio';
import { franc } from 'franc';
import type { AuditSummary } from '@leadgen/core/needs';
import type { CrawlResult } from '../crawler/types';
import fingerprintData from './fingerprints.json' with { type: 'json' };
import type { LighthouseScores, RenderResult, SiteAnalysis } from './types';

/** Local parts that make an address a role address. */
export const ROLE_LOCAL_PARTS: readonly string[] = [
  'info',
  'contact',
  'hello',
  'sales',
  'enquiry',
  'enquiries',
  'office',
  'admin',
  'support',
  'appointments',
  'bookings',
  'reception',
];

interface Fingerprint {
  cats: string[];
  html?: string[];
  scriptSrc?: string[];
  meta?: Record<string, string>;
  hidden?: boolean;
}
const FINGERPRINTS = fingerprintData as Record<string, Fingerprint>;
const COMPILED = Object.entries(FINGERPRINTS).map(([name, fp]) => ({
  name,
  fp,
  html: (fp.html ?? []).map((p) => new RegExp(p, 'i')),
  scriptSrc: (fp.scriptSrc ?? []).map((p) => new RegExp(p, 'i')),
  meta: Object.entries(fp.meta ?? {}).map(
    ([k, v]) => [k.toLowerCase(), new RegExp(v, 'i')] as const,
  ),
}));

const ISO3_TO_1: Record<string, string> = {
  eng: 'en',
  hin: 'hi',
  guj: 'gu',
  mar: 'mr',
  spa: 'es',
  tam: 'ta',
  tel: 'te',
  ben: 'bn',
  kan: 'kn',
  mal: 'ml',
  pan: 'pa',
  urd: 'ur',
  fra: 'fr',
  deu: 'de',
  por: 'pt',
  ita: 'it',
};

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp|avif|ico|bmp|css|js)$/i;
const SOCIAL_HOSTS =
  /(^|\.)(facebook\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com|pinterest\.com|tiktok\.com)$/i;
const CATALOGUE_RE = /menu|products|catalog|price list|price-list|pricelist|shop/i;
const QUOTE_RE = /quote|estimate/i;

interface PageDoc {
  url: string;
  html: string;
  $: cheerio.CheerioAPI;
  text: string;
}

function load(url: string, html: string): PageDoc {
  const $ = cheerio.load(html);
  const clone = cheerio.load(html);
  clone('script, style, noscript, template').remove();
  const text =
    clone('body').text().replace(/\s+/g, ' ').trim() ||
    clone.root().text().replace(/\s+/g, ' ').trim();
  return { url, html, $, text };
}

function isNoiseEmail(email: string): boolean {
  const domain = email.split('@')[1] ?? '';
  return (
    IMAGE_EXT.test(email) ||
    domain === 'example.com' ||
    domain.endsWith('.example.com') ||
    /sentry/i.test(domain)
  );
}

function deobfuscate(text: string): string {
  return text
    .replace(/\s*[[({]\s*at\s*[\])}]\s*/gi, '@')
    .replace(/\s*[[({]\s*dot\s*[\])}]\s*/gi, '.');
}

function extractEmails(doc: PageDoc): string[] {
  const out: string[] = [];
  doc.$('a[href^="mailto:" i]').each((_, el) => {
    const href = doc.$(el).attr('href') ?? '';
    const addr = decodeURIComponent(href.slice(7).split('?')[0] ?? '').split(',');
    out.push(...addr);
  });
  out.push(...(deobfuscate(doc.text).match(EMAIL_RE) ?? []));
  return out
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && !isNoiseEmail(e));
}

function matchCopyrightYear(text: string, maxYear: number): number | null {
  const re =
    /(?:©|&copy;|copyright)\s*(?:\(c\)\s*)?(?:©\s*)?(\d{4})(?:\s*[-–—]\s*(\d{4}|\d{2}))?/gi;
  let best: number | null = null;
  for (const m of text.matchAll(re)) {
    let y = Number(m[1]);
    if (m[2]) {
      const e = m[2].length === 2 ? Number(`${String(y).slice(0, 2)}${m[2]}`) : Number(m[2]);
      if (e >= y) y = e;
    }
    if (y >= 1990 && y <= maxYear && (best === null || y > best)) best = y;
  }
  return best;
}

function agencyCredit(doc: PageDoc): string | null {
  const re = /(?:designed|developed|website|web design|site|built)\s+by\s*$/i;
  let found: string | null = null;
  // "Website by <a>Pixel Studio</a>": the name is the following anchor or text sibling.
  doc
    .$('footer, [class*="footer" i], [id*="footer" i], body')
    .find('*')
    .addBack()
    .contents()
    .each((_, node) => {
      if (found || node.type !== 'text') return;
      const t = (node as unknown as { data: string }).data.replace(/\s+/g, ' ');
      const inline = t.match(
        /(?:designed|developed|website|web design|site|built)\s+by\s+([A-Za-z0-9][A-Za-z0-9&' -]*?)\s*(?:[|•·.,©—–]|all rights|privacy|terms|$)/i,
      );
      if (inline?.[1] && inline[1].trim().length >= 2 && !/^\s*$/.test(inline[1])) {
        found = inline[1].trim();
        return;
      }
      if (re.test(t.trim())) {
        const next = doc.$(node).next();
        const name = next.is('a') ? next.text().trim() : '';
        if (name) found = name.replace(/\s+/g, ' ');
      }
    });
  return found;
}

function detectLanguage(docs: PageDoc[]): string | null {
  const home = docs[0];
  if (!home) return null;
  const lang = home.$('html').attr('lang')?.trim().toLowerCase().split(/[-_]/)[0];
  if (lang && /^[a-z]{2,3}$/.test(lang)) return lang;
  if (home.text.length < 200) return null;
  const iso3 = franc(home.text, { minLength: 200 });
  return ISO3_TO_1[iso3] ?? null;
}

function countHtmlForms(doc: PageDoc): number {
  let n = 0;
  doc.$('form').each((_, f) => {
    const fields = doc
      .$(f)
      .find('input, textarea, select')
      .filter((__, i) => {
        const type = (doc.$(i).attr('type') ?? 'text').toLowerCase();
        return !['hidden', 'submit', 'button', 'image', 'reset'].includes(type);
      });
    if (fields.length >= 2) n++;
  });
  return n;
}

function hasQuoteForm(doc: PageDoc): boolean {
  let hit = false;
  doc.$('form').each((_, f) => {
    const form = doc.$(f);
    const bits: string[] = [form.attr('action') ?? ''];
    form.find('input, textarea, select, label, button').each((__, i) => {
      const e = doc.$(i);
      bits.push(
        e.attr('name') ?? '',
        e.attr('id') ?? '',
        e.attr('placeholder') ?? '',
        e.attr('aria-label') ?? '',
        e.is('label, button') ? e.text() : '',
      );
    });
    if (QUOTE_RE.test(bits.join(' '))) hit = true;
  });
  return hit;
}

function emptySummary(crawl: CrawlResult, perf: LighthouseScores | null): AuditSummary {
  return {
    status: crawl.status,
    https: crawl.tls.https,
    certValid: crawl.tls.certValid,
    mobileOk: null,
    lighthouse: perf,
    copyrightYear: null,
    tech: [],
    oldStack: false,
    widgets: {
      booking: false,
      scheduling: false,
      quoteForm: false,
      chat: false,
      ecommerce: false,
      whatsapp: false,
    },
    payments: { upi: false, razorpay: false, stripe: false, paypal: false, other: false },
    catalogue: false,
    forms: { html: 0, pdf: 0 },
    contact: { emails: [], contactFormUrl: null, phoneOnly: false, whatsappOnly: false },
    agencyCredit: null,
    siteLanguage: null,
  };
}

export function analyzeSite(
  crawl: CrawlResult,
  rendered: RenderResult | null,
  perf: LighthouseScores | null,
  now: Date,
): SiteAnalysis {
  const summary = emptySummary(crawl, perf);
  summary.mobileOk = rendered ? rendered.mobileViewportOk : null;
  const docs = crawl.pages.map((p) => load(p.finalUrl || p.url, p.html));
  // The rendered DOM adds script-injected widgets; it is used for fingerprints only.
  const renderedDoc = rendered?.html ? load(crawl.startUrl, rendered.html) : null;
  if (docs.length === 0) {
    return { summary, emails: [], socialLinks: [], locationsCount: null, raw: { pages: 0 } };
  }

  // Tech and widgets
  const detected = new Set<string>();
  let wpMajor: number | null = null;
  for (const doc of renderedDoc ? [...docs, renderedDoc] : docs) {
    const scripts = doc
      .$('script[src]')
      .map((_, s) => doc.$(s).attr('src') ?? '')
      .get();
    const metas = new Map<string, string>();
    doc.$('meta[name]').each((_, m) => {
      metas.set((doc.$(m).attr('name') ?? '').toLowerCase(), doc.$(m).attr('content') ?? '');
    });
    for (const c of COMPILED) {
      if (
        c.html.some((re) => re.test(doc.html)) ||
        c.scriptSrc.some((re) => scripts.some((s) => re.test(s))) ||
        c.meta.some(([k, re]) => re.test(metas.get(k) ?? ''))
      ) {
        detected.add(c.name);
      }
    }
    const gen = metas.get('generator')?.match(/^WordPress\s+(\d+)/i);
    if (gen?.[1]) wpMajor = Math.min(wpMajor ?? Infinity, Number(gen[1]));
  }
  const withCat = (cat: string) => [...detected].some((n) => FINGERPRINTS[n]?.cats.includes(cat));
  summary.tech = [...detected].filter((n) => !FINGERPRINTS[n]?.hidden).sort();
  summary.oldStack =
    (detected.has('jQuery') && !withCat('framework') && !detected.has('Next.js')) ||
    (wpMajor !== null && wpMajor < 5);

  // Links
  const allHrefs = docs.flatMap((d) =>
    d
      .$('a[href]')
      .map((_, a) => d.$(a).attr('href') ?? '')
      .get(),
  );
  const whatsappHref = (h: string) =>
    /wa\.me\/|api\.whatsapp\.com\/|wa\.link\/|web\.whatsapp\.com\//i.test(h);
  summary.widgets = {
    booking: withCat('booking'),
    scheduling: withCat('scheduling'),
    quoteForm: docs.some(hasQuoteForm),
    chat: withCat('chat'),
    ecommerce: withCat('ecommerce'),
    whatsapp: withCat('whatsapp') || allHrefs.some(whatsappHref),
  };
  const allText = docs.map((d) => d.text).join(' ');
  summary.payments = {
    upi:
      allHrefs.some((h) => /^upi:\/\/pay/i.test(h)) ||
      /upi:\/\/pay/i.test(docs.map((d) => d.html).join(' ')) ||
      /\bUPI ID\b/i.test(allText),
    razorpay: withCat('payment-razorpay'),
    stripe: withCat('payment-stripe'),
    paypal: withCat('payment-paypal'),
    other: withCat('payment-other'),
  };

  // Copyright and credit
  summary.copyrightYear = docs.reduce<number | null>((best, d) => {
    const y = matchCopyrightYear(d.text, now.getUTCFullYear() + 1);
    return y !== null && (best === null || y > best) ? y : best;
  }, null);
  summary.agencyCredit = docs.map(agencyCredit).find((c) => c) ?? null;
  summary.siteLanguage = detectLanguage(docs);

  // Forms and catalogue
  let contactFormUrl: string | null = null;
  let htmlForms = 0;
  for (const d of docs) {
    const n = countHtmlForms(d);
    htmlForms += n;
    if (n > 0 && contactFormUrl === null) contactFormUrl = d.url;
  }
  const pdfLinks = new Set<string>(crawl.pdfLinks);
  for (const d of docs) {
    for (const h of d
      .$('a[href]')
      .map((_, a) => d.$(a).attr('href') ?? '')
      .get()) {
      if (!/\.pdf($|[?#])/i.test(h)) continue;
      try {
        pdfLinks.add(new URL(h, d.url).href);
      } catch {
        pdfLinks.add(h);
      }
    }
  }
  summary.forms = {
    html: htmlForms,
    pdf: [...pdfLinks].filter((u) => /form|application|registration/i.test(u)).length,
  };
  summary.catalogue = docs.some((d) => {
    let path = '';
    try {
      path = new URL(d.url).pathname;
    } catch {
      /* ignore */
    }
    const headings = d
      .$('h1, h2, h3')
      .map((_, h) => d.$(h).text())
      .get()
      .join(' ');
    return CATALOGUE_RE.test(path) || CATALOGUE_RE.test(headings);
  });

  // Contact
  const emailMap = new Map<string, string>();
  for (const d of docs) {
    for (const e of extractEmails(d)) if (!emailMap.has(e)) emailMap.set(e, d.url);
  }
  const emails = [...emailMap].map(([email, sourceUrl]) => ({
    email,
    sourceUrl,
    role: ROLE_LOCAL_PARTS.includes(email.split('@')[0] ?? ''),
  }));
  const hasTel = allHrefs.some((h) => /^tel:/i.test(h));
  const waLinks = allHrefs.filter(whatsappHref);
  const noEmailNoForm = emails.length === 0 && htmlForms === 0;
  summary.contact = {
    emails: emails.map((e) => e.email),
    contactFormUrl,
    phoneOnly: noEmailNoForm && hasTel,
    whatsappOnly: noEmailNoForm && !hasTel && waLinks.length > 0,
  };

  // Social links and locations
  const social = new Set<string>();
  for (const h of allHrefs) {
    try {
      const u = new URL(h);
      if (/^https?:$/.test(u.protocol) && SOCIAL_HOSTS.test(u.hostname)) social.add(u.href);
    } catch {
      /* relative or malformed */
    }
  }
  const locationEls = docs.reduce(
    (n, d) => n + d.$('.location, .branch, [data-location], [itemtype*="LocalBusiness" i]').length,
    0,
  );
  const locationsCount = locationEls >= 2 ? locationEls : null;

  return {
    summary,
    emails,
    socialLinks: [...social],
    locationsCount,
    raw: {
      pages: docs.length,
      tech: summary.tech,
      pdfLinks: [...pdfLinks],
      rendered: rendered !== null,
    },
  };
}
