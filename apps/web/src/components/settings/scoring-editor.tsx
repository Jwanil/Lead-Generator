'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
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
import { useTRPC, useTRPCClient } from '@/lib/trpc/client';

export interface ScoringVersionView {
  version: number;
  note: string | null;
  createdAt: string;
  isActive: boolean;
}

/** Version list, a JSON editor with inline validation errors, save as new version, activate. */
export function ScoringEditor({
  versions,
  activeVersion,
  initialConfig,
}: {
  versions: ScoringVersionView[];
  activeVersion: number;
  initialConfig: unknown;
}) {
  const t = useTranslations('Settings.scoring');
  const trpc = useTRPC();
  const client = useTRPCClient();
  const router = useRouter();
  const [text, setText] = useState(() => JSON.stringify(initialConfig, null, 2));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const save = useMutation(trpc.settings.saveScoringConfig.mutationOptions());
  const activate = useMutation(trpc.settings.activateScoringConfig.mutationOptions());

  async function load(version: number) {
    const row = await client.settings.scoringConfig.query({ version });
    setText(JSON.stringify(row.config, null, 2));
    setError(null);
  }

  function onSave() {
    setDone(null);
    if (!note.trim()) return setError(t('noteRequired'));
    let config: unknown;
    try {
      config = JSON.parse(text);
    } catch (err) {
      return setError(t('invalidJson', { message: (err as Error).message }));
    }
    setError(null);
    save.mutate(
      { config, note },
      {
        onSuccess: (r) => {
          setDone(t('saved', { version: r.version, count: r.rescored }));
          setNote('');
          router.refresh();
        },
        onError: (e) => setError(e.message),
      },
    );
  }

  function onActivate(version: number) {
    setDone(null);
    setError(null);
    activate.mutate(
      { version },
      {
        onSuccess: (r) => {
          setDone(t('activated', { version: r.version, count: r.rescored }));
          router.refresh();
        },
        onError: (e) => setError(e.message),
      },
    );
  }

  const rows: ScoringVersionView[] = [
    ...versions,
    { version: 0, note: t('defaults'), createdAt: '', isActive: activeVersion === 0 },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul aria-label={t('versions')} className="divide-y divide-slate-100 text-sm">
          {rows.map((v) => (
            <li key={v.version} className="flex items-center gap-3 py-2">
              <span className="w-24 font-medium">{t('version', { version: v.version })}</span>
              <span className="flex-1 text-slate-600">{v.note}</span>
              {v.isActive ? (
                <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-800">
                  {t('active')}
                </span>
              ) : (
                <Button
                  variant="outline"
                  disabled={activate.isPending}
                  onClick={() => onActivate(v.version)}
                >
                  {t('activate')}
                </Button>
              )}
              <Button variant="ghost" onClick={() => void load(v.version)}>
                {t('load')}
              </Button>
            </li>
          ))}
        </ul>
        <div className="space-y-1">
          <Label htmlFor="scoring-json">{t('editor')}</Label>
          <textarea
            id="scoring-json"
            className="h-80 w-full rounded-md border border-slate-300 p-2 font-mono text-xs"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="scoring-note">{t('note')}</Label>
          <Input
            id="scoring-note"
            value={note}
            placeholder={t('notePlaceholder')}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {error ? (
          <pre role="alert" className="whitespace-pre-wrap text-sm text-red-700">
            {error}
          </pre>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-emerald-800">
            {done}
          </p>
        ) : null}
        <Button disabled={save.isPending} onClick={onSave}>
          {t('save')}
        </Button>
      </CardContent>
    </Card>
  );
}
