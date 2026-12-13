import { classifyWebsite, normaliseName, type WebsiteKind } from '@leadgen/core/dedupe';
import type { SearchResult } from './types';

const STOP_WORDS = new Set([
  'care',
  'clinic',
  'center',
  'centre',
  'centers',
  'centres',
  'services',
  'service',
  'shop',
  'store',
  'stores',
  'hospital',
  'india',
  'with',
  'from',
  'near',
  'best',
  'the',
  'and',
]);

const MIN_TOKEN = 4;

function significantTokens(name: string): string[] {
  return normaliseName(name)
    .split(' ')
    .filter((t) => [...t].length >= MIN_TOKEN && !STOP_WORDS.has(t));
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function sharesToken(tokens: string[], r: SearchResult): boolean {
  const host = hostOf(r.url);
  if (!host) return false;
  const hostText = host.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const titleText = normaliseName(r.title);
  return tokens.some((t) => hostText.includes(t) || titleText.split(' ').includes(t));
}

/**
 * Picks the best website for a business from ranked search results (rank order wins).
 * An `own` site must share a significant name token with its host or title. Directory,
 * WhatsApp and Google hosts are never returned; a social page is the fallback.
 */
export function pickWebsiteCandidate(
  results: SearchResult[],
  business: { name: string; city: string | null },
): { url: string; kind: WebsiteKind } | null {
  const tokens = significantTokens(business.name);
  let social: { url: string; kind: WebsiteKind } | null = null;
  for (const r of results) {
    const kind = classifyWebsite(r.url);
    if (kind === 'own') {
      if (sharesToken(tokens, r)) return { url: r.url, kind };
    } else if (kind === 'social' && !social) {
      social = { url: r.url, kind };
    }
  }
  return social;
}
