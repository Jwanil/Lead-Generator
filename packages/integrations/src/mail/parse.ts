/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 16 implements this */
import type { InboundEmail } from '@leadgen/core/mail';
import { NotImplementedError } from '../not-implemented';

/** mailparser simpleParser */
export async function parseRawEmail(
  raw: Buffer,
  ids: { providerMsgId: string; threadId: string | null },
): Promise<InboundEmail> {
  throw new NotImplementedError('parseRawEmail');
}
