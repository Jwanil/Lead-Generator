/**
 * The IANA zone the server formats dates in: TZ when it names a valid zone (scripts/start.sh
 * passes the host's zone to the containers), otherwise the zone the runtime resolved.
 */
export function serverTimeZone(tz: string | undefined = process.env.TZ): string {
  if (tz) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz }); // throws RangeError for unknown zones
      return tz; // as given: ICU would canonicalise e.g. Asia/Kolkata to Asia/Calcutta
    } catch {
      // not an IANA zone (e.g. a POSIX TZ string): fall through
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
