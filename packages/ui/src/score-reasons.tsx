import { cn } from './cn';

/** Structurally the same as Reason in @leadgen/core/domain (ui does not depend on core). */
export interface ScoreReason {
  code: string;
  text: string;
  points: number;
  params?: Record<string, string | number>;
}

/** The top `max` reasons by absolute points, with their signed points. Text is stored data. */
export function ScoreReasons({
  reasons,
  max = 3,
  className,
}: {
  reasons: ScoreReason[];
  max?: number;
  className?: string;
}) {
  const top = [...reasons].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, max);
  return (
    <ul className={cn('flex flex-col gap-0.5 text-sm text-slate-700', className)}>
      {top.map((r) => (
        <li key={r.code} className="flex items-baseline gap-2">
          <span
            className={cn(
              'w-10 shrink-0 text-right font-mono text-xs',
              r.points >= 0 ? 'text-green-700' : 'text-red-700',
            )}
          >
            {r.points >= 0 ? `+${r.points}` : String(r.points)}
          </span>
          <span>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}
