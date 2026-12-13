/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 15 implements this */
import type { OutboundEmail } from '@leadgen/core/mail';
import { NotImplementedError } from '../not-implemented';

/** nodemailer MailComposer; plain text only (hard rule 9). */
export async function buildMime(e: OutboundEmail, o: { messageId: string }): Promise<Buffer> {
  throw new NotImplementedError('buildMime');
}

/** <uuid@sending-domain> */
export function newMessageId(fromAddress: string): string {
  throw new NotImplementedError('newMessageId');
}
