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
import { marketDate } from './dates';

// Insert-only: this component has no remove or edit control, by design.
export function SuppressionList({ canAdd }: { canAdd: boolean }) {
  const t = useTranslations('Compliance.suppressions');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [email, setEmail] = useState('');
  const [domain, setDomain] = useState('');
  const list = useQuery(trpc.compliance.suppressions.queryOptions({ q: q || undefined, page }));
  const add = useMutation(
    trpc.compliance.addSuppression.mutationOptions({
      onSuccess: async () => {
        setEmail('');
        setDomain('');
        await qc.invalidateQueries(trpc.compliance.suppressions.queryFilter());
      },
    }),
  );
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 50));

  function submit(e: FormEvent) {
    e.preventDefault();
    add.mutate({ email: email.trim() || undefined, domain: domain.trim() || undefined });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-sm">
          <Label htmlFor="suppression-search">{t('search')}</Label>
          <Input
            id="suppression-search"
            value={q}
            placeholder={t('searchPlaceholder')}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        </div>
        {list.data && list.data.rows.length === 0 ? (
          <p className="text-sm text-slate-600">{t('empty')}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="py-2 pr-4">{t('email')}</th>
                <th className="py-2 pr-4">{t('domain')}</th>
                <th className="py-2 pr-4">{t('reason')}</th>
                <th className="py-2">{t('added')}</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.rows.map((r, i) => (
                <tr
                  key={`${r.email}|${r.domain}|${r.reason}|${i}`}
                  className="border-b border-slate-100"
                >
                  <td className="py-2 pr-4">{r.email ?? ''}</td>
                  <td className="py-2 pr-4">{r.domain ?? ''}</td>
                  <td className="py-2 pr-4">{t(`reasons.${r.reason}`)}</td>
                  <td className="py-2">{marketDate(r.at, null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex items-center gap-3 text-sm">
          <span>{t('total', { count: total })}</span>
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('previous')}
          </Button>
          <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('next')}
          </Button>
        </div>
        {canAdd ? (
          <form onSubmit={submit} className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="font-medium">{t('addTitle')}</h3>
            <p className="text-sm text-slate-600">{t('addHint')}</p>
            <div className="grid max-w-xl gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="suppression-email">{t('addEmail')}</Label>
                <Input
                  id="suppression-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="suppression-domain">{t('addDomain')}</Label>
                <Input
                  id="suppression-domain"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" disabled={add.isPending || (!email.trim() && !domain.trim())}>
              {t('add')}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
