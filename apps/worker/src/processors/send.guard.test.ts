import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Hard rule 1: every email goes out through the send worker, and its Mailer.send() call
// comes on the line right after assertSendable().
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const MAILER_SEND = /mailers?\.(get\([^)]*\)!?\.)?send\(|mailer\.send\(/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.next' || name.startsWith('.'))
      continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts'))
      out.push(p);
  }
  return out;
}

/** apps/**\/src/**\/*.ts and packages/**\/src/**\/*.ts, tests excluded. */
function scanned(): string[] {
  const files: string[] = [];
  for (const top of ['apps', 'packages']) {
    for (const pkg of readdirSync(join(ROOT, top))) {
      const src = join(ROOT, top, pkg, 'src');
      try {
        if (statSync(src).isDirectory()) sourceFiles(src, files);
      } catch {
        // no src folder
      }
    }
  }
  return files;
}

describe('send guard', () => {
  it('scans the app and package sources', () => {
    const files = scanned().map((f) => relative(ROOT, f).split(sep).join('/'));
    expect(files).toContain('apps/worker/src/processors/send.ts');
    expect(files).toContain('packages/integrations/src/mail/fake-mailer.ts');
    expect(files.some((f) => f.endsWith('.test.ts'))).toBe(false);
  });

  it('only the send worker calls Mailer.send, on the line after assertSendable', () => {
    const hits: { file: string; line: number }[] = [];
    for (const f of scanned()) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (MAILER_SEND.test(l))
          hits.push({ file: relative(ROOT, f).split(sep).join('/'), line: i });
      });
    }
    expect(hits.map((h) => h.file)).toEqual(['apps/worker/src/processors/send.ts']);
    const lines = readFileSync(join(ROOT, 'apps/worker/src/processors/send.ts'), 'utf8').split(
      '\n',
    );
    const at = hits[0]!.line;
    expect(lines[at]).toContain('mailer.send(');
    expect(lines[at - 1]).toMatch(/\bassertSendable\(/);
  });
});
