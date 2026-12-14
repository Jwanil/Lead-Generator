// The export request as the route validates it; the button uses the same lists.
import { z } from 'zod';
import { GRADES, LEAD_STAGES, NEED_SERVICES } from '@leadgen/core/domain';
import { EXPORT_COLUMN_KEYS, EXPORT_FORMATS } from '@leadgen/core/export';

export const exportFiltersSchema = z.object({
  country: z.array(z.string().regex(/^[A-Z]{2}$/)).optional(),
  grade: z.array(z.enum(GRADES)).optional(),
  stage: z.array(z.enum(LEAD_STAGES)).optional(),
  service: z.array(z.enum(NEED_SERVICES)).optional(),
  city: z.array(z.string().max(120)).optional(),
  campaignId: z.array(z.uuid()).optional(),
  q: z.string().max(200).optional(),
  minConversion: z.number().min(0).max(100).optional(),
});

export const exportRequestSchema = z.object({
  page: z.enum(['overview', 'leads', 'lead', 'campaign', 'compliance']),
  format: z.enum(EXPORT_FORMATS),
  filters: exportFiltersSchema.default({}),
  sort: z
    .object({
      key: z.enum(['conversion', 'fit', 'grade', 'updatedAt', 'createdAt', 'name']),
      dir: z.enum(['asc', 'desc']),
    })
    .default({ key: 'conversion', dir: 'desc' }),
  columns: z.array(z.enum(EXPORT_COLUMN_KEYS)).min(1).max(EXPORT_COLUMN_KEYS.length),
  leadId: z.uuid().optional(),
  campaignId: z.uuid().optional(),
  crmPreset: z.enum(['hubspot', 'zoho', 'pipedrive']).optional(),
  password: z.string().min(8).max(200).nullish(),
});
