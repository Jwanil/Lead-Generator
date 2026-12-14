'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Input, Label } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

/** Qualify, disqualify (with a reason) and queue drafts for the selected leads. */
export function BulkBar({
  ids,
  onDone,
  onClear,
}: {
  ids: string[];
  onDone: () => void;
  onClear: () => void;
}) {
  const t = useTranslations('Leads.bulk');
  const trpc = useTRPC();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const report = (parts: string[]) => {
    setFailed(false);
    setMessage(parts.join(' '));
    onDone();
  };
  const fail = () => {
    setFailed(true);
    setMessage(t('error'));
  };
  const skipped = (n: number) => (n > 0 ? t('skipped', { count: n }) : '');

  const qualify = useMutation(
    trpc.leads.bulkQualify.mutationOptions({
      onSuccess: (r) =>
        report([t('qualified', { count: r.changed }), skipped(r.skipped.length)].filter(Boolean)),
      onError: fail,
    }),
  );
  const disqualify = useMutation(
    trpc.leads.bulkDisqualify.mutationOptions({
      onSuccess: (r) => {
        setAsking(false);
        setReason('');
        report(
          [t('disqualified', { count: r.changed }), skipped(r.skipped.length)].filter(Boolean),
        );
      },
      onError: fail,
    }),
  );
  const drafts = useMutation(
    trpc.leads.queueDrafts.mutationOptions({
      onSuccess: (r) =>
        report(
          [t('queued', { count: r.queued.length }), skipped(r.skipped.length)].filter(Boolean),
        ),
      onError: fail,
    }),
  );
  const busy = qualify.isPending || disqualify.isPending || drafts.isPending;
  const has = ids.length > 0;

  return (
    <div
      role="group"
      aria-label={t('label')}
      className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-white px-3 py-2"
    >
      <span className="text-sm text-slate-700">{t('selected', { count: ids.length })}</span>
      <Button
        type="button"
        variant="outline"
        disabled={!has || busy}
        onClick={() => qualify.mutate({ ids })}
      >
        {t('qualify')}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={!has || busy}
        onClick={() => drafts.mutate({ ids })}
      >
        {t('queueDrafts')}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={!has || busy}
        onClick={() => setAsking((v) => !v)}
      >
        {t('disqualify')}
      </Button>
      {has ? (
        <Button type="button" variant="outline" onClick={onClear}>
          {t('clearSelection')}
        </Button>
      ) : null}
      {asking ? (
        <form
          className="flex w-full flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) disqualify.mutate({ ids, reason: reason.trim() });
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="bulk-reason">{t('reasonLabel')}</Label>
            <Input
              id="bulk-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('reasonPlaceholder')}
              className="w-72"
              required
            />
          </div>
          <Button type="submit" disabled={busy || !reason.trim()}>
            {t('confirmDisqualify')}
          </Button>
          <Button type="button" variant="outline" onClick={() => setAsking(false)}>
            {t('cancel')}
          </Button>
        </form>
      ) : null}
      <p role="status" className={failed ? 'text-sm text-red-700' : 'text-sm text-slate-700'}>
        {busy ? t('working') : message}
      </p>
    </div>
  );
}
