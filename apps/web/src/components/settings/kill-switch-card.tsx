'use client';

import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

export type KillSwitchView = { engaged: boolean; state: 'on' | 'off' | 'missing' | 'invalid' };

/** Shows the state the send gate uses (a missing or invalid row is engaged) with one click to change it. */
export function KillSwitchCard({ status, isAdmin }: { status: KillSwitchView; isAdmin: boolean }) {
  const t = useTranslations('Settings.killSwitch');
  const trpc = useTRPC();
  const router = useRouter();
  const m = useMutation(
    trpc.settings.setKillSwitch.mutationOptions({ onSuccess: () => router.refresh() }),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p
          role="status"
          className={`inline-block rounded px-2 py-1 text-sm font-medium ${
            status.engaged ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800'
          }`}
        >
          {t(status.state)}
        </p>
        <div>
          {isAdmin ? (
            <Button
              variant={status.engaged ? 'primary' : 'outline'}
              disabled={m.isPending}
              onClick={() => m.mutate({ engaged: !status.engaged })}
            >
              {status.engaged ? t('turnOff') : t('engage')}
            </Button>
          ) : (
            <p className="text-sm text-slate-600">{t('readOnly')}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
