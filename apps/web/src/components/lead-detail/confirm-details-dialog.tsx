'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Input, Label } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';

export function ConfirmDetailsDialog(props: {
  leadId: string;
  name: string;
  phoneE164: string | null;
  addressText: string | null;
  phoneVisible: boolean;
}) {
  const t = useTranslations('LeadDetail.confirm');
  const trpc = useTRPC();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(props.name);
  const [phone, setPhone] = useState(props.phoneE164 ?? '');
  const [address, setAddress] = useState(props.addressText ?? '');
  const [checked, setChecked] = useState(false);
  const m = useMutation(trpc.leadDetail.confirmDetails.mutationOptions());
  const common = useTranslations('LeadDetail.company');

  return (
    <>
      <Button variant="outline" onClick={() => ref.current?.showModal()}>
        {common('confirm')}
      </Button>
      <dialog
        ref={ref}
        aria-labelledby="confirm-details-title"
        className="m-auto w-full max-w-md rounded-lg border border-slate-200 p-6 shadow-lg backdrop:bg-black/30"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!checked) return;
            const dialog = ref.current;
            // Send only what the user changed; a hidden phone is never sent.
            const nextName = name.trim();
            const nextPhone = phone.trim() || null;
            const nextAddress = address.trim() || null;
            m.mutate(
              {
                leadId: props.leadId,
                name: nextName !== props.name ? nextName : undefined,
                phoneE164:
                  props.phoneVisible && nextPhone !== props.phoneE164 ? nextPhone : undefined,
                addressText: nextAddress !== props.addressText ? nextAddress : undefined,
                confirmed: true,
              },
              {
                onSuccess: () => {
                  dialog?.close();
                  router.refresh();
                },
              },
            );
          }}
        >
          <h2 id="confirm-details-title" className="text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-sm text-slate-600">{t('description')}</p>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cd-name">{t('name')}</Label>
            <Input id="cd-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          {props.phoneVisible ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="cd-phone">{t('phone')}</Label>
              <Input id="cd-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
          ) : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="cd-address">{t('address')}</Label>
            <Input id="cd-address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5"
            />
            <span>{t('checkbox')}</span>
          </label>
          {m.isError ? (
            <p role="alert" className="text-sm text-red-700">
              {t('error')}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => ref.current?.close()}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={!checked || m.isPending}>
              {t('submit')}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
