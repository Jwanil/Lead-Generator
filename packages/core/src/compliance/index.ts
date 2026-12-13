/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 6 implements these */
// Task 2 stub. Task 6 replaces the bodies, not the signatures.
import type { DraftKind } from '../domain';
import type {
  BlockReason,
  CompanyDetails,
  ComposedEmail,
  CountryPolicyView,
  SendableResult,
  SendContext,
} from './types';

export * from './types';

export class NotSendableError extends Error {
  constructor(
    readonly reasons: BlockReason[],
    readonly retryAt: Date | null,
  ) {
    super(`Not sendable: ${reasons.join(', ')}`);
    this.name = 'NotSendableError';
  }
}

export function checkSendable(ctx: SendContext): SendableResult {
  throw new Error('not implemented: checkSendable');
}

/** throws NotSendableError; the ONLY gate before Mailer.send */
export function assertSendable(ctx: SendContext): void {
  throw new Error('not implemented: assertSendable');
}

/** sha256 hex of `${subject}\n\n${body}` */
export function approvalHash(subject: string, body: string): string {
  throw new Error('not implemented: approvalHash');
}

export const UNSUBSCRIBE_LINE = "Reply 'unsubscribe' and we will not contact you again.";

/** null when a required detail is missing */
export function renderFooter(
  templateKey: string,
  v: {
    companyDetails: CompanyDetails;
    privacyNoticeUrl: string | null;
    contactEmail: string;
    sourceUrl: string | null;
  },
): string | null {
  throw new Error('not implemented: renderFooter');
}

export function composeOutbound(a: {
  subject: string;
  body: string;
  policy: CountryPolicyView;
  companyDetails: CompanyDetails;
  mailbox: { unsubscribeAddress: string };
  contactEmail: string;
  sourceUrl: string | null;
}): ComposedEmail | null {
  throw new Error('not implemented: composeOutbound');
}

export function localParts(
  at: Date,
  timeZone: string,
): { isoDate: string; isoWeekday: 1 | 2 | 3 | 4 | 5 | 6 | 7; minutes: number } {
  throw new Error('not implemented: localParts');
}

export function zonedTimeToUtc(isoDate: string, minutes: number, timeZone: string): Date {
  throw new Error('not implemented: zonedTimeToUtc');
}

/** "10:00-18:00"; "00:00-24:00" allowed */
export function parseWindow(w: string): { startMin: number; endMin: number } {
  throw new Error('not implemented: parseWindow');
}

export function isWithinSendWindow(
  at: Date,
  tz: string,
  sendDays: number[],
  window: string,
  holidays: ReadonlySet<string>,
): boolean {
  throw new Error('not implemented: isWithinSendWindow');
}

/** searches 21 days */
export function nextSendWindowStart(
  at: Date,
  tz: string,
  sendDays: number[],
  window: string,
  holidays: ReadonlySet<string>,
): Date | null {
  throw new Error('not implemented: nextSendWindowStart');
}

export function addBusinessDays(
  from: Date,
  n: number,
  tz: string,
  sendDays: number[],
  holidays: ReadonlySet<string>,
): Date {
  throw new Error('not implemented: addBusinessDays');
}

export function nationalHolidays(country: string, year: number): { date: string; name: string }[] {
  throw new Error('not implemented: nationalHolidays');
}

export function isDeceptiveSubject(subject: string, kind: DraftKind): boolean {
  throw new Error('not implemented: isDeceptiveSubject');
}
