'use client';

import { useState } from 'react';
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
} from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { marketDate } from './dates';

interface Draft {
  emailAllowed: boolean;
  requiresConsent: boolean;
  allowSoleTraders: boolean;
  sendDays: string;
  sendWindowLocal: string;
  dailyCap: string;
}

export function CountryPolicies({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations('Compliance.policies');
  const common = useTranslations('Compliance.common');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const list = useQuery(trpc.compliance.policies.queryOptions());
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const refresh = async () => {
    setDrafts({});
    await qc.invalidateQueries(trpc.compliance.policies.queryFilter());
  };
  const save = useMutation(trpc.compliance.updatePolicy.mutationOptions({ onSuccess: refresh }));
  const review = useMutation(trpc.compliance.markReviewed.mutationOptions({ onSuccess: refresh }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {save.isError || review.isError ? (
          <p role="alert" className="text-sm text-red-700">
            {common('error')}
          </p>
        ) : null}
        {list.data && list.data.length === 0 ? <p className="text-sm">{t('empty')}</p> : null}
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-600">
              <th className="py-2 pr-3">{t('country')}</th>
              <th className="py-2 pr-3">{t('tier')}</th>
              <th className="py-2 pr-3">{t('emailAllowed')}</th>
              <th className="py-2 pr-3">{t('requiresConsent')}</th>
              <th className="py-2 pr-3">{t('allowSoleTraders')}</th>
              <th className="py-2 pr-3">{t('sendDays')}</th>
              <th className="py-2 pr-3">{t('sendWindow')}</th>
              <th className="py-2 pr-3">{t('dailyCap')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {list.data?.map((p) => {
              const d: Draft = drafts[p.country] ?? {
                emailAllowed: p.emailAllowed,
                requiresConsent: p.requiresConsent,
                allowSoleTraders: p.allowSoleTraders,
                sendDays: p.sendDays.join(','),
                sendWindowLocal: p.sendWindowLocal ?? '',
                dailyCap: p.dailyCap == null ? '' : String(p.dailyCap),
              };
              const set = (patch: Partial<Draft>) =>
                setDrafts({ ...drafts, [p.country]: { ...d, ...patch } });
              const days = d.sendDays
                .split(',')
                .map((x) => Number(x.trim()))
                .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
              return (
                <tr key={p.country} className="border-b border-slate-100 align-top">
                  <td className="py-2 pr-3 font-medium">{p.country}</td>
                  <td className="py-2 pr-3">{p.tier}</td>
                  {(['emailAllowed', 'requiresConsent', 'allowSoleTraders'] as const).map((k) => (
                    <td key={k} className="py-2 pr-3">
                      <input
                        type="checkbox"
                        aria-label={`${p.country} ${t(k)}`}
                        checked={d[k]}
                        disabled={!isAdmin}
                        onChange={(e) => set({ [k]: e.target.checked })}
                      />
                    </td>
                  ))}
                  <td className="py-2 pr-3">
                    <Input
                      aria-label={`${p.country} ${t('sendDays')}`}
                      className="w-28"
                      value={d.sendDays}
                      disabled={!isAdmin}
                      onChange={(e) => set({ sendDays: e.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <Input
                      aria-label={`${p.country} ${t('sendWindow')}`}
                      className="w-32"
                      placeholder="09:00-17:00"
                      value={d.sendWindowLocal}
                      disabled={!isAdmin}
                      onChange={(e) => set({ sendWindowLocal: e.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <Input
                      aria-label={`${p.country} ${t('dailyCap')}`}
                      className="w-20"
                      inputMode="numeric"
                      value={d.dailyCap}
                      disabled={!isAdmin}
                      onChange={(e) => set({ dailyCap: e.target.value })}
                    />
                  </td>
                  <td className="space-y-1 py-2">
                    <p className="text-xs text-slate-600">
                      {p.reviewedAt && p.reviewedBy
                        ? t('reviewedBy', {
                            user: p.reviewedBy.slice(0, 8),
                            date: marketDate(p.reviewedAt, p.country),
                          })
                        : t('notReviewed')}
                    </p>
                    {isAdmin ? (
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          disabled={!drafts[p.country] || save.isPending}
                          onClick={() =>
                            save.mutate({
                              country: p.country,
                              emailAllowed: d.emailAllowed,
                              requiresConsent: d.requiresConsent,
                              allowSoleTraders: d.allowSoleTraders,
                              sendDays: days,
                              sendWindowLocal: d.sendWindowLocal.trim() || null,
                              dailyCap: d.dailyCap.trim() === '' ? null : Number(d.dailyCap),
                            })
                          }
                        >
                          {t('save')}
                        </Button>
                        <Button
                          disabled={review.isPending || !!drafts[p.country]}
                          onClick={() => review.mutate({ country: p.country })}
                        >
                          {t('markReviewed')}
                        </Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
