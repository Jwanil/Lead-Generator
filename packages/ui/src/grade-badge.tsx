import { cn } from './cn';

/** Same values as GRADES in @leadgen/core/domain (ui does not depend on core). */
export type BadgeGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export const GRADE_COLOURS: Record<BadgeGrade, string> = {
  A: 'bg-green-600 text-white',
  B: 'bg-lime-500 text-slate-900',
  C: 'bg-yellow-400 text-slate-900',
  D: 'bg-orange-500 text-slate-900',
  F: 'bg-red-600 text-white',
};

/** `label` is the translated text (e.g. Common.grade.A); the badge shows the letter. */
export function GradeBadge({
  grade,
  label,
  className,
}: {
  grade: BadgeGrade;
  label: string;
  className?: string;
}) {
  return (
    <span
      title={label}
      aria-label={label}
      className={cn(
        'inline-flex h-6 min-w-6 items-center justify-center rounded px-1.5 text-xs font-bold',
        GRADE_COLOURS[grade],
        className,
      )}
    >
      {grade}
    </span>
  );
}
