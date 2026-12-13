'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { TRPCClientError } from '@trpc/client';
import { useTranslations } from 'next-intl';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { safeHref } from './format';

const STAGE_EVENTS = [
  'meeting_booked',
  'proposal_sent',
  'mark_won',
  'mark_lost',
  'not_interested',
  'disqualify',
  'reopen',
] as const;
type StageEventName = (typeof STAGE_EVENTS)[number];

export function ActionsPanel({
  leadId,
  canEdit,
  groundingOn,
  nextActionDate,
}: {
  leadId: string;
  canEdit: boolean;
  groundingOn: boolean;
  /** YYYY-MM-DD in the company's time zone, or '' */
  nextActionDate: string;
}) {
  const t = useTranslations('LeadDetail.actions');
  const trpc = useTRPC();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [date, setDate] = useState(nextActionDate);
  const [event, setEvent] = useState<StageEventName | ''>('');
  const [question, setQuestion] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const fail = (err: unknown) => {
    const wrong = err instanceof TRPCClientError && err.message === 'wrong_stage';
    setMessage({ ok: false, text: wrong ? t('errors.wrong_stage') : t('errors.generic') });
  };
  const ok = (text: string) => () => {
    setMessage({ ok: true, text });
    router.refresh();
  };

  const addNote = useMutation(
    trpc.leadDetail.addNote.mutationOptions({
      onSuccess: () => {
        setNote('');
        ok(t('done'))();
      },
      onError: fail,
    }),
  );
  const setNext = useMutation(
    trpc.leadDetail.setNextAction.mutationOptions({ onSuccess: ok(t('done')), onError: fail }),
  );
  const stage = useMutation(
    trpc.leadDetail.stageAction.mutationOptions({
      onSuccess: () => {
        setEvent('');
        ok(t('done'))();
      },
      onError: fail,
    }),
  );
  const draftEmail = useMutation(
    trpc.leadDetail.draftEmail.mutationOptions({ onSuccess: ok(t('drafted')), onError: fail }),
  );
  const rescore = useMutation(
    trpc.leadDetail.rescore.mutationOptions({ onSuccess: ok(t('rescored')), onError: fail }),
  );
  const ask = useMutation(trpc.leadDetail.askGrounding.mutationOptions({ onError: fail }));

  if (!canEdit) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-slate-600">{t('viewerNote')}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => draftEmail.mutate({ leadId })} disabled={draftEmail.isPending}>
            {t('draftEmail')}
          </Button>
          <Button
            variant="outline"
            onClick={() => rescore.mutate({ leadId })}
            disabled={rescore.isPending}
          >
            {t('rescore')}
          </Button>
        </div>
        {message ? (
          <p
            role={message.ok ? 'status' : 'alert'}
            className={message.ok ? 'text-sm text-green-800' : 'text-sm text-red-700'}
          >
            {message.text}
          </p>
        ) : null}

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim()) addNote.mutate({ leadId, text: note.trim() });
          }}
        >
          <Label htmlFor="ld-note">{t('note')}</Label>
          <textarea
            id="ld-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('notePlaceholder')}
            rows={3}
            maxLength={5000}
            className="rounded-md border border-slate-300 p-2 text-sm"
          />
          <div>
            <Button type="submit" disabled={!note.trim() || addNote.isPending}>
              {t('addNote')}
            </Button>
          </div>
        </form>

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setNext.mutate({ leadId, at: date ? new Date(`${date}T09:00:00`) : null });
          }}
        >
          <Label htmlFor="ld-next">{t('nextAction')}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="ld-next"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-44"
            />
            <Button type="submit" variant="outline" disabled={setNext.isPending}>
              {t('saveNextAction')}
            </Button>
            <Button
              variant="ghost"
              disabled={setNext.isPending}
              onClick={() => {
                setDate('');
                setNext.mutate({ leadId, at: null });
              }}
            >
              {t('clearNextAction')}
            </Button>
          </div>
        </form>

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (event) stage.mutate({ leadId, event });
          }}
        >
          <Label htmlFor="ld-stage">{t('stage')}</Label>
          <div className="flex flex-wrap gap-2">
            <select
              id="ld-stage"
              value={event}
              onChange={(e) => setEvent(e.target.value as StageEventName | '')}
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
            >
              <option value="">{t('stagePlaceholder')}</option>
              {STAGE_EVENTS.map((s) => (
                <option key={s} value={s}>
                  {t(`stageEvent.${s}`)}
                </option>
              ))}
            </select>
            <Button type="submit" variant="outline" disabled={!event || stage.isPending}>
              {t('stageApply')}
            </Button>
          </div>
        </form>

        {groundingOn ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (question.trim().length >= 3) ask.mutate({ leadId, question: question.trim() });
            }}
          >
            <Label htmlFor="ld-ask">{t('askGoogle')}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="ld-ask"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={t('askQuestion')}
                maxLength={500}
                className="min-w-0 flex-1"
              />
              <Button type="submit" variant="outline" disabled={ask.isPending}>
                {ask.isPending ? t('asking') : t('ask')}
              </Button>
            </div>
            {ask.data ? (
              <div className="flex flex-col gap-2 rounded border border-slate-200 p-3 text-sm">
                <p className="whitespace-pre-wrap break-words">{ask.data.answer}</p>
                {ask.data.sources.length ? (
                  <div>
                    <p className="font-medium">{t('sources')}</p>
                    <ul>
                      {ask.data.sources.map((s) => {
                        const href = safeHref(s.url);
                        return (
                          <li key={s.url}>
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-700 underline"
                              >
                                {s.title || s.url}
                              </a>
                            ) : (
                              s.title || s.url
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
                {ask.data.searchEntryPointHtml ? (
                  // Google's search suggestions, required by the grounding display rules. The
                  // markup comes from a third party, so it runs in a sandbox with no scripts.
                  <iframe
                    title={t('askGoogle')}
                    sandbox=""
                    srcDoc={ask.data.searchEntryPointHtml}
                    className="h-16 w-full border-0"
                  />
                ) : null}
                <p className="text-xs text-slate-500">{t('answerNote')}</p>
              </div>
            ) : null}
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
