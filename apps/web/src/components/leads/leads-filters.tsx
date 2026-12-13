'use client';

import { useTranslations } from 'next-intl';
import { GRADES, LEAD_STAGES, NEED_SERVICES } from '@leadgen/core/domain';
import type { LeadFilters } from '@leadgen/core/export';
import { Button, Input, Label, cn } from '@leadgen/ui';

export interface FilterOptions {
  cities: { country: string; city: string }[];
  campaigns: { id: string; name: string }[];
}

const COUNTRIES = ['IN', 'US'] as const;

function toggle<T>(list: T[] | undefined, value: T): T[] | undefined {
  const cur = list ?? [];
  const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
  return next.length ? next : undefined;
}

function Chips<T extends string>({
  legend,
  values,
  selected,
  label,
  onToggle,
}: {
  legend: string;
  values: readonly T[];
  selected: T[] | undefined;
  label: (v: T) => string;
  onToggle: (v: T) => void;
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-1.5">
      <legend className="sr-only">{legend}</legend>
      <span aria-hidden className="text-xs font-medium text-slate-500">
        {legend}
      </span>
      {values.map((v) => {
        const on = selected?.includes(v) ?? false;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(v)}
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-xs',
              on
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            {label(v)}
          </button>
        );
      })}
    </fieldset>
  );
}

/** Every change calls `onChange` with the whole new filter set; the parent writes the URL. */
export function LeadsFilters({
  filters,
  options,
  onChange,
}: {
  filters: LeadFilters;
  options: FilterOptions;
  onChange: (f: LeadFilters) => void;
}) {
  const t = useTranslations('Leads');
  const common = useTranslations('Common');
  // Remount the text inputs when the URL changes underneath them (back/forward, clear).
  const formKey = `${filters.q ?? ''}|${filters.minConversion ?? ''}`;
  const set = (patch: Partial<LeadFilters>) => {
    const next: LeadFilters = { ...filters, ...patch };
    for (const k of Object.keys(next) as (keyof LeadFilters)[]) {
      if (next[k] === undefined) delete next[k];
    }
    onChange(next);
  };
  const cities = [...new Set(options.cities.map((c) => c.city))];
  const hasAny = Object.keys(filters).length > 0;

  return (
    <section aria-label={t('filters.label')} className="mb-4 flex flex-col gap-3">
      <form
        key={formKey}
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const q = String(fd.get('q') ?? '').trim();
          const mcRaw = String(fd.get('minConversion') ?? '').trim();
          set({
            q: q || undefined,
            minConversion: mcRaw === '' || Number.isNaN(Number(mcRaw)) ? undefined : Number(mcRaw),
          });
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="leads-q">{t('filters.search')}</Label>
          <Input
            id="leads-q"
            name="q"
            type="search"
            defaultValue={filters.q ?? ''}
            className="w-64"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="leads-min">{t('filters.minConversion')}</Label>
          <Input
            id="leads-min"
            name="minConversion"
            type="number"
            min={0}
            max={100}
            defaultValue={filters.minConversion ?? ''}
            className="w-28"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="leads-city">{t('filters.city')}</Label>
          <select
            id="leads-city"
            className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
            value={filters.city?.[0] ?? ''}
            onChange={(e) => set({ city: e.target.value ? [e.target.value] : undefined })}
          >
            <option value="">{t('filters.anyCity')}</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="leads-campaign">{t('filters.campaign')}</Label>
          <select
            id="leads-campaign"
            className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
            value={filters.campaignId?.[0] ?? ''}
            onChange={(e) => set({ campaignId: e.target.value ? [e.target.value] : undefined })}
          >
            <option value="">{t('filters.anyCampaign')}</option>
            {options.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline">
          {t('filters.apply')}
        </Button>
        {hasAny ? (
          <Button type="button" variant="outline" onClick={() => onChange({})}>
            {t('filters.clear')}
          </Button>
        ) : null}
      </form>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Chips
          legend={t('filters.country')}
          values={COUNTRIES}
          selected={filters.country}
          label={(v) => t(`country.${v}`)}
          onToggle={(v) => set({ country: toggle(filters.country, v) })}
        />
        <Chips
          legend={t('filters.grade')}
          values={GRADES}
          selected={filters.grade}
          label={(v) => common(`grade.${v}`)}
          onToggle={(v) => set({ grade: toggle(filters.grade, v) })}
        />
        <Chips
          legend={t('filters.stage')}
          values={LEAD_STAGES}
          selected={filters.stage}
          label={(v) => common(`stage.${v}`)}
          onToggle={(v) => set({ stage: toggle(filters.stage, v) })}
        />
        <Chips
          legend={t('filters.service')}
          values={NEED_SERVICES}
          selected={filters.service}
          label={(v) => t(`service.${v}`)}
          onToggle={(v) => set({ service: toggle(filters.service, v) })}
        />
      </div>
    </section>
  );
}
