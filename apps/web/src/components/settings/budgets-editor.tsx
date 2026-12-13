'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

type Budget = { dailyUnits: number | null; monthlyUnits: number | null; monthlyUsd: number | null };
type UsageRow = {
  provider: string;
  endpoint: string;
  dayUnits: number;
  monthUnits: number;
  monthUsd: number;
};
const FIELDS = ['dailyUnits', 'monthlyUnits', 'monthlyUsd'] as const;

/** Editable daily and monthly budgets with usage beside each row. Empty box = no limit. */
export function BudgetsEditor({
  budgets,
  usage,
}: {
  budgets: Record<string, Budget>;
  usage: UsageRow[];
}) {
  const t = useTranslations('Settings.budgets');
  const format = useFormatter();
  const trpc = useTRPC();
  const router = useRouter();
  const [draft, setDraft] = useState<Record<string, Record<(typeof FIELDS)[number], string>>>(() =>
    Object.fromEntries(
      Object.entries(budgets).map(([k, b]) => [
        k,
        Object.fromEntries(FIELDS.map((f) => [f, b[f] === null ? '' : String(b[f])])) as Record<
          (typeof FIELDS)[number],
          string
        >,
      ]),
    ),
  );
  const m = useMutation(
    trpc.settings.setBudgets.mutationOptions({ onSuccess: () => router.refresh() }),
  );

  const usageFor = (key: string) => {
    const rows = usage.filter((u) =>
      key.includes(':') ? `${u.provider}:${u.endpoint}` === key : u.provider === key,
    );
    return {
      day: rows.reduce((s, r) => s + r.dayUnits, 0),
      month: rows.reduce((s, r) => s + r.monthUnits, 0),
      usd: rows.reduce((s, r) => s + r.monthUsd, 0),
    };
  };

  function save() {
    const out: Record<string, Budget> = {};
    for (const [k, v] of Object.entries(draft)) {
      const num = (s: string) => (s.trim() === '' ? null : Number(s));
      out[k] = {
        dailyUnits: num(v.dailyUnits),
        monthlyUnits: num(v.monthlyUnits),
        monthlyUsd: num(v.monthlyUsd),
      };
    }
    m.mutate(out);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="py-2 pr-3">{t('key')}</th>
                {FIELDS.map((f) => (
                  <th key={f} className="py-2 pr-3">
                    {t(f)}
                  </th>
                ))}
                <th className="py-2 pr-3">{t('usedToday')}</th>
                <th className="py-2 pr-3">{t('usedMonth')}</th>
                <th className="py-2">{t('spentMonth')}</th>
              </tr>
            </thead>
            <tbody>
              {Object.keys(draft).map((key) => {
                const u = usageFor(key);
                return (
                  <tr key={key} className="border-b border-slate-100">
                    <th scope="row" className="py-2 pr-3 font-mono text-xs font-normal">
                      {key}
                    </th>
                    {FIELDS.map((f) => (
                      <td key={f} className="py-2 pr-3">
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          aria-label={`${key} ${t(f)}`}
                          value={draft[key]![f]}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, [key]: { ...d[key]!, [f]: e.target.value } }))
                          }
                        />
                      </td>
                    ))}
                    <td className="py-2 pr-3">{format.number(u.day)}</td>
                    <td className="py-2 pr-3">{format.number(u.month)}</td>
                    <td className="py-2">
                      {format.number(u.usd, { style: 'currency', currency: 'USD' })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex items-center gap-3">
          <Button disabled={m.isPending} onClick={save}>
            {t('save')}
          </Button>
          {m.isSuccess ? (
            <span role="status" className="text-sm text-emerald-800">
              {t('saved')}
            </span>
          ) : null}
          {m.isError ? (
            <span role="alert" className="text-sm text-red-700">
              {t('error', { message: m.error.message })}
            </span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
