'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Input, Label, StageBadge } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { Chips } from './chips';
import { formatWhen } from './format';

export function ThreadPane({ leadId }: { leadId: string }) {
  const t = useTranslations('Inbox');
  const common = useTranslations('Common');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const thread = useQuery(trpc.inbox.thread.queryOptions({ leadId }));
  const [dialog, setDialog] = useState<'consent' | 'meeting' | null>(null);
  const [phone, setPhone] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries();
  const reclassify = useMutation(
    trpc.inbox.reclassify.mutationOptions({
      onSuccess: () => {
        setNotice(t('reclassify.done'));
        void refresh();
      },
    }),
  );
  const consent = useMutation(
    trpc.inbox.recordConsent.mutationOptions({
      onSuccess: () => {
        setDialog(null);
        setError(null);
        void refresh();
      },
      onError: (e) =>
        setError(e.data?.code === 'BAD_REQUEST' ? t('consent.invalid') : t('consent.error')),
    }),
  );
  const meeting = useMutation(
    trpc.inbox.markMeeting.mutationOptions({
      onSuccess: () => {
        setDialog(null);
        setError(null);
        void refresh();
      },
      onError: () => setError(t('meeting.error')),
    }),
  );

  if (thread.isPending) return <p role="status">{t('loading')}</p>;
  if (!thread.data) return null;
  const d = thread.data;
  const inbound = d.messages.filter((m) => m.direction === 'in');
  const latest = inbound[inbound.length - 1];
  const wantsWhatsapp = inbound.some((m) => m.classification?.wants_whatsapp);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">{d.companyLabel}</h2>
          <StageBadge stage={d.stage} label={common(`stage.${d.stage}`)} />
        </div>
        <Link className="text-sm underline" href={`/leads/${d.leadId}`}>
          {t('thread.viewLead')}
        </Link>
      </header>

      {inbound.some((m) => m.nonEnglish) ? (
        <p role="note" className="rounded-md border border-violet-300 bg-violet-50 p-3 text-sm">
          {t('nonEnglishBanner')}
        </p>
      ) : null}

      <ol className="flex flex-col gap-3">
        {d.messages.map((m) => (
          <li key={m.id} className="rounded-md border bg-white p-3">
            <div className="flex justify-between text-xs text-slate-500">
              <span>{m.direction === 'in' ? t('thread.inbound') : t('thread.outbound')}</span>
              <span>{formatWhen(m.at, d.country)}</span>
            </div>
            <div className="mt-1 font-medium">{m.subject ?? t('noSubject')}</div>
            {/* Untrusted inbound text: rendered as text only, never as HTML, no remote content. */}
            <pre className="mt-2 font-sans text-sm break-words whitespace-pre-wrap">
              {m.bodyText}
            </pre>
            {m.direction === 'in' ? (
              <div className="mt-2 flex flex-col gap-2">
                {m.classification ? (
                  <Chips
                    intent={m.classification.intent}
                    sentiment={m.classification.sentiment}
                    asks={m.classification.asks}
                    objections={m.classification.objections}
                    nonEnglish={m.nonEnglish}
                    isBounce={m.isBounce}
                    isAutoReply={m.isAutoReply}
                  />
                ) : (
                  <span className="text-xs text-slate-500">{t('thread.unclassified')}</span>
                )}
                {m.suggestedDraft ? (
                  <Link
                    className="text-sm underline"
                    href={`/approvals?draft=${m.suggestedDraft.id}`}
                  >
                    {t('draft.review')} ({t(`draft.status.${m.suggestedDraft.status}`)})
                  </Link>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        {wantsWhatsapp ? (
          d.consentRecorded ? (
            <span className="text-sm">{t('consent.recorded')}</span>
          ) : (
            <>
              <span className="text-sm">{t('consent.requested')}</span>
              <Button variant="outline" onClick={() => setDialog('consent')}>
                {t('consent.open')}
              </Button>
            </>
          )
        ) : null}
        <Button variant="outline" onClick={() => setDialog('meeting')}>
          {t('meeting.open')}
        </Button>
        {latest ? (
          <Button
            variant="outline"
            disabled={reclassify.isPending}
            onClick={() => reclassify.mutate({ messageId: latest.id })}
          >
            {t('reclassify.action')}
          </Button>
        ) : null}
      </div>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}

      {dialog === 'consent' && latest ? (
        <form
          role="dialog"
          aria-label={t('consent.title')}
          className="flex flex-col gap-2 rounded-md border bg-white p-3"
          onSubmit={(e) => {
            e.preventDefault();
            consent.mutate({ leadId, phone, evidenceMessageId: latest.id });
          }}
        >
          <p className="text-sm">{t('consent.help')}</p>
          <Label htmlFor="consent-phone">{t('consent.phone')}</Label>
          <Input
            id="consent-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={consent.isPending}>
              {t('consent.submit')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDialog(null);
                setError(null);
              }}
            >
              {t('consent.cancel')}
            </Button>
          </div>
        </form>
      ) : null}

      {dialog === 'meeting' ? (
        <form
          role="dialog"
          aria-label={t('meeting.open')}
          className="flex flex-col gap-2 rounded-md border bg-white p-3"
          onSubmit={(e) => {
            e.preventDefault();
            meeting.mutate({ leadId, startsAt: new Date(startsAt) });
          }}
        >
          <Label htmlFor="meeting-at">{t('meeting.startsAt')}</Label>
          <Input
            id="meeting-at"
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            required
          />
          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={meeting.isPending}>
              {t('meeting.submit')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDialog(null);
                setError(null);
              }}
            >
              {t('meeting.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
