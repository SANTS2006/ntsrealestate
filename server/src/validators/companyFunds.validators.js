import { z } from 'zod';
import { paginationQuery, uuidParam } from './common.validators.js';

export const saveConnectionSchema = z.object({
  body: z.object({
    spaceId: z.string().trim().min(5).max(64),
    financialAccountId: z.string().trim().min(5).max(100),
    accessToken: z.string().trim().min(10).max(250).optional(),
    webhookSecret: z.string().trim().max(256).optional(),
  }).strict(),
});
export const requestFundsWithdrawalSchema = z.object({
  body: z.object({
    amount: z.coerce.number().positive('Enter an amount greater than zero.').max(1_000_000_000),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
    destination: z.object({ type: z.enum(['bank', 'momo', 'wallet']), providerId: z.string().max(20), accountNumber: z.string().max(60).optional(), phoneNumber: z.string().max(30).optional(), walletId: z.string().max(80).optional() }).strict(),
    password: z.string().min(1, 'Enter your password to confirm.').max(200),
    confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm the withdrawal.' }) }),
  }).strict(),
});
export const listFundsWithdrawalsSchema = z.object({ query: z.object({ ...paginationQuery }) });
export const fundsWithdrawalIdSchema = z.object({ params: z.object(uuidParam('id')) });
export const companyWebhookSchema = z.object({ params: z.object(uuidParam('organizationId')) });
