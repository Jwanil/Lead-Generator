'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  GoogleAttribution,
  GradeBadge,
  Input,
  Label,
} from '@leadgen/ui';
import { DRAFT_KINDS, REJECTION_REASONS, type DraftKind } from '@leadgen/core/domain';
import { useTRPC } from '@/lib/trpc/client';
import { useLiveInvalidate } from '@/lib/live-updates';
import type { AppRouter } from '@/server/trpc/root';
import type { inferRouterOutputs } from '@trpc/server';
import { errorText, problemTexts } from './error-text';

type Item = inferRouterOutputs<AppRouter>['approvals']['list'][number];

const KINDS = DRAFT_KINDS;
const COUNTRIES = ['IN', 'US'];

/** The same count as wordCount in @leadgen/core/drafting. */
function wordCount(text: string): number {
  const s = text.trim();
  return s === '' ? 0 : s.split(/\s+/).length;
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

type Status = { tone: 'ok' | 'error'; text: string } | null;

function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p
      role={status.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-md px-3 py-2 text-sm',
        status.tone === 'error' ? 'bg-red-50 text-red-800' : 'bg-green-50 text-green-800',
      )}
    >
      {status.text}
    </p>
  );
}

export function ApprovalsQueue({
  canReview,
  wordLimits,
}: {
  canReview: boolean;
  wordLimits: Record<DraftKind, number>;
}) {
  const t = useTranslations('Approvals');
  const common = useTranslations('Common');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<DraftKind | ''>('');
  const [country, setCountry] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [status, setStatus] = useState<Status>(null);

  const list = useQuery(
    trpc.approvals.list.queryOptions({
      ...(kind ? { kind } : {}),
      ...(country ? { country } : {}),
    }),
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: trpc.approvals.pathKey() });
  useLiveInvalidate((e) => e.type.startsWith('draft.'));

  const items = list.data ?? [];
  const selected = items.find((i) => i.draftId === selectedId) ?? items[0] ?? null;
  const checkedIds = checked.filter((id) =>
    items.some((i) => i.draftId === id && i.kind === 'follow_up'),
  );

  const batch = useMutation(
    trpc.approvals.batchApproveFollowUps.mutationOptions({
      onSuccess: (r) => {
        setChecked([]);
        setStatus({ tone: 'ok', text: t('actions.batchApproved', { count: r.approved }) });
      },
      onError: (err) => setStatus({ tone: 'error', text: errorText(t, err) }),
      onSettled: refresh,
    }),
  );

  const kindLabel = (i: { kind: DraftKind; followUpNumber: number | null }) =>
    i.kind === 'follow_up'
      ? i.followUpNumber
        ? t('kind.follow_up', { number: i.followUpNumber })
        : t('kind.follow_up_plain')
      : t(`kind.${i.kind}`);

  return (
    <div className="flex flex-col gap-4">
      {!canReview ? <p className="text-sm text-slate-600">{t('readOnly')}</p> : null}
      <StatusLine status={status} />
      <div className="grid gap-4 xl:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)_minmax(0,2fr)]">
        <section aria-labelledby="approvals-queue-title" className="flex flex-col gap-3">
          <h2 id="approvals-queue-title" className="sr-only">
            {t('queue.label')}
          </h2>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="sr-only">{t('filters.label')}</legend>
            <div className="flex flex-col gap-1">
              <Label htmlFor="approvals-kind">{t('filters.kind')}</Label>
              <select
                id="approvals-kind"
                className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
                value={kind}
                onChange={(e) => setKind(e.target.value as DraftKind | '')}
              >
                <option value="">{t('filters.all')}</option>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k === 'follow_up' ? t('kind.follow_up_plain') : t(`kind.${k}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="approvals-country">{t('filters.country')}</Label>
              <select
                id="approvals-country"
                className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
              >
                <option value="">{t('filters.all')}</option>
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </fieldset>
          <p className="text-sm text-slate-600">{t('queue.count', { count: items.length })}</p>
          {list.isPending ? <p className="text-sm text-slate-600">{t('loading')}</p> : null}
          {list.isError ? (
            <p role="alert" className="text-sm text-red-700">
              {t('loadError')}
            </p>
          ) : null}
          {list.isSuccess && items.length === 0 ? (
            <p className="text-sm text-slate-600">{t('queue.empty')}</p>
          ) : null}
          <ul aria-label={t('queue.label')} className="flex flex-col gap-2">
            {items.map((i) => {
              const active = selected?.draftId === i.draftId;
              return (
                <li
                  key={i.draftId}
                  data-testid="approval-item"
                  className={cn(
                    'flex items-start gap-2 rounded-md border p-3',
                    active ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white',
                  )}
                >
                  {canReview && i.kind === 'follow_up' ? (
                    <input
                      type="checkbox"
                      className="mt-1"
                      aria-label={t('queue.select', { company: i.companyLabel })}
                      checked={checkedIds.includes(i.draftId)}
                      onChange={(e) =>
                        setChecked((c) =>
                          e.target.checked ? [...c, i.draftId] : c.filter((id) => id !== i.draftId),
                        )
                      }
                    />
                  ) : null}
                  <button
                    type="button"
                    aria-pressed={active}
                    className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left text-sm"
                    onClick={() => {
                      setSelectedId(i.draftId);
                      setStatus(null);
                    }}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="truncate font-medium">{i.companyLabel}</span>
                      {i.grade ? (
                        <GradeBadge grade={i.grade} label={common(`grade.${i.grade}`)} />
                      ) : (
                        <span className="text-xs text-slate-500">{t('queue.noGrade')}</span>
                      )}
                    </span>
                    <span className="text-slate-600">
                      {kindLabel(i)} · {i.country}
                    </span>
                    <span className="text-xs text-slate-500">
                      {t('queue.age', { age: format.relativeTime(i.createdAt, now) })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {items.some((i) => i.companyLabelSource === 'places') ? (
            <GoogleAttribution label={common('attribution')} />
          ) : null}
          {canReview && items.some((i) => i.kind === 'follow_up') ? (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-slate-600">
                {t('actions.selectedCount', { count: checkedIds.length })}
              </p>
              <Button
                disabled={checkedIds.length === 0 || batch.isPending}
                onClick={() => batch.mutate({ draftIds: checkedIds })}
              >
                {t('actions.approveSelected')}
              </Button>
            </div>
          ) : null}
        </section>

        {selected ? (
          <DraftPanel
            key={`${selected.draftId}:${selected.updatedAt.getTime()}`}
            item={selected}
            canReview={canReview}
            wordLimit={wordLimits[selected.kind]}
            kindLabel={kindLabel(selected)}
            onStatus={setStatus}
            onDone={() => {
              setSelectedId(null);
              void refresh();
            }}
          />
        ) : (
          <p className="text-sm text-slate-600 xl:col-span-2">{t('editor.selectPrompt')}</p>
        )}
      </div>
    </div>
  );
}

function DraftPanel({
  item,
  canReview,
  wordLimit,
  kindLabel,
  onStatus,
  onDone,
}: {
  item: Item;
  canReview: boolean;
  wordLimit: number;
  kindLabel: string;
  onStatus: (s: Status) => void;
  onDone: () => void;
}) {
  const t = useTranslations('Approvals');
  const common = useTranslations('Common');
  const format = useFormatter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const [reason, setReason] = useState<(typeof REJECTION_REASONS)[number]>('tone');
  const [note, setNote] = useState('');

  const words = wordCount(body);
  const original = {
    subject: item.originalSubject ?? item.subject,
    body: item.originalBody ?? item.body,
  };
  const changed = subject !== original.subject || body !== original.body;
  const dirty = subject !== item.subject || body !== item.body;

  const debounced = useDebounced({ subject, body }, 400);
  const preview = useQuery({
    ...trpc.approvals.preview.queryOptions({
      draftId: item.draftId,
      subject: debounced.subject,
      body: debounced.body,
    }),
    placeholderData: keepPreviousData,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: trpc.approvals.pathKey() });
  const fail = (err: Parameters<typeof errorText>[1]) => {
    onStatus({ tone: 'error', text: errorText(t, err) });
    if (err.data?.code === 'CONFLICT' || err.data?.code === 'NOT_FOUND') void refresh();
  };
  const save = useMutation(
    trpc.approvals.edit.mutationOptions({
      onSuccess: () => {
        onStatus({ tone: 'ok', text: t('editor.saved') });
        void refresh();
      },
      onError: fail,
    }),
  );
  const approve = useMutation(
    trpc.approvals.approve.mutationOptions({
      onSuccess: () => {
        onStatus({ tone: 'ok', text: t('actions.approved') });
        onDone();
      },
      onError: fail,
    }),
  );
  const reject = useMutation(
    trpc.approvals.reject.mutationOptions({
      onSuccess: () => {
        onStatus({ tone: 'ok', text: t('actions.rejected') });
        onDone();
      },
      onError: fail,
    }),
  );
  const busy = save.isPending || approve.isPending || reject.isPending;
  const citedTexts = new Set(item.evidence?.facts.map((f) => f.text) ?? []);
  const shot = item.screenshotKey?.replace(/^screenshots\//, '') ?? null;

  return (
    <>
      <section aria-labelledby="approvals-editor-title" className="flex flex-col gap-3">
        <Card>
          <CardHeader>
            <CardTitle id="approvals-editor-title">
              {item.companyLabel} · {kindLabel}
            </CardTitle>
            {item.companyLabelSource === 'places' ? (
              <GoogleAttribution label={common('attribution')} />
            ) : null}
            <p className="text-sm text-slate-600">
              {t('editor.to')}: {item.contactEmail} · {item.country}
            </p>
            {item.model && item.promptVersion ? (
              <p className="text-xs text-slate-500">
                {t('editor.provenance', { model: item.model, promptVersion: item.promptVersion })}
              </p>
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {changed ? (
              <p
                data-testid="changed-marker"
                className="self-start rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900"
              >
                {t('editor.changed')}
              </p>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor="approval-subject">{t('editor.subject')}</Label>
              <Input
                id="approval-subject"
                value={subject}
                readOnly={!canReview}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="approval-body">{t('editor.body')}</Label>
              <textarea
                id="approval-body"
                rows={12}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm"
                value={body}
                readOnly={!canReview}
                onChange={(e) => setBody(e.target.value)}
              />
              <p
                className={cn('text-xs', words > wordLimit ? 'text-red-700' : 'text-slate-600')}
                aria-live="polite"
              >
                {t('editor.words', { count: words, limit: wordLimit })}
                {words > wordLimit ? ` · ${t('editor.overLimit')}` : ''}
              </p>
            </div>
            {canReview ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => approve.mutate({ draftId: item.draftId, subject, body })}
                  disabled={busy}
                >
                  {approve.isPending ? t('actions.approving') : t('actions.approve')}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !dirty}
                  onClick={() => save.mutate({ draftId: item.draftId, subject, body })}
                >
                  {t('editor.save')}
                </Button>
                {changed ? (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setSubject(original.subject);
                      setBody(original.body);
                    }}
                  >
                    {t('editor.restore')}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {canReview ? (
              <form
                className="flex flex-col gap-2 border-t border-slate-200 pt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  reject.mutate({
                    draftId: item.draftId,
                    reason,
                    note: note.trim() ? note.trim() : null,
                  });
                }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor="approval-reason">{t('actions.reason')}</Label>
                  <select
                    id="approval-reason"
                    className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
                    value={reason}
                    onChange={(e) =>
                      setReason(e.target.value as (typeof REJECTION_REASONS)[number])
                    }
                  >
                    {REJECTION_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {t(`reasons.${r}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="approval-note">{t('actions.note')}</Label>
                  <Input
                    id="approval-note"
                    value={note}
                    maxLength={2000}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
                <Button type="submit" variant="outline" disabled={busy} className="self-start">
                  {reject.isPending ? t('actions.rejecting') : t('actions.reject')}
                </Button>
              </form>
            ) : null}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="approvals-evidence-title" className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle id="approvals-evidence-title">{t('evidence.title')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {item.evidence ? (
              <>
                {item.evidence.facts.length ? (
                  <div>
                    <h3 className="mb-1 font-medium">{t('evidence.facts')}</h3>
                    <ul className="flex flex-col gap-1" data-testid="cited-facts">
                      {item.evidence.facts.map((f) => (
                        <li key={f.id}>
                          <mark className="rounded bg-yellow-100 px-1">
                            {f.id}: {f.text}
                          </mark>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {item.evidence.needs.length ? (
                  <div>
                    <h3 className="mb-1 font-medium">{t('evidence.needs')}</h3>
                    <ul className="flex flex-col gap-1">
                      {item.evidence.needs.map((n, idx) => (
                        <li key={idx} className={cn(citedTexts.has(n.evidence) && 'font-medium')}>
                          {n.service}: {n.evidence}{' '}
                          <span className="text-xs text-slate-500">
                            {t('evidence.confidence', {
                              value: format.number(n.confidence, { style: 'percent' }),
                            })}
                          </span>
                          {citedTexts.has(n.evidence) ? (
                            <span className="ml-1 rounded bg-yellow-100 px-1 text-xs">
                              {t('evidence.cited')}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-slate-600">{t('evidence.noEvidence')}</p>
            )}
            {shot ? (
              <figure>
                <figcaption className="mb-1 font-medium">{t('evidence.screenshot')}</figcaption>
                {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-checked route; no optimisation */}
                <img
                  src={`/api/screenshots/${shot}`}
                  alt={t('evidence.screenshotAlt', { company: item.companyLabel })}
                  className="max-h-48 rounded border border-slate-200 object-cover object-top"
                  loading="lazy"
                />
              </figure>
            ) : null}
            {item.replyingTo ? (
              <div>
                <h3 className="mb-1 font-medium">{t('evidence.replyingTo')}</h3>
                <p className="text-xs text-slate-500">
                  {t('evidence.receivedAt', {
                    at: format.dateTime(item.replyingTo.at, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }),
                  })}
                </p>
                <blockquote className="mt-1 border-l-4 border-slate-300 pl-3 whitespace-pre-wrap text-slate-700">
                  {item.replyingTo.text}
                </blockquote>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('preview.title')}</CardTitle>
            <p className="text-sm text-slate-600">{t('preview.hint')}</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm" data-testid="email-preview">
            {preview.data?.noContact ? (
              <p role="alert" className="text-red-700">
                {t('preview.noContact')}
              </p>
            ) : null}
            {preview.data && !preview.data.noContact && !preview.data.composed ? (
              <p role="alert" className="text-red-700">
                {t('preview.unavailable')}
              </p>
            ) : null}
            {preview.data?.composed ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="text-slate-500">{t('preview.from')}</dt>
                <dd>{preview.data.from}</dd>
                <dt className="text-slate-500">{t('preview.to')}</dt>
                <dd>{preview.data.to}</dd>
                <dt className="text-slate-500">{t('preview.subject')}</dt>
                <dd>{preview.data.composed.subject}</dd>
                <dt className="text-slate-500">{t('preview.header')}</dt>
                <dd className="break-all">{preview.data.composed.headers['List-Unsubscribe']}</dd>
              </dl>
            ) : null}
            {preview.data?.composed ? (
              <pre className="rounded-md bg-slate-50 p-3 font-mono text-xs whitespace-pre-wrap">
                {preview.data.composed.text}
              </pre>
            ) : null}
            {preview.data && preview.data.warnings.length ? (
              <div role="status" className="rounded-md bg-amber-50 p-3 text-amber-900">
                <p className="font-medium">{t('preview.warnings')}</p>
                <ul className="list-disc pl-5">
                  {problemTexts(t, preview.data.warnings.join(',')).map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.data && !preview.data.noContact && preview.data.warnings.length === 0 ? (
              <p className="text-green-800">{t('preview.noWarnings')}</p>
            ) : null}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
