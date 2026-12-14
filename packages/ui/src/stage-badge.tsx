import { cn } from './cn';

const STAGE_COLOURS: Record<string, string> = {
  won: 'border-green-300 bg-green-50 text-green-800',
  lost: 'border-slate-300 bg-slate-100 text-slate-600',
  disqualified: 'border-slate-300 bg-slate-100 text-slate-600',
  replied: 'border-blue-300 bg-blue-50 text-blue-800',
  meeting_booked: 'border-blue-300 bg-blue-50 text-blue-800',
  proposal_sent: 'border-blue-300 bg-blue-50 text-blue-800',
};

/** `stage` is a LEAD_STAGES value (sets the colour); `label` is its translated text. */
export function StageBadge({
  stage,
  label,
  className,
}: {
  stage: string;
  label: string;
  className?: string;
}) {
  return (
    <span
      data-stage={stage}
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        STAGE_COLOURS[stage] ?? 'border-slate-300 bg-white text-slate-800',
        className,
      )}
    >
      {label}
    </span>
  );
}
