'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { ConfirmDialog } from './confirm-dialog';

export function KillSwitch({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations('Compliance.killSwitch');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const status = useQuery(trpc.compliance.killSwitch.queryOptions());
  const set = useMutation(
    trpc.compliance.setKillSwitch.mutationOptions({
      onSuccess: async () => {
        setConfirming(false);
        await qc.invalidateQueries(trpc.compliance.killSwitch.queryFilter());
      },
    }),
  );
  const engaged = status.data?.engaged ?? false;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4">
        <p
          role="status"
          className={cn('text-xl font-semibold', engaged ? 'text-red-700' : 'text-emerald-700')}
        >
          {status.data ? (engaged ? t('stateOn') : t('stateOff')) : ''}
        </p>
        {isAdmin && status.data ? (
          <Button
            className={cn('h-12 px-8 text-base', engaged && 'bg-emerald-700 hover:bg-emerald-800')}
            onClick={() => setConfirming(true)}
          >
            {engaged ? t('release') : t('engage')}
          </Button>
        ) : null}
      </CardContent>
      <ConfirmDialog
        open={confirming}
        title={engaged ? t('confirmReleaseTitle') : t('confirmEngageTitle')}
        body={engaged ? t('confirmReleaseBody') : t('confirmEngageBody')}
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        pending={set.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => set.mutate({ engaged: !engaged })}
      />
    </Card>
  );
}
