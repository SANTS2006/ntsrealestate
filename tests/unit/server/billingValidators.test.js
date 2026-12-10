import { describe, it, expect } from 'vitest';
import { recordPaymentSchema } from '../../../server/src/validators/billing.validators.js';

const id = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
const parse = (body) => recordPaymentSchema.safeParse({ params: { id }, body });

describe('record-payment validation', () => {
  const ok = { amount: 100, currency: 'sle', method: 'bank_transfer', reference: 'TX-1001' };
  it('accepts a valid payment and normalises the currency', () => {
    const r = parse(ok);
    expect(r.success).toBe(true);
    expect(r.data.body.currency).toBe('SLE');
  });
  it('needs a reference unless the payment was cash', () => {
    expect(parse({ ...ok, reference: undefined }).success).toBe(false);
    expect(parse({ ...ok, method: 'cash', reference: undefined }).success).toBe(true);
  });
  it('rejects zero or negative amounts, future dates and unknown fields', () => {
    expect(parse({ ...ok, amount: 0 }).success).toBe(false);
    expect(parse({ ...ok, amount: -5 }).success).toBe(false);
    expect(parse({ ...ok, receivedAt: new Date(Date.now() + 5 * 86400000).toISOString() }).success).toBe(false);
    expect(parse({ ...ok, status: 'paid' }).success).toBe(false);
  });
});
