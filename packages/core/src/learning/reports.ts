import { REJECTION_REASONS, type DraftKind, type RejectionReason } from '../domain';

/** Wilson score interval for a proportion. z defaults to 1.96 (95%). */
export function wilson(
  successes: number,
  n: number,
  z = 1.96,
): { rate: number; low: number; high: number } {
  if (n <= 0) return { rate: 0, low: 0, high: 0 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { rate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export interface ArmStats {
  arm: string;
  sends: number;
  replies: number;
  positiveReplies: number;
}

/** winner when every arm has ≥ minSends (default 100) and the reply-rate CIs do not overlap */
export function abSummary(
  arms: ArmStats[],
  o: { minSends?: number } = {},
): {
  status: 'collecting' | 'no_difference' | 'winner';
  winner: string | null;
  arms: (ArmStats & { replyRate: number; ci: { low: number; high: number } })[];
} {
  const minSends = o.minSends ?? 100;
  const withCi = arms.map((a) => {
    const w = wilson(a.replies, a.sends);
    return { ...a, replyRate: w.rate, ci: { low: w.low, high: w.high } };
  });
  if (withCi.length < 2 || withCi.some((a) => a.sends < minSends)) {
    return { status: 'collecting', winner: null, arms: withCi };
  }
  const best = withCi.reduce((a, b) => (b.replyRate > a.replyRate ? b : a));
  const clear = withCi.every((a) => a === best || best.ci.low > a.ci.high);
  return clear
    ? { status: 'winner', winner: best.arm, arms: withCi }
    : { status: 'no_difference', winner: null, arms: withCi };
}

export interface RejectionRow {
  reason: RejectionReason;
  kind: DraftKind;
  promptVersion: string | null;
  note: string | null;
}

const MAX_EXAMPLES_PER_REASON = 3;
const MAX_NOTE_CHARS = 200;

/** ≤ 3 notes per reason, each ≤ 200 chars */
export function rejectionSummary(rows: RejectionRow[]): {
  total: number;
  byReason: Record<RejectionReason, number>;
  byPromptVersion: Record<string, number>;
  examples: { reason: RejectionReason; note: string }[];
} {
  const byReason = Object.fromEntries(REJECTION_REASONS.map((r) => [r, 0])) as Record<
    RejectionReason,
    number
  >;
  const byPromptVersion: Record<string, number> = {};
  const examples: { reason: RejectionReason; note: string }[] = [];
  const perReason: Partial<Record<RejectionReason, number>> = {};
  for (const r of rows) {
    byReason[r.reason] += 1;
    const v = r.promptVersion ?? 'unknown';
    byPromptVersion[v] = (byPromptVersion[v] ?? 0) + 1;
    const note = r.note?.trim();
    if (note && (perReason[r.reason] ?? 0) < MAX_EXAMPLES_PER_REASON) {
      perReason[r.reason] = (perReason[r.reason] ?? 0) + 1;
      examples.push({ reason: r.reason, note: note.slice(0, MAX_NOTE_CHARS) });
    }
  }
  return { total: rows.length, byReason, byPromptVersion, examples };
}

const WEEKDAY: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** YYYY-MM-DD of the Monday of the ISO week that contains `d` in `tz`. */
export function isoWeekStart(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const back = WEEKDAY[get('weekday')]!;
  const local = Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day')));
  return new Date(local - back * 86_400_000).toISOString().slice(0, 10);
}
