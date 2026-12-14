import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportLog } from '@leadgen/db';
import { resetData } from '@leadgen/db/testing';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { createExportCleanupHandler } from './export-cleanup';

let deps: TestWorkerDeps;
beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterEach(() => deps.close());

const daysAgo = (n: number) => new Date(deps.now().getTime() - n * 86_400_000);
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
async function addExport(name: string, ageDays: number, write = true) {
  const filePath = join(deps.dataDir, 'exports', name);
  if (write) {
    await mkdir(join(deps.dataDir, 'exports'), { recursive: true });
    await writeFile(filePath, 'a,b');
  }
  const [row] = await deps.db
    .insert(exportLog)
    .values({ format: 'csv', rowCount: 1, at: daysAgo(ageDays), filePath })
    .returning();
  return { id: row!.id, filePath };
}
const deletedAt = async (id: string) =>
  (await deps.db.select().from(exportLog).where(eq(exportLog.id, id)))[0]!.deletedAt;
const run = () => runJob(createExportCleanupHandler(deps), 'export-cleanup', {});

describe('export cleanup', () => {
  it('deletes a 31-day-old file and sets deleted_at; keeps a 29-day-old one', async () => {
    const old = await addExport('old.csv', 31);
    const fresh = await addExport('fresh.csv', 29);
    await run();
    expect(await exists(old.filePath)).toBe(false);
    expect(await deletedAt(old.id)).toEqual(deps.now());
    expect(await exists(fresh.filePath)).toBe(true);
    expect(await deletedAt(fresh.id)).toBeNull();
  });

  it('still sets deleted_at when the file is already gone (ENOENT)', async () => {
    const gone = await addExport('gone.csv', 45, false);
    await run();
    expect(await deletedAt(gone.id)).toEqual(deps.now());
  });

  it('never deletes a file outside the data dir', async () => {
    const outside = join(deps.dataDir, '..', `outside-${Date.now()}.csv`);
    await writeFile(outside, 'x');
    const [row] = await deps.db
      .insert(exportLog)
      .values({ format: 'csv', rowCount: 1, at: daysAgo(40), filePath: outside })
      .returning();
    await run();
    expect(await exists(outside)).toBe(true);
    expect(await deletedAt(row!.id)).toBeNull();
  });
});
