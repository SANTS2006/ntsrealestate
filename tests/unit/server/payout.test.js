import { describe, it, expect } from 'vitest';
import { normalizeDestination, buildPayoutBody, maskDestination, mapPayoutStatus } from '../../../server/src/integrations/monime/payout.js';
import { roleCan } from '../../../server/src/constants/platformPermissions.js';
import { requestWithdrawalSchema } from '../../../server/src/validators/withdrawal.validators.js';

describe('payout destinations', () => {
  it('accepts the three documented shapes and tidies the numbers', () => {
    expect(normalizeDestination({ type: 'momo', providerId: 'm17', phoneNumber: '+232 (76) 000-111' })).toEqual({ type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' });
    expect(normalizeDestination({ type: 'bank', providerId: 'slb001', accountNumber: '1234 5678 90' })).toEqual({ type: 'bank', providerId: 'slb001', accountNumber: '1234567890' });
    expect(normalizeDestination({ type: 'wallet', providerId: 'dw001', walletId: 'wallet-77' })).toEqual({ type: 'wallet', providerId: 'dw001', walletId: 'wallet-77' });
  });
  it('rejects unknown providers, bad numbers and missing types', () => {
    expect(() => normalizeDestination({ type: 'momo', providerId: 'm99', phoneNumber: '+23276000111' })).toThrow(/mobile-money provider/);
    expect(() => normalizeDestination({ type: 'momo', providerId: 'm17', phoneNumber: 'abc' })).toThrow(/mobile number/);
    expect(() => normalizeDestination({ type: 'bank', providerId: 'slb001', accountNumber: '1' })).toThrow(/account number/);
    expect(() => normalizeDestination({ type: 'cash' })).toThrow(/Choose where/);
    expect(() => normalizeDestination(undefined)).toThrow();
  });
  it('builds the same request body every time, in minor units', () => {
    const w = { id: 'w-1', amount: '19.99', currency: 'SLE', destination: { type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' } };
    expect(JSON.stringify(buildPayoutBody(w))).toBe(JSON.stringify(buildPayoutBody({ ...w })));
    expect(buildPayoutBody(w)).toEqual({ amount: { currency: 'SLE', value: 1999 }, destination: { type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' }, metadata: { withdrawalId: 'w-1' } });
  });
  it('masks destinations and maps Monime statuses', () => {
    expect(maskDestination({ type: 'bank', providerId: 'slb001', accountNumber: '1234567890' })).toEqual({ type: 'bank', providerId: 'slb001', account: '••••7890' });
    expect(['pending', 'processing', 'completed', 'failed', 'weird'].map(mapPayoutStatus)).toEqual(['processing', 'processing', 'completed', 'failed', 'processing']);
  });
});

describe('withdrawal permissions and request validation', () => {
  it('only super administrators and finance can manage withdrawals', () => {
    expect(roleCan('super_admin', 'withdrawals:manage')).toBe(true);
    expect(roleCan('finance', 'withdrawals:manage')).toBe(true);
    expect(roleCan('admin', 'withdrawals:manage')).toBe(false);
    expect(roleCan('support', 'withdrawals:manage')).toBe(false);
  });
  it('requires an amount, a destination, the password and an explicit confirmation', () => {
    const ok = { amount: 10, currency: 'sle', destination: { type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' }, password: 'x', confirm: true };
    expect(requestWithdrawalSchema.safeParse({ body: ok }).success).toBe(true);
    expect(requestWithdrawalSchema.safeParse({ body: { ...ok, confirm: false } }).success).toBe(false);
    expect(requestWithdrawalSchema.safeParse({ body: { ...ok, password: '' } }).success).toBe(false);
    expect(requestWithdrawalSchema.safeParse({ body: { ...ok, amount: -5 } }).success).toBe(false);
    expect(requestWithdrawalSchema.safeParse({ body: { ...ok, amount: 5, extra: 1 } }).success).toBe(false);
  });
});
