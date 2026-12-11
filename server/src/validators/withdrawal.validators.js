import { z } from 'zod';
import { paginationQuery, uuidParam } from './common.validators.js';

export const requestWithdrawalSchema = z.object({
  body: z.object({
    amount: z.coerce.number().positive('Enter an amount greater than zero.').max(1_000_000_000),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
    destination: z.object({ type: z.enum(['bank', 'momo', 'wallet']), providerId: z.string().max(20), accountNumber: z.string().max(60).optional(), phoneNumber: z.string().max(30).optional(), walletId: z.string().max(80).optional() }).strict(),
    password: z.string().min(1, 'Enter your password to confirm.').max(200),
    confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm the withdrawal.' }) }),
  }).strict(),
});
export const listWithdrawalsSchema = z.object({ query: z.object({ ...paginationQuery }) });
export const withdrawalIdSchema = z.object({ params: z.object(uuidParam('id')) });
