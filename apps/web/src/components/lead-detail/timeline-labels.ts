/**
 * next-intl reads a dot in a message key as nesting, so activity types such as `email.sent` and
 * stage keys are stored in LeadDetail.json with the dot replaced by an underscore.
 */
export function messageKey(raw: string): string {
  return raw.replaceAll('.', '_');
}

/** Block reasons recorded on a `send.blocked` activity: the string entries of `payload.reasons`. */
export function blockReasons(payload: Record<string, unknown>): string[] {
  const r = payload.reasons;
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Resolves `prefix.<key>` through `t`, falling back to the raw value only when the message is
 * genuinely missing (an activity type added without a label).
 */
export function lookupLabel(
  t: { has: (key: string) => boolean; (key: string): string },
  prefix: string,
  raw: string,
): string {
  const key = `${prefix}.${messageKey(raw)}`;
  return t.has(key) ? t(key) : raw;
}
