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

interface Draft {
  cap: string;
  warmup: string;
  paused: boolean;
  reason: string;
}

export function MailboxLimits({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations('Compliance.mailboxes');
  const common = useTranslations('Compliance.common');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const list = useQuery(trpc.compliance.mailboxes.queryOptions());
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const save = useMutation(
    trpc.compliance.updateMailbox.mutationOptions({
      onSuccess: async () => {
        setDrafts({});
        await qc.invalidateQueries(trpc.compliance.mailboxes.queryFilter());
      },
    }),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {save.isError ? (
          <p role="alert" className="text-sm text-red-700">
            {common('error')}
          </p>
        ) : null}
        {list.data && list.data.length === 0 ? <p className="text-sm">{t('empty')}</p> : null}
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-600">
              <th className="py-2 pr-3">{t('mailbox')}</th>
              <th className="py-2 pr-3">{t('country')}</th>
              <th className="py-2 pr-3">{t('dailyCap')}</th>
              <th className="py-2 pr-3">{t('warmup')}</th>
              <th className="py-2 pr-3">{t('paused')}</th>
              <th className="py-2 pr-3">{t('pausedReason')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {list.data?.map((m) => {
              const d: Draft = drafts[m.id] ?? {
                cap: String(m.dailyNewContactCap),
                warmup: m.warmupStartedAt ? m.warmupStartedAt.toISOString().slice(0, 10) : '',
                paused: m.paused,
                reason: m.pausedReason ?? '',
              };
              const set = (patch: Partial<Draft>) =>
                setDrafts({ ...drafts, [m.id]: { ...d, ...patch } });
              const cap = Number(d.cap);
              const valid = Number.isInteger(cap) && cap >= 1 && cap <= 100;
              return (
                <tr key={m.id} className="border-b border-slate-100">
                  <td className="py-2 pr-3 font-medium">{m.id}</td>
                  <td className="py-2 pr-3">{m.country}</td>
                  <td className="py-2 pr-3">
                    <Input
                      aria-label={`${m.id} ${t('dailyCap')}`}
                      className="w-20"
                      inputMode="numeric"
                      value={d.cap}
                      disabled={!isAdmin}
                      onChange={(e) => set({ cap: e.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <Input
                      aria-label={`${m.id} ${t('warmup')}`}
                      type="date"
                      className="w-40"
                      value={d.warmup}
                      disabled={!isAdmin}
                      onChange={(e) => set({ warmup: e.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      type="checkbox"
                      aria-label={`${m.id} ${t('paused')}`}
                      checked={d.paused}
                      disabled={!isAdmin}
                      onChange={(e) => set({ paused: e.target.checked })}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <Input
                      aria-label={`${m.id} ${t('pausedReason')}`}
                      value={d.reason}
                      disabled={!isAdmin || !d.paused}
                      onChange={(e) => set({ reason: e.target.value })}
                    />
                  </td>
                  <td className="py-2">
                    {isAdmin ? (
                      <Button
                        variant="outline"
                        disabled={!drafts[m.id] || !valid || save.isPending}
                        onClick={() =>
                          save.mutate({
                            id: m.id,
                            dailyNewContactCap: cap,
                            paused: d.paused,
                            pausedReason: d.paused ? d.reason.trim() || null : null,
                            warmupStartedAt: d.warmup ? new Date(`${d.warmup}T00:00:00Z`) : null,
                          })
                        }
                      >
                        {t('save')}
                      </Button>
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
