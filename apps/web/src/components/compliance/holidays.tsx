'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

const COUNTRIES = ['IN', 'US'] as const;

export function Holidays({ isAdmin, initialYear }: { isAdmin: boolean; initialYear: number }) {
  const t = useTranslations('Compliance.holidays');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [country, setCountry] = useState<(typeof COUNTRIES)[number]>('IN');
  const [year, setYear] = useState(initialYear);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const list = useQuery(trpc.compliance.holidays.queryOptions({ country, year }));
  const refresh = () => qc.invalidateQueries(trpc.compliance.holidays.queryFilter());
  const add = useMutation(
    trpc.compliance.addHoliday.mutationOptions({
      onSuccess: async () => {
        setDate('');
        setName('');
        await refresh();
      },
    }),
  );
  const del = useMutation(trpc.compliance.deleteHoliday.mutationOptions({ onSuccess: refresh }));

  function submit(e: FormEvent) {
    e.preventDefault();
    add.mutate({ country, date, name });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-3">
          <div>
            <Label htmlFor="holiday-country">{t('country')}</Label>
            <select
              id="holiday-country"
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
              value={country}
              onChange={(e) => setCountry(e.target.value as typeof country)}
            >
              {COUNTRIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="holiday-year">{t('year')}</Label>
            <Input
              id="holiday-year"
              type="number"
              className="w-28"
              min={2000}
              max={2100}
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || initialYear)}
            />
          </div>
        </div>
        {list.data && list.data.length === 0 ? <p className="text-sm">{t('empty')}</p> : null}
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-600">
              <th className="py-2 pr-4">{t('date')}</th>
              <th className="py-2 pr-4">{t('name')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {list.data?.map((h) => (
              <tr key={`${h.date}-${h.id ?? 'n'}`} className="border-b border-slate-100">
                <td className="py-2 pr-4">{h.date}</td>
                <td className="py-2 pr-4">
                  {h.name}{' '}
                  <span className="text-xs text-slate-500">
                    ({h.id ? t('custom') : t('national')})
                  </span>
                </td>
                <td className="py-2">
                  {isAdmin && h.id ? (
                    <Button
                      variant="outline"
                      disabled={del.isPending}
                      onClick={() => del.mutate({ id: h.id! })}
                    >
                      {t('delete')}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {isAdmin ? (
          <form onSubmit={submit} className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="font-medium">{t('addTitle')}</h3>
            <div className="flex flex-wrap gap-3">
              <div>
                <Label htmlFor="holiday-date">{t('date')}</Label>
                <Input
                  id="holiday-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="holiday-name">{t('name')}</Label>
                <Input id="holiday-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
            </div>
            <Button type="submit" disabled={add.isPending || !date || !name.trim()}>
              {t('add')}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
