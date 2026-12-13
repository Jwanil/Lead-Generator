// @leadgen/core/compliance: the send gate, recipient-time windows, holidays and footers.
export * from './types';
export {
  approvalHash,
  assertSendable,
  checkSendable,
  isDeceptiveSubject,
  NotSendableError,
} from './gate';
export { composeOutbound, renderFooter, UNSUBSCRIBE_LINE } from './footers';
export { nationalHolidays } from './holidays';
export {
  addBusinessDays,
  isValidTimeZone,
  isWithinSendWindow,
  localParts,
  nextSendWindowStart,
  parseWindow,
  zonedTimeToUtc,
} from './window';
