import { readdirSync, readFileSync } from 'node:fs';
import type { Messages } from '../../src/i18n/messages';

const dir = new URL('../../messages/en/', import.meta.url);

/**
 * The same message files the app renders (one per namespace), so copy edits never break an
 * e2e test: look text up here instead of hard-coding it.
 */
export function loadMessages(): Messages {
  const out: Record<string, unknown> = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    out[f.replace(/\.json$/, '')] = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  }
  return out as Messages;
}

export const messages = loadMessages();
