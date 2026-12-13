'use client';

import { useTranslations } from 'next-intl';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';

const chip = 'inline-flex items-center rounded-full border px-2 py-0.5 text-xs';

export function Chips({
  intent,
  sentiment,
  asks,
  objections,
  nonEnglish,
  isBounce,
  isAutoReply,
}: {
  intent: string | null;
  sentiment: string | null;
  asks: { price: boolean; timeline: boolean; scope: boolean } | null;
  objections?: ClassifyReplyOutput['objections'];
  nonEnglish: boolean;
  isBounce: boolean;
  isAutoReply: boolean;
}) {
  const t = useTranslations('Inbox');
  return (
    <ul className="flex flex-wrap gap-1" aria-label={t('intent.other')}>
      {intent ? (
        <li className={`${chip} bg-slate-900 text-white`}>{t(`intent.${intent as 'other'}`)}</li>
      ) : null}
      {sentiment ? <li className={chip}>{t(`sentiment.${sentiment as 'neutral'}`)}</li> : null}
      {asks
        ? (['price', 'timeline', 'scope'] as const)
            .filter((k) => asks[k])
            .map((k) => (
              <li key={k} className={`${chip} bg-sky-50`}>
                {t(`asks.${k}`)}
              </li>
            ))
        : null}
      {(objections ?? []).map((o) => (
        <li key={o} className={`${chip} bg-amber-50`}>
          {t('objections.label')}: {t(`objections.${o}`)}
        </li>
      ))}
      {nonEnglish ? <li className={`${chip} bg-violet-50`}>{t('nonEnglishBadge')}</li> : null}
      {isBounce ? <li className={`${chip} bg-red-50`}>{t('bounce')}</li> : null}
      {isAutoReply ? <li className={`${chip} bg-slate-100`}>{t('autoReply')}</li> : null}
    </ul>
  );
}
