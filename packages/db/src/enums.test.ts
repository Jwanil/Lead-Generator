import { describe, expect, it } from 'vitest';
import {
  CONTACT_STATUSES,
  DRAFT_KINDS,
  DRAFT_STATUSES,
  FIELD_SOURCES,
  LEAD_STAGES,
  NEED_SERVICES,
  REJECTION_REASONS,
  ROLES,
  SUPPRESSION_REASONS,
} from '@leadgen/core/domain';
import {
  contactStatus,
  draftKind,
  draftStatus,
  fieldSource,
  leadStage,
  needService,
  rejectionReason,
  suppressionReason,
  userRole,
} from './schema';

// The core domain arrays must match the pgEnums exactly (same values, same order).
describe('core domain constants match the pgEnums', () => {
  it.each([
    ['LEAD_STAGES', LEAD_STAGES, leadStage.enumValues],
    ['NEED_SERVICES', NEED_SERVICES, needService.enumValues],
    ['DRAFT_KINDS', DRAFT_KINDS, draftKind.enumValues],
    ['DRAFT_STATUSES', DRAFT_STATUSES, draftStatus.enumValues],
    ['CONTACT_STATUSES', CONTACT_STATUSES, contactStatus.enumValues],
    ['SUPPRESSION_REASONS', SUPPRESSION_REASONS, suppressionReason.enumValues],
    ['FIELD_SOURCES', FIELD_SOURCES, fieldSource.enumValues],
    ['REJECTION_REASONS', REJECTION_REASONS, rejectionReason.enumValues],
    ['ROLES', ROLES, userRole.enumValues],
  ] as const)('%s', (_name, core, db) => {
    expect([...core]).toEqual([...db]);
  });

  it('DRAFT_STATUSES includes sending', () => {
    expect(DRAFT_STATUSES).toContain('sending');
  });
});
