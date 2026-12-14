import { formatDate } from '@leadgen/core/format';

const TZ: Record<string, string> = { IN: 'Asia/Kolkata', US: 'America/New_York' };

/** Locale-aware date for a market (IN lakh-style locale, US locale); UTC for other markets. */
export function marketDate(d: Date | string, country: string | null): string {
  const c = (country ?? 'US').toUpperCase();
  return formatDate(new Date(d), c, TZ[c] ?? 'UTC');
}
