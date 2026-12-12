import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

export type Market = 'IN' | 'US';
export type CurrencyCode = 'INR' | 'USD';

const LAKH = 100_000;
const CRORE = 10_000_000;

export function localeFor(country: string): string {
  if (country === 'IN') return 'en-IN';
  if (country === 'US') return 'en-US';
  return 'en';
}

function currencyFormat(locale: string, currency: CurrencyCode, whole: boolean): Intl.NumberFormat {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

function formatInrCompact(amount: number): string | null {
  const abs = Math.abs(amount);
  if (abs < LAKH) return null;
  const sign = amount < 0 ? '-' : '';
  const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  let value = abs / LAKH;
  let unit = 'lakh';
  if (abs >= CRORE || Number(value.toFixed(2)) >= 100) {
    value = abs / CRORE;
    unit = 'crore';
  }
  return `${sign}₹${num.format(value)} ${unit}`;
}

export function formatMoney(
  amount: number,
  currency: CurrencyCode,
  opts: { compact?: boolean } = {},
): string {
  if (opts.compact) {
    if (currency === 'INR') {
      const compact = formatInrCompact(amount);
      if (compact !== null) return compact;
    } else {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(amount);
    }
  }
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return currencyFormat(locale, currency, Number.isInteger(amount)).format(amount);
}

export function formatDate(date: Date, country: string, timeZone: string): string {
  return new Intl.DateTimeFormat(localeFor(country), {
    dateStyle: 'medium',
    timeZone,
  }).format(date);
}

export function toE164(raw: string, defaultCountry: 'IN' | 'US' | string): string | null {
  const parsed = parsePhoneNumberFromString(raw, defaultCountry as CountryCode);
  return parsed?.isValid() ? parsed.number : null;
}

export function formatPhone(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  return parsed ? parsed.formatInternational() : e164;
}
