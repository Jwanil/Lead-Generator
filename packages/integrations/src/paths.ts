import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Walks up from `start` to the directory holding pnpm-workspace.yaml. */
export function findRepoRoot(start = dirname(fileURLToPath(import.meta.url))): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`pnpm-workspace.yaml not found above ${start}`);
    dir = parent;
  }
}

/**
 * Resolves DATA_DIR. Relative values (including the default `./data`) are
 * resolved against the repo root, not the cwd, so that apps started from
 * `apps/*` via pnpm filters still write to `<repo-root>/data`.
 */
export function resolveDataDir(value = process.env.DATA_DIR || './data'): string {
  return isAbsolute(value) ? value : resolve(findRepoRoot(), value);
}
