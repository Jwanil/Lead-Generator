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
  cn,
} from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { ConfirmDialog } from './confirm-dialog';
import { marketDate } from './dates';

type Pending = { kind: 'erase' | 'reject'; id: string } | null;

function download(fileName: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function DataRequests({ isAdmin, canCreate }: { isAdmin: boolean; canCreate: boolean }) {
  const t = useTranslations('Compliance.requests');
  const common = useTranslations('Compliance.common');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const list = useQuery(trpc.compliance.requests.queryOptions());
  const refresh = () => qc.invalidateQueries(trpc.compliance.requests.queryFilter());
  const [pending, setPending] = useState<Pending>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [notice, setNotice] = useState<{ text: string; confirmation?: string } | null>(null);
  const [form, setForm] = useState({
    kind: 'access' as 'access' | 'erasure' | 'grievance',
    email: '',
    domain: '',
    country: 'IN',
    details: '',
  });

  const create = useMutation(
    trpc.compliance.createRequest.mutationOptions({
      onSuccess: async () => {
        setForm({ ...form, email: '', domain: '', details: '' });
        await refresh();
      },
    }),
  );
  const access = useMutation(
    trpc.compliance.completeAccess.mutationOptions({
      onSuccess: async (r) => {
        download(r.fileName, r.json);
        setNotice({ text: t('accessDone', { count: r.rowCount }) });
        await refresh();
      },
    }),
  );
  const erase = useMutation(
    trpc.compliance.completeErasure.mutationOptions({
      onSuccess: async (r) => {
        setPending(null);
        setNotice({
          text: t('erasureDone', { contacts: r.contactsDeleted, companies: r.companiesDeleted }),
          confirmation: r.confirmationText,
        });
        await qc.invalidateQueries(trpc.compliance.suppressions.queryFilter());
        await refresh();
      },
    }),
  );
  const reject = useMutation(
    trpc.compliance.rejectRequest.mutationOptions({
      onSuccess: async () => {
        setPending(null);
        setRejectReason('');
        await refresh();
      },
    }),
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate({
      kind: form.kind,
      email: form.email.trim() || undefined,
      domain: form.domain.trim() || undefined,
      country: form.country,
      details: form.details.trim() || undefined,
    });
  }

  const [now] = useState(() => Date.now());
  const failed = access.isError || erase.isError || reject.isError || create.isError;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {notice ? (
          <div
            role="status"
            className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm"
          >
            <p>{notice.text}</p>
            {notice.confirmation ? (
              <>
                <p className="mt-2 font-medium">{t('confirmationLabel')}</p>
                <p className="mt-1 whitespace-pre-wrap">{notice.confirmation}</p>
              </>
            ) : null}
          </div>
        ) : null}
        {failed ? (
          <p role="alert" className="text-sm text-red-700">
            {common('error')}
          </p>
        ) : null}
        {list.data && list.data.length === 0 ? (
          <p className="text-sm text-slate-600">{t('empty')}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="py-2 pr-4">{t('kind')}</th>
                <th className="py-2 pr-4">{t('subject')}</th>
                <th className="py-2 pr-4">{t('country')}</th>
                <th className="py-2 pr-4">{t('received')}</th>
                <th className="py-2 pr-4">{t('due')}</th>
                <th className="py-2 pr-4">{t('status')}</th>
                <th className="py-2">{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.map((r) => {
                const overdue = r.status === 'open' && r.dueAt != null && r.dueAt.getTime() < now;
                return (
                  <tr
                    key={r.id}
                    data-overdue={overdue || undefined}
                    className={cn('border-b border-slate-100', overdue && 'bg-red-50')}
                  >
                    <td className="py-2 pr-4">{t(`kinds.${r.kind}`)}</td>
                    <td className="py-2 pr-4">{r.email ?? r.domain}</td>
                    <td className="py-2 pr-4">{r.country}</td>
                    <td className="py-2 pr-4">{marketDate(r.receivedAt, r.country)}</td>
                    <td className={cn('py-2 pr-4', overdue && 'font-semibold text-red-700')}>
                      {r.dueAt ? marketDate(r.dueAt, r.country) : ''}
                      {overdue ? ` (${t('overdue')})` : ''}
                    </td>
                    <td className="py-2 pr-4">{t(`statuses.${r.status}`)}</td>
                    <td className="flex flex-wrap gap-2 py-2">
                      {isAdmin && r.status === 'open' ? (
                        <>
                          {r.kind === 'access' ? (
                            <Button
                              variant="outline"
                              disabled={access.isPending}
                              onClick={() => access.mutate({ id: r.id })}
                            >
                              {t('completeAccess')}
                            </Button>
                          ) : null}
                          {r.kind === 'erasure' ? (
                            <Button
                              variant="outline"
                              onClick={() => setPending({ kind: 'erase', id: r.id })}
                            >
                              {t('completeErasure')}
                            </Button>
                          ) : null}
                          <Button
                            variant="outline"
                            onClick={() => setPending({ kind: 'reject', id: r.id })}
                          >
                            {t('reject')}
                          </Button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {canCreate ? (
          <form onSubmit={submit} className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="font-medium">{t('addTitle')}</h3>
            <div className="grid max-w-3xl gap-3 sm:grid-cols-4">
              <div>
                <Label htmlFor="req-kind">{t('kindLabel')}</Label>
                <select
                  id="req-kind"
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm"
                  value={form.kind}
                  onChange={(e) => setForm({ ...form, kind: e.target.value as typeof form.kind })}
                >
                  {(['access', 'erasure', 'grievance'] as const).map((k) => (
                    <option key={k} value={k}>
                      {t(`kinds.${k}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="req-email">{t('emailLabel')}</Label>
                <Input
                  id="req-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="req-domain">{t('domainLabel')}</Label>
                <Input
                  id="req-domain"
                  value={form.domain}
                  onChange={(e) => setForm({ ...form, domain: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="req-country">{t('country')}</Label>
                <Input
                  id="req-country"
                  maxLength={2}
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value.toUpperCase() })}
                />
              </div>
            </div>
            <div className="max-w-3xl">
              <Label htmlFor="req-details">{t('details')}</Label>
              <Input
                id="req-details"
                value={form.details}
                onChange={(e) => setForm({ ...form, details: e.target.value })}
              />
            </div>
            <Button
              type="submit"
              disabled={
                create.isPending ||
                form.country.length !== 2 ||
                (!form.email.trim() && !form.domain.trim())
              }
            >
              {t('create')}
            </Button>
          </form>
        ) : null}
      </CardContent>
      <ConfirmDialog
        open={pending?.kind === 'erase'}
        title={t('confirmErasureTitle')}
        body={t('confirmErasureBody')}
        confirmLabel={t('confirmErasure')}
        cancelLabel={t('cancel')}
        pending={erase.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && erase.mutate({ id: pending.id })}
      />
      <ConfirmDialog
        open={pending?.kind === 'reject'}
        title={t('reject')}
        body={t('rejectReason')}
        confirmLabel={t('confirmReject')}
        cancelLabel={t('cancel')}
        pending={reject.isPending || !rejectReason.trim()}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && reject.mutate({ id: pending.id, reason: rejectReason })}
      >
        <Input
          aria-label={t('rejectReason')}
          className="mt-3"
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
        />
      </ConfirmDialog>
    </Card>
  );
}
