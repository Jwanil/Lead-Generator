'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, cn } from '@leadgen/ui';
import { useLiveInvalidate } from '@/lib/live-updates';
import { useTRPC } from '@/lib/trpc/client';
import { InboxList } from './inbox-list';
import { ThreadPane } from './thread-pane';

const FILTERS = ['needs_action', 'positive', 'non_english', 'all'] as const;
const COUNTRIES = ['all', 'IN', 'US'] as const;
type Filter = (typeof FILTERS)[number];
type CountryChoice = (typeof COUNTRIES)[number];

export function InboxView() {
  const t = useTranslations('Inbox');
  const trpc = useTRPC();
  const [filter, setFilter] = useState<Filter>('needs_action');
  const [country, setCountry] = useState<CountryChoice>('all');
  const [leadId, setLeadId] = useState<string | null>(null);
  useLiveInvalidate();

  const q = useInfiniteQuery(
    trpc.inbox.list.infiniteQueryOptions(
      { filter, ...(country === 'all' ? {} : { country }), limit: 30 },
      { getNextPageParam: (last) => last.nextCursor ?? undefined },
    ),
  );
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <section aria-label={t('title')} className="flex flex-col gap-3">
        <div role="tablist" aria-label={t('filters.label')} className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'rounded-md border px-3 py-1 text-sm',
                filter === f ? 'bg-slate-900 text-white' : 'bg-white hover:bg-slate-50',
              )}
            >
              {t(`filters.${f}`)}
            </button>
          ))}
        </div>
        <select
          aria-label={t('country.label')}
          value={country}
          onChange={(e) => setCountry(e.target.value as CountryChoice)}
          className="h-9 rounded-md border bg-white px-2 text-sm"
        >
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {t(`country.${c}`)}
            </option>
          ))}
        </select>
        {q.isPending ? (
          <p role="status" className="text-sm text-slate-500">
            {t('loading')}
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-slate-500">{t('empty')}</p>
        ) : (
          <InboxList items={items} selectedLeadId={leadId} onSelect={setLeadId} />
        )}
        {q.hasNextPage ? (
          <Button variant="outline" onClick={() => void q.fetchNextPage()}>
            {t('loadMore')}
          </Button>
        ) : null}
      </section>
      <section aria-label={t('thread.title')}>
        {leadId ? (
          <ThreadPane leadId={leadId} />
        ) : (
          <p className="text-sm text-slate-500">{t('selectPrompt')}</p>
        )}
      </section>
    </div>
  );
}
