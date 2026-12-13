import { describe, expect, it } from 'vitest';
import { serverTimeZone } from './time-zone';

describe('serverTimeZone', () => {
  it('uses TZ when it is an IANA zone', () => {
    expect(serverTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(serverTimeZone('America/Chicago')).toBe('America/Chicago');
  });

  it('falls back to the runtime zone for a missing or invalid TZ', () => {
    const runtime = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(serverTimeZone(undefined)).toBe(runtime);
    expect(serverTimeZone('')).toBe(runtime);
    expect(serverTimeZone('Not/A_Zone')).toBe(runtime);
  });
});
