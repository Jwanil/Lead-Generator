import { cn } from './cn';

/** Shown wherever Google Maps content is displayed. `label` is Common.attribution. */
export function GoogleAttribution({ label, className }: { label: string; className?: string }) {
  return (
    <span
      translate="no"
      className={cn('text-xs font-medium text-slate-500', className)}
      data-testid="google-attribution"
    >
      {label}
    </span>
  );
}
