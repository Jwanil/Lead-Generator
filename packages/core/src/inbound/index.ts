/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 7 implements these */
// Task 2 stub. Task 7 replaces the bodies, not the signatures.
import type { InboundEmail } from '../mail';

export function stripQuoted(text: string): string {
  throw new Error('not implemented: stripQuoted');
}

export function detectUnsubscribe(
  e: Pick<InboundEmail, 'to' | 'subject' | 'text'>,
  unsubscribeAddress: string,
): boolean {
  throw new Error('not implemented: detectUnsubscribe');
}

export function detectBounce(e: InboundEmail): { hard: boolean; recipient: string | null } | null {
  throw new Error('not implemented: detectBounce');
}

export function detectAutoReply(e: InboundEmail): boolean {
  throw new Error('not implemented: detectAutoReply');
}

export function detectComplaint(e: InboundEmail): boolean {
  throw new Error('not implemented: detectComplaint');
}

/** In-Reply-To + References, angle brackets stripped */
export function threadKeys(e: InboundEmail): { threadId: string | null; rfcIds: string[] } {
  throw new Error('not implemented: threadKeys');
}
