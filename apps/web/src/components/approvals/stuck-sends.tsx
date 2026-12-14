'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  GoogleAttribution,
} from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { errorText } from './error-text';

/**
 * Admin-only: drafts the send worker left in `sending` because it could not tell whether the
 * email was delivered. The admin checks the Sent folder, then marks it sent (nothing is sent)
 * or returns it to approved (the worker retries with the same Message-ID).
 */
export function StuckSends() {
  const t = useTranslations('Approvals');
  const common = useTranslations('Common');
  const format = useFormatter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const stuck = useQuery(trpc.approvals.stuckSends.queryOptions());
  const resolve = useMutation(
    trpc.approvals.resolveStuckSend.mutationOptions({
      onSuccess: (_r, v) =>
        setStatus({
          tone: 'ok',
          text: v.outcome === 'mark_sent' ? t('stuck.markedSent') : t('stuck.returned'),
        }),
      onError: (err) => setStatus({ tone: 'error', text: errorText(t, err) }),
      onSettled: () => queryClient.invalidateQueries({ queryKey: trpc.approvals.pathKey() }),
    }),
  );

  return (
    <section aria-labelledby="stuck-sends-title" className="mb-6">
      <Card className="border-amber-300">
        <CardHeader>
          <CardTitle id="stuck-sends-title">{t('stuck.title')}</CardTitle>
          <CardDescription>{t('stuck.intro')}</CardDescription>
          <p className="text-sm font-medium text-amber-900">{t('stuck.hint')}</p>
        </CardHeader>
        <CardContent>
          {status ? (
            <p
              role={status.tone === 'error' ? 'alert' : 'status'}
              className={
                status.tone === 'error'
                  ? 'mb-3 text-sm text-red-700'
                  : 'mb-3 text-sm text-green-800'
              }
            >
              {status.text}
            </p>
          ) : null}
          {stuck.data && stuck.data.length === 0 ? (
            <p className="text-sm text-slate-600">{t('stuck.empty')}</p>
          ) : null}
          <ul className="flex flex-col gap-3">
            {stuck.data?.map((s) => (
              <li
                key={s.draftId}
                data-testid="stuck-send"
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 p-3"
              >
                <div className="text-sm">
                  <p className="font-medium">
                    {s.companyLabel} · {s.country} ·{' '}
                    {s.kind === 'follow_up' ? t('kind.follow_up_plain') : t(`kind.${s.kind}`)}
                  </p>
                  {s.nameSource === 'places' ? (
                    <GoogleAttribution label={common('attribution')} />
                  ) : null}
                  <p className="text-slate-600">
                    {s.contactEmail} ·{' '}
                    {t('stuck.since', {
                      at: format.dateTime(s.since, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }),
                    })}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    title={t('stuck.markSentHelp')}
                    disabled={resolve.isPending}
                    onClick={() => resolve.mutate({ draftId: s.draftId, outcome: 'mark_sent' })}
                  >
                    {t('stuck.markSent')}
                  </Button>
                  <Button
                    variant="outline"
                    title={t('stuck.retryHelp')}
                    disabled={resolve.isPending}
                    onClick={() =>
                      resolve.mutate({ draftId: s.draftId, outcome: 'return_to_approved' })
                    }
                  >
                    {t('stuck.retry')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}
