import { describe, it, expect } from 'vitest';
import {
  addDays, addMonths, periodEnd, effectivePrice, scheduledPrices, exceedsLimit, featureAllowed, canTransition, restrictiveChanges, featureDiff, isAccessBlocked, nextInvoicePeriod, PAYMENT_REACTIVATES, prorate, classifyChange,
} from '../../../server/src/services/subscription/planRules.js';
import { createPlanSchema, changePriceSchema } from '../../../server/src/validators/plan.validators.js';

const d = (s) => new Date(`${s}T00:00:00Z`);
const iso = (x) => x.toISOString().slice(0, 10);

describe('trial and billing dates', () => {
  it('ends a 14-day trial exactly 14 days later', () => {
    expect(iso(addDays(d('2026-12-10'), 14))).toBe('2026-12-24');
  });
  it('adds months without skipping short months', () => {
    expect(iso(addMonths(d('2026-01-31'), 1))).toBe('2026-02-28');
    expect(iso(addMonths(d('2028-01-31'), 1))).toBe('2028-02-29');
    expect(iso(periodEnd(d('2026-03-15'), 'annual'))).toBe('2027-03-15');
  });
});

describe('price versions', () => {
  const prices = [
    { interval: 'monthly', amount: 10, effectiveFrom: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' },
    { interval: 'monthly', amount: 15, effectiveFrom: '2026-06-01T00:00:00Z', createdAt: '2026-05-01T00:00:00Z' },
    { interval: 'monthly', amount: 20, effectiveFrom: '2027-01-01T00:00:00Z', createdAt: '2026-07-01T00:00:00Z' },
    { interval: 'annual', amount: 100, effectiveFrom: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' },
  ];
  it('uses the newest price that has taken effect, per interval', () => {
    expect(effectivePrice(prices, 'monthly', d('2026-03-01')).amount).toBe(10);
    expect(effectivePrice(prices, 'monthly', d('2026-09-01')).amount).toBe(15);
    expect(effectivePrice(prices, 'annual', d('2026-09-01')).amount).toBe(100);
  });
  it('treats future-dated prices as scheduled, not current', () => {
    expect(scheduledPrices(prices, d('2026-09-01')).map((p) => p.amount)).toEqual([20]);
    expect(effectivePrice(prices, 'annual', d('2025-01-01'))).toBeNull();
  });
});

describe('limits and features', () => {
  it('blocks only when the new total would pass the limit', () => {
    expect(exceedsLimit(2, 3, 1)).toBe(false);
    expect(exceedsLimit(3, 3, 1)).toBe(true);
    expect(exceedsLimit(5, 3, 0)).toBe(true);
    expect(exceedsLimit(999, null, 1)).toBe(false);
  });
  it('allows everything when there is no plan, and only listed features otherwise', () => {
    expect(featureAllowed(null, 'expenses')).toBe(true);
    expect(featureAllowed(['reports'], 'expenses')).toBe(false);
    expect(featureAllowed(['reports', 'expenses'], 'expenses')).toBe(true);
  });
  it('flags changes that could take something away from subscribers', () => {
    const before = { maxProperties: 5, maxUsers: null, features: ['reports', 'expenses'] };
    expect(restrictiveChanges(before, { ...before })).toEqual([]);
    expect(restrictiveChanges(before, { ...before, maxProperties: 10 })).toEqual([]);
    expect(restrictiveChanges(before, { ...before, maxProperties: 2, maxUsers: 5, features: ['reports'] })).toHaveLength(3);
  });
  it('diffs feature sets', () => {
    expect(featureDiff(['a', 'b'], ['b', 'c'])).toEqual({ added: ['c'], removed: ['a'] });
  });
});

describe('subscription status transitions', () => {
  it('allows the lifecycle and rejects nonsense', () => {
    expect(canTransition('trialing', 'active')).toBe(true);
    expect(canTransition('trialing', 'expired')).toBe(true);
    expect(canTransition('expired', 'active')).toBe(true);
    expect(canTransition('cancelled', 'trialing')).toBe(false);
    expect(canTransition('active', 'trialing')).toBe(false);
  });
});

describe('plan input validation', () => {
  const base = { code: 'Starter', name: 'Starter', prices: { monthly: 10 } };
  const parse = (body) => createPlanSchema.safeParse({ body });
  it('accepts a valid plan and normalises it', () => {
    const r = parse(base);
    expect(r.success).toBe(true);
    expect(r.data.body.code).toBe('starter');
    expect(r.data.body.currency).toBe('SLE');
    expect(r.data.body.trialDays).toBe(14);
  });
  it('rejects negative prices, bad limits, unknown features and missing prices', () => {
    expect(parse({ ...base, prices: { monthly: -1 } }).success).toBe(false);
    expect(parse({ ...base, prices: {} }).success).toBe(false);
    expect(parse({ ...base, maxUsers: 0 }).success).toBe(false);
    expect(parse({ ...base, features: ['nonsense'] }).success).toBe(false);
    expect(parse({ ...base, currency: 'leone' }).success).toBe(false);
  });
  it('requires a reason when changing a price', () => {
    const id = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
    expect(changePriceSchema.safeParse({ params: { id }, body: { interval: 'monthly', amount: 12, currency: 'SLE' } }).success).toBe(false);
    expect(changePriceSchema.safeParse({ params: { id }, body: { interval: 'monthly', amount: 12, currency: 'SLE', reason: 'Annual review' } }).success).toBe(true);
  });
});

describe('access gate', () => {
  const now = d('2026-12-20');
  it('never blocks trialing, active or unsubscribed companies', () => {
    expect(isAccessBlocked(null, now)).toBe(false);
    expect(isAccessBlocked({ status: 'trialing' }, now)).toBe(false);
    expect(isAccessBlocked({ status: 'active', currentPeriodEnd: d('2020-01-01') }, now)).toBe(false);
  });
  it('always blocks expired, suspended and cancelled companies', () => {
    for (const status of ['expired', 'suspended', 'cancelled']) expect(isAccessBlocked({ status }, now)).toBe(true);
  });
  it('blocks a past-due company only after the grace period', () => {
    expect(isAccessBlocked({ status: 'past_due', currentPeriodEnd: d('2026-12-19') }, now, 3)).toBe(false);
    expect(isAccessBlocked({ status: 'past_due', currentPeriodEnd: d('2026-12-10') }, now, 3)).toBe(true);
    expect(isAccessBlocked({ status: 'past_due', currentPeriodEnd: null }, now, 3)).toBe(true);
  });
});

describe('invoice periods', () => {
  it('first invoice starts when the trial ends and is due then', () => {
    const p = nextInvoicePeriod({ status: 'trialing', trialEndsAt: d('2026-12-24'), interval: 'monthly' }, d('2026-12-10'));
    expect([iso(p.periodStart), iso(p.periodEnd), iso(p.dueDate)]).toEqual(['2026-12-24', '2027-01-24', '2026-12-24']);
  });
  it('later invoices continue from the paid period, monthly or annual', () => {
    const m = nextInvoicePeriod({ status: 'active', currentPeriodEnd: d('2027-01-24'), interval: 'monthly' }, d('2027-01-20'));
    expect(iso(m.periodEnd)).toBe('2027-02-24');
    const a = nextInvoicePeriod({ status: 'active', currentPeriodEnd: d('2027-01-24'), interval: 'annual' }, d('2027-01-20'));
    expect(iso(a.periodEnd)).toBe('2028-01-24');
  });
  it('a payment reactivates lapsed companies but not manually suspended or cancelled ones', () => {
    expect(PAYMENT_REACTIVATES).toEqual(expect.arrayContaining(['trialing', 'past_due', 'expired']));
    expect(PAYMENT_REACTIVATES).not.toContain('suspended');
    expect(PAYMENT_REACTIVATES).not.toContain('cancelled');
  });
});

describe('proration', () => {
  const base = { periodStart: d('2026-01-01'), periodEnd: d('2026-01-31'), oldAmount: 100, newAmount: 400 };
  it('charges only the difference for the time left', () => {
    const half = prorate({ ...base, now: d('2026-01-16') });
    expect(half.fraction).toBe(0.5);
    expect([half.credit, half.charge, half.net]).toEqual([50, 200, 150]);
  });
  it('charges the full difference at the start and nothing at the end', () => {
    expect(prorate({ ...base, now: d('2026-01-01') }).net).toBe(300);
    expect(prorate({ ...base, now: d('2026-01-31') }).net).toBe(0);
    expect(prorate({ ...base, now: d('2026-03-01') }).net).toBe(0);
  });
  it('rounds to cents', () => {
    const r = prorate({ periodStart: d('2026-01-01'), periodEnd: d('2026-01-04'), now: d('2026-01-02'), oldAmount: 10, newAmount: 20 });
    expect(r.credit).toBe(6.67);
    expect(r.charge).toBe(13.33);
  });
});

describe('plan change classification', () => {
  const cur = { planId: 'a', interval: 'monthly', amount: 100 };
  it('recognises no change, trial changes, upgrades and scheduled changes', () => {
    expect(classifyChange({ status: 'active', current: cur, next: { ...cur } })).toBe('none');
    expect(classifyChange({ status: 'trialing', current: cur, next: { planId: 'b', interval: 'monthly', amount: 500 } })).toBe('trial');
    expect(classifyChange({ status: 'active', current: cur, next: { planId: 'b', interval: 'monthly', amount: 500 } })).toBe('upgrade');
    expect(classifyChange({ status: 'active', current: cur, next: { planId: 'b', interval: 'monthly', amount: 50 } })).toBe('scheduled');
    expect(classifyChange({ status: 'active', current: cur, next: { planId: 'a', interval: 'annual', amount: 1000 } })).toBe('scheduled');
  });
});
