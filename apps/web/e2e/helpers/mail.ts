import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FakeInboxFile, FakeOutboxFile } from '@leadgen/integrations/mail';
import { E2E_DATA_DIR } from '../constants';

/** Puts a message where FakeMailboxPoller finds it: `<DATA_DIR>/fake-inbox/<mailboxId>/<id>.json`. */
export function dropInbound(mailboxId: string, msg: FakeInboxFile): void {
  const dir = join(E2E_DATA_DIR, 'fake-inbox', mailboxId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${msg.id}.json`), JSON.stringify(msg, null, 2));
}

/** Everything FakeMailer wrote for `mailboxId`, oldest first (file names start with a timestamp). */
export function readOutbox(mailboxId: string): FakeOutboxFile[] {
  const dir = join(E2E_DATA_DIR, 'fake-outbox', mailboxId);
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  return files.sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as FakeOutboxFile);
}
