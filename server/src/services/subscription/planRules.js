// Pure subscription rules — no database, no clock of their own — so they can be
// tested exhaustively and reused by every service.

export const DEFAULT_TRIAL_DAYS = 14;

// What a company may do when it has no subscription at all (every company that
// existed before plans were introduced): everything, unlimited.
export const UNLIMITED = Object.freeze({ maxProperties: null, maxUsers: null, features: null });

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

// Calendar-aware: Jan 31 + 1 month = Feb 28/29, never skipping into March.
export function addMonths(date, months) {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export function periodEnd(start, interval) {
  return addMonths(start, interval === 'annual' ? 12 : 1);
}

// The price in force: the newest row for the interval whose effective date has
// passed. Future-dated rows are scheduled, not current. Returns null if none.
export function effectivePrice(prices, interval, now = new Date()) {
  const current = prices
    .filter((p) => p.interval === interval && new Date(p.effectiveFrom) <= now)
    .sort((a, b) => new Date(b.effectiveFrom) - new Date(a.effectiveFrom) || new Date(b.createdAt) - new Date(a.createdAt));
  return current[0] ?? null;
}

export function scheduledPrices(prices, now = new Date()) {
  return prices.filter((p) => new Date(p.effectiveFrom) > now);
}

// Would adding `adding` more of a resource go past the limit? (null = unlimited)
export function exceedsLimit(used, limit, adding = 1) {
  return limit !== null && limit !== undefined && used + adding > limit;
}

export function featureAllowed(features, key) {
  return features === null || features === undefined || features.includes(key);
}

const TRANSITIONS = {
  trialing: ['active', 'expired', 'cancelled', 'suspended', 'past_due'],
  active: ['past_due', 'suspended', 'cancelled', 'expired'],
  past_due: ['active', 'suspended', 'cancelled', 'expired'],
  suspended: ['active', 'cancelled', 'expired'],
  expired: ['active', 'cancelled'],
  cancelled: ['active'],
};

export function canTransition(from, to) {
  return (TRANSITIONS[from] ?? []).includes(to);
}

// A change is "restrictive" if it could take something away from existing
// subscribers: a lower limit, or a removed feature.
export function restrictiveChanges(before, after) {
  const changes = [];
  for (const [field, label] of [['maxProperties', 'property limit'], ['maxUsers', 'user limit']]) {
    const a = before[field], b = after[field];
    const lowered = b !== null && b !== undefined && (a === null || a === undefined || b < a);
    if (lowered) changes.push(`${label} lowered to ${b}`);
  }
  const removed = (before.features ?? []).filter((f) => !(after.features ?? []).includes(f));
  if (removed.length) changes.push(`features removed: ${removed.join(', ')}`);
  return changes;
}

export function featureDiff(fromFeatures, toFeatures) {
  return {
    added: toFeatures.filter((f) => !fromFeatures.includes(f)),
    removed: fromFeatures.filter((f) => !toFeatures.includes(f)),
  };
}

// ── Billing ──

export const DEFAULT_GRACE_DAYS = 3;

// Who is shut out of the operational app. Trialing and active companies never are; expired, suspended and
// cancelled ones always are; a past-due one only after its grace period. No subscription = never blocked.
export function isAccessBlocked(sub, now = new Date(), graceDays = DEFAULT_GRACE_DAYS) {
  if (!sub) return false;
  if (['expired', 'suspended', 'cancelled'].includes(sub.status)) return true;
  if (sub.status === 'past_due') {
    if (!sub.currentPeriodEnd) return true;
    return now > addDays(new Date(sub.currentPeriodEnd), graceDays);
  }
  return false;
}

// The period the next invoice covers: it starts where the current paid time ends (the end of the trial for a
// company still trialing) and is due when that period begins.
export function nextInvoicePeriod(sub, now = new Date()) {
  const start = sub.status === 'trialing' && sub.trialEndsAt ? new Date(sub.trialEndsAt) : new Date(sub.currentPeriodEnd ?? now);
  return { periodStart: start, periodEnd: periodEnd(start, sub.interval), dueDate: start };
}

// Statuses a confirmed payment brings back to "active". A manually suspended or cancelled company is never
// reactivated by a payment alone: that needs an explicit decision.
export const PAYMENT_REACTIVATES = ['trialing', 'active', 'past_due', 'expired'];

// ── Plan changes ──

const round2 = (n) => Math.round(n * 100) / 100;

// What changing plan mid-period costs. The unused part of the current price is credited, the new price is
// charged for the same remaining time, and the difference is what is invoiced. Dates are exact (milliseconds).
export function prorate({ periodStart, periodEnd: end, now, oldAmount, newAmount }) {
  const total = new Date(end) - new Date(periodStart);
  const remaining = Math.min(Math.max(new Date(end) - now, 0), Math.max(total, 0));
  const fraction = total > 0 ? remaining / total : 0;
  const credit = round2(oldAmount * fraction);
  const charge = round2(newAmount * fraction);
  return { fraction: round2(fraction * 10000) / 10000, credit, charge, net: round2(charge - credit) };
}

// 'none' = nothing changes; 'upgrade' = same billing interval and a higher price (takes effect once the extra is paid);
// 'scheduled' = anything else (a downgrade, a different interval): takes effect at the next renewal;
// 'trial' = still on the free trial, so it applies straight away.
export function classifyChange({ status, current, next }) {
  if (current.planId === next.planId && current.interval === next.interval) return 'none';
  if (status === 'trialing') return 'trial';
  if (current.interval === next.interval && next.amount > current.amount) return 'upgrade';
  return 'scheduled';
}
