import { describe, expect, it } from 'vitest';
import { formatDate, formatMoney, formatPhone, localeFor, toE164 } from './index.js';

// Intl may emit no-break / narrow no-break spaces (ICU-dependent); normalise before comparing.
const norm = (s: string): string => s.replace(/[\u00a0\u202f]/g, ' ');

describe('localeFor', () => {
  it('maps markets to locales', () => {
    expect(localeFor('IN')).toBe('en-IN');
    expect(localeFor('US')).toBe('en-US');
    expect(localeFor('DE')).toBe('en');
  });
});

describe('formatMoney', () => {
  it('formats INR with lakh/crore grouping', () => {
    expect(norm(formatMoney(1234567, 'INR'))).toBe('₹12,34,567');
  });
  it('formats USD', () => {
    expect(formatMoney(1234567, 'USD')).toBe('$1,234,567');
  });
  it('uses two decimals for fractional amounts only', () => {
    expect(norm(formatMoney(10.5, 'INR'))).toBe('₹10.50');
    expect(formatMoney(10.5, 'USD')).toBe('$10.50');
    expect(formatMoney(10, 'USD')).toBe('$10');
  });
  it('compact INR uses lakh/crore words', () => {
    expect(norm(formatMoney(250000, 'INR', { compact: true }))).toBe('₹2.5 lakh');
    expect(norm(formatMoney(12000000, 'INR', { compact: true }))).toBe('₹1.2 crore');
  });
  it('compact INR boundaries', () => {
    expect(norm(formatMoney(99999, 'INR', { compact: true }))).toBe('₹99,999');
    expect(norm(formatMoney(100000, 'INR', { compact: true }))).toBe('₹1 lakh');
    // 99.99999 lakh rounds up to 100 lakh, which carries to 1 crore
    expect(norm(formatMoney(9999999, 'INR', { compact: true }))).toBe('₹1 crore');
    expect(norm(formatMoney(9900000, 'INR', { compact: true }))).toBe('₹99 lakh');
    expect(norm(formatMoney(10000000, 'INR', { compact: true }))).toBe('₹1 crore');
  });
  it('compact USD uses Intl compact notation', () => {
    expect(formatMoney(1200000, 'USD', { compact: true })).toBe('$1.2M');
  });
  it('non-compact INR grouping at boundaries', () => {
    expect(norm(formatMoney(99999, 'INR'))).toBe('₹99,999');
    expect(norm(formatMoney(100000, 'INR'))).toBe('₹1,00,000');
    expect(norm(formatMoney(9999999, 'INR'))).toBe('₹99,99,999');
    expect(norm(formatMoney(10000000, 'INR'))).toBe('₹1,00,00,000');
  });
});

describe('formatDate', () => {
  const d = new Date('2026-12-12T10:00:00Z');
  it('formats IN', () => {
    expect(formatDate(d, 'IN', 'Asia/Kolkata')).toBe('12 Dec 2026');
  });
  it('formats US', () => {
    expect(formatDate(d, 'US', 'America/Chicago')).toBe('Dec 12, 2026');
  });
  it('respects the time zone', () => {
    const late = new Date('2026-12-12T20:00:00Z');
    expect(formatDate(late, 'IN', 'Asia/Kolkata')).toBe('13 Dec 2026');
    expect(formatDate(late, 'US', 'America/Los_Angeles')).toBe('Dec 12, 2026');
  });
});

describe('toE164', () => {
  it('parses IN numbers', () => {
    expect(toE164('098765 43210', 'IN')).toBe('+919876543210');
    expect(toE164('+91 98765 43210', 'IN')).toBe('+919876543210');
  });
  it('parses US numbers', () => {
    expect(toE164('(512) 555-0100', 'US')).toBe('+15125550100');
  });
  it('returns null for invalid input', () => {
    expect(toE164('12345', 'IN')).toBeNull();
    expect(toE164('not a phone', 'US')).toBeNull();
    expect(toE164('', 'US')).toBeNull();
  });
});

describe('formatPhone', () => {
  it('formats IN internationally', () => {
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
  });
  it('formats US internationally', () => {
    expect(formatPhone('+15125550100')).toBe('+1 512 555 0100');
  });
});
