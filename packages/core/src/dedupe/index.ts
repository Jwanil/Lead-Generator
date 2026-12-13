import type { FieldSource } from '../domain';

export const FUZZY_THRESHOLD = 0.85;
export const SOCIAL_HOSTS: readonly string[] = [
  'facebook.com',
  'fb.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'tiktok.com',
  'linktr.ee',
];
export const DIRECTORY_HOSTS: readonly string[] = [
  'justdial.com',
  'indiamart.com',
  'sulekha.com',
  'yelp.com',
  'yellowpages.com',
  'tradeindia.com',
  'google.com',
  'g.page',
  'business.site',
  'maps.app.goo.gl',
];
const WHATSAPP_HOSTS = ['wa.me', 'api.whatsapp.com', 'whatsapp.com'];

export type WebsiteKind = 'none' | 'own' | 'social' | 'directory' | 'whatsapp';

const LEGAL =
  /\b(private limited|pvt\.? ?ltd\.?|pvt|ltd|llp|llc|l\.l\.c\.|inc|incorporated|corp|corporation|co|company|limited|plc)\b\.?/g;

export function normaliseName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, (m) => (/[ऀ-ॿ]/.test(m) ? m : ''))
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(LEGAL, ' ')
    .replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABBR: Record<string, string> = {
  st: 'street',
  rd: 'road',
  ave: 'avenue',
  blvd: 'boulevard',
  ste: 'suite',
  dr: 'drive',
  hwy: 'highway',
  nr: 'near',
  opp: 'opposite',
  apt: 'apartment',
  fl: 'floor',
};
const DROP = new Set(['india', 'usa', 'us', 'united', 'states', 'of', 'america']);

export function normaliseAddress(address: string | null): string {
  if (!address) return '';
  return normaliseName(address)
    .split(' ')
    .map((w) => ABBR[w] ?? w)
    .filter((w) => !DROP.has(w))
    .join(' ');
}

export const matchText = (name: string, address: string | null): string =>
  `${normaliseName(name)} ${normaliseAddress(address)}`.trim();

function hostOf(urlOrHost: string): string | null {
  const t = urlOrHost.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    const h = u.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '');
    return h || null;
  } catch {
    return null;
  }
}

const hostIn = (host: string, list: readonly string[]) =>
  list.some((h) => host === h || host.endsWith(`.${h}`));

export function classifyWebsite(url: string | null): WebsiteKind {
  if (!url) return 'none';
  const host = hostOf(url);
  if (!host) return 'none';
  if (hostIn(host, WHATSAPP_HOSTS)) return 'whatsapp';
  if (hostIn(host, SOCIAL_HOSTS)) return 'social';
  if (hostIn(host, DIRECTORY_HOSTS)) return 'directory';
  return 'own';
}

/** null for social/directory/whatsapp/google hosts */
export function normaliseDomain(urlOrHost: string | null): string | null {
  if (!urlOrHost) return null;
  const host = hostOf(urlOrHost);
  if (!host) return null;
  return classifyWebsite(urlOrHost) === 'own' ? host : null;
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)) {
    const p = `  ${w} `;
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}

/** mirrors pg_trgm similarity() */
export function trigramSimilarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  if (!A.size && !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export interface MatchCandidates {
  byPlaceId: string | null;
  byDomain: string[];
  byPhone: string[];
  fuzzy: { companyId: string; similarity: number }[];
}
export interface MatchDecision {
  companyId: string;
  via: 'place_id' | 'domain' | 'phone' | 'fuzzy';
  similarity?: number;
}

export function decideMatch(c: MatchCandidates): MatchDecision | null {
  if (c.byPlaceId) return { companyId: c.byPlaceId, via: 'place_id' };
  if (c.byDomain[0]) return { companyId: c.byDomain[0], via: 'domain' };
  if (c.byPhone[0]) return { companyId: c.byPhone[0], via: 'phone' };
  const best = [...c.fuzzy].sort((x, y) => y.similarity - x.similarity)[0];
  return best && best.similarity > FUZZY_THRESHOLD
    ? { companyId: best.companyId, via: 'fuzzy', similarity: best.similarity }
    : null;
}

export interface CompanyFieldValue<T> {
  value: T | null;
  source: FieldSource | null;
}

const RANK: Record<string, number> = { manual: 3, website: 2, places: 1 };
const rank = (s: FieldSource | null): number => (s ? (RANK[s] ?? 0) : 0);

export function mergeField<T>(
  existing: CompanyFieldValue<T>,
  incoming: CompanyFieldValue<T>,
): CompanyFieldValue<T> {
  if (incoming.value === null) return existing;
  if (existing.value === null) return incoming;
  return rank(incoming.source) >= rank(existing.source) ? incoming : existing;
}
