import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { messages } from './messages';

const dir = new URL('../../messages/en/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('messages', () => {
  it('imports every messages/en/*.json file as its own namespace', () => {
    expect(Object.keys(messages).sort()).toEqual(files.map((f) => f.replace(/\.json$/, '')).sort());
  });

  it('maps each namespace to the content of its own file, so no two share one', () => {
    for (const f of files) {
      const ns = f.replace(/\.json$/, '') as keyof typeof messages;
      expect(messages[ns], f).toEqual(JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
    }
  });

  it('keeps the old single-file layout gone', () => {
    expect(readdirSync(new URL('..', dir))).not.toContain('en.json');
  });
});
