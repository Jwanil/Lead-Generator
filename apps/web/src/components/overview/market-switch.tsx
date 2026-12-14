'use client';

import { Button } from '@leadgen/ui';

/** All, India, US, plus any other country that has leads. `labels` maps a code to its text. */
export function MarketSwitch({
  label,
  value,
  markets,
  labels,
  onChange,
}: {
  label: string;
  value: string;
  markets: string[];
  labels: Record<string, string>;
  onChange: (m: string) => void;
}) {
  const options = ['ALL', 'IN', 'US', ...markets.filter((m) => m !== 'IN' && m !== 'US')];
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((m) => (
        <Button
          key={m}
          type="button"
          variant={m === value ? 'primary' : 'outline'}
          aria-pressed={m === value}
          onClick={() => onChange(m)}
        >
          {labels[m] ?? m}
        </Button>
      ))}
    </div>
  );
}
