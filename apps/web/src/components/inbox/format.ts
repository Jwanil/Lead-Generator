import { localeFor } from '@leadgen/core/format';

const ZONE: Record<string, string> = { IN: 'Asia/Kolkata', US: 'America/Chicago' };

/** Date and time in the lead's market locale and time zone. */
export function formatWhen(d: Date | null, country: string): string {
  if (!d) return '';
  return new Intl.DateTimeFormat(localeFor(country), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: ZONE[country] ?? 'UTC',
  }).format(d);
}
