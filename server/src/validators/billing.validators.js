import { z } from 'zod';
import { paginationQuery, uuidParam } from './common.validators.js';

const id = z.object(uuidParam('id'));

export const listInvoicesSchema = z.object({
  query: z.object({ ...paginationQuery, status: z.enum(['open', 'paid', 'void']).optional(), organizationId: z.string().uuid().optional() }),
});
export const listPaymentsSchema = z.object({ query: z.object({ ...paginationQuery, organizationId: z.string().uuid().optional() }) });

export const analyticsSchema = z.object({
  query: z.object({ days: z.coerce.number().int().min(1).max(800).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }),
});

export const payInvoiceSchema = z.object({ params: id });

export const generateInvoiceSchema = z.object({ body: z.object({ organizationId: z.string().uuid() }).strict() });

export const recordPaymentSchema = z.object({
  params: id,
  body: z.object({
    amount: z.coerce.number().positive('Enter the amount received.').max(1_000_000_000).transform((n) => Math.round(n * 100) / 100),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
    method: z.enum(['cash', 'bank_transfer', 'card', 'mobile_money', 'cheque', 'other']),
    reference: z.string().trim().min(2).max(120).optional(),
    note: z.string().trim().max(500).optional(),
    receivedAt: z.coerce.date().max(new Date(Date.now() + 24 * 60 * 60 * 1000), 'The payment date can’t be in the future.').optional(),
  }).strict().refine((b) => b.method === 'cash' || b.reference, { message: 'Enter the transaction reference.', path: ['reference'] }),
});

export const voidInvoiceSchema = z.object({ params: id, body: z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(300) }).strict() });
export const reversePaymentSchema = voidInvoiceSchema;

const interval = z.enum(['monthly', 'annual']);
export const changePreviewSchema = z.object({ query: z.object({ planId: z.string().uuid(), interval }) });
export const changePlanSchema = z.object({ body: z.object({ planId: z.string().uuid(), interval, allowOverLimit: z.boolean().optional() }).strict() });
export const orgChangePreviewSchema = z.object({ params: id, query: z.object({ planId: z.string().uuid(), interval }) });
export const orgChangePlanSchema = z.object({ params: id, body: z.object({ planId: z.string().uuid(), interval, allowOverLimit: z.boolean().optional() }).strict() });
export const orgIdSchema = z.object({ params: id });
