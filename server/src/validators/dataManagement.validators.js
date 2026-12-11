import { z } from 'zod';
import { paginationQuery, uuidParam } from './common.validators.js';

const moduleKey = z.string().regex(/^[a-z]{3,20}$/);
const reason = z.string().trim().min(3, 'Give a reason.').max(300);

export const listRecordsSchema = z.object({
  params: z.object({ module: moduleKey }),
  query: z.object({ ...paginationQuery, organizationId: z.string().uuid().optional(), archived: z.enum(['true', 'false']).optional() }),
});
export const recordIdSchema = z.object({ params: z.object({ module: moduleKey, ...uuidParam('id') }) });
export const updateRecordSchema = z.object({
  params: z.object({ module: moduleKey, ...uuidParam('id') }),
  body: z.object({ changes: z.record(z.string().max(40), z.union([z.string().max(3000), z.null()])).refine((c) => Object.keys(c).length > 0, 'Change at least one field.'), reason }).strict(),
});
export const archiveRecordSchema = z.object({ params: z.object({ module: moduleKey, ...uuidParam('id') }), body: z.object({ reason }).strict() });
export const listRemovalsSchema = z.object({ query: z.object({ ...paginationQuery }) });
