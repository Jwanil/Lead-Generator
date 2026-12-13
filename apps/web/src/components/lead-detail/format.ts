import { formatDate, localeFor } from '@leadgen/core/format';

/** Date and time in the company's own time zone (UTC when it has none). */
export function formatDateTime(d: Date, country: string, timeZone: string | null): string {
  return new Intl.DateTimeFormat(localeFor(country), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timeZone ?? 'UTC',
  }).format(d);
}

export function formatDay(d: Date, country: string, timeZone: string | null): string {
  return formatDate(d, country, timeZone ?? 'UTC');
}

/**
 * Crawled and inbound URLs are untrusted: only http(s) addresses become links. Anything else
 * (javascript:, data:, ...) is shown as text by the caller.
 */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}
