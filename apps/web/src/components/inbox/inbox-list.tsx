'use client';

import { useTranslations } from 'next-intl';
import { cn, GradeBadge } from '@leadgen/ui';
import type { InboxItem } from '@leadgen/db/repo/inbox';
import { Chips } from './chips';
import { formatWhen } from './format';

export function InboxList({
  items,
  selectedLeadId,
  onSelect,
}: {
  items: InboxItem[];
  selectedLeadId: string | null;
  onSelect: (leadId: string) => void;
}) {
  const t = useTranslations('Inbox');
  const common = useTranslations('Common');
  return (
    <ul className="flex flex-col gap-2">
      {items.map((i) => (
        <li key={i.messageId}>
          <button
            onClick={() => onSelect(i.leadId)}
            aria-current={selectedLeadId === i.leadId}
            className={cn(
              'w-full rounded-md border bg-white p-3 text-left hover:bg-slate-50',
              selectedLeadId === i.leadId && 'border-slate-900',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-medium">
                {i.grade ? <GradeBadge grade={i.grade} label={common(`grade.${i.grade}`)} /> : null}
                {i.companyLabel}
              </span>
              <span className="text-xs text-slate-500">{formatWhen(i.receivedAt, i.country)}</span>
            </div>
            <div className="mt-1 text-sm">{i.subject ?? t('noSubject')}</div>
            {/* Plain text only: inbound mail is untrusted. */}
            <p className="mt-1 line-clamp-2 text-sm text-slate-600">{i.snippet}</p>
            <div className="mt-2">
              <Chips
                intent={i.intent}
                sentiment={i.sentiment}
                asks={i.asks}
                nonEnglish={i.nonEnglish}
                isBounce={i.isBounce}
                isAutoReply={i.isAutoReply}
              />
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}
