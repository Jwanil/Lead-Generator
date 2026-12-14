// Deterministic A/B arm assignment (also used for send jitter).

/** 32-bit FNV-1a hash of the UTF-16 code units of `s`, as an unsigned integer. */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The same lead always gets the same arm of an experiment. */
export function assignArm(experimentKey: string, leadId: string, arms: readonly string[]): string {
  if (arms.length === 0) throw new Error('assignArm: arms must not be empty');
  return arms[fnv1a32(`${experimentKey}:${leadId}`) % arms.length]!;
}
