'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Input, Label } from '@leadgen/ui';

export function TagInput({
  id,
  label,
  value,
  onChange,
  max,
}: {
  id: string;
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  max: number;
}) {
  const t = useTranslations('Campaigns.form');
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v) && value.length < max) onChange([...value, v]);
    setDraft('');
  };
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          placeholder={t('tagHint')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button variant="outline" onClick={add}>
          {t('addTag')}
        </Button>
      </div>
      <ul className="flex flex-wrap gap-1">
        {value.map((tag) => (
          <li
            key={tag}
            className="flex items-center gap-1 rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs"
          >
            {tag}
            <button
              type="button"
              aria-label={t('removeTag', { tag })}
              className="text-slate-500 hover:text-slate-900"
              onClick={() => onChange(value.filter((x) => x !== tag))}
            >
              x
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
