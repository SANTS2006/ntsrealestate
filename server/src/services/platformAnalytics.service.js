import { prisma } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { addDays } from './subscription/planRules.js';
import { getUsage } from './subscription.service.js';

const num = (d) => (d === null || d === undefined ? 0 : Number(d));
const round2 = (n) => Math.round(n * 100) / 100;
const MAX_RANGE_DAYS = 800;

export function resolveRange({ days, from, to }, now = new Date()) {
  const end = to ? new Date(to) : now;
  const start = from ? new Date(from) : addDays(end, -(days ?? 30));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) throw AppError.badRequest('Choose a valid date range.');
  if ((end - start) / 86400000 > MAX_RANGE_DAYS) throw AppError.badRequest('That date range is too long.');
  return { start, end };
}

const countBy = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r._count._all]));

// Everything here is aggregated from the real tables. Subscription revenue (what companies pay the platform)
// is kept apart from tenant business activity (what happens inside each company).
export async function getPlatformAnalytics(range) {
  const { start, end } = resolveRange(range);
  const now = new Date();

  const [
    orgStatus, subStatus, subs, userTotal, propertyTotal, unitTotal, tenantTotal, leaseTotal, rentInvoiceTotal, rentPaymentTotal,
    payRows, payByStatus, invoiceStats, events, recent, renewals, pastDue, plans,
    trialEnded, trialConverted, newCompanies,
  ] = await Promise.all([
    prisma.organization.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.tenantSubscription.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.tenantSubscription.findMany({ select: { organizationId: true, planId: true, status: true, interval: true, priceAmount: true, priceCurrency: true, plan: { select: { maxProperties: true, maxUsers: true, name: true } }, organization: { select: { name: true, slug: true } } } }),
    prisma.user.count(), prisma.property.count({ where: { status: { not: 'archived' } } }), prisma.unit.count(), prisma.tenant.count(), prisma.lease.count(), prisma.invoice.count(), prisma.payment.count(),
    prisma.$queryRaw`SELECT date_trunc('day', received_at) AS day, currency, SUM(amount)::float AS total, COUNT(*)::int AS n FROM subscription_payments WHERE status = 'confirmed' AND received_at >= ${start} AND received_at <= ${end} GROUP BY 1, 2 ORDER BY 1`,
    prisma.subscriptionPayment.groupBy({ by: ['status'], where: { receivedAt: { gte: start, lte: end } }, _count: { _all: true } }),
    prisma.subscriptionInvoice.groupBy({ by: ['status', 'currency'], _count: { _all: true }, _sum: { amount: true } }),
    prisma.subscriptionEvent.groupBy({ by: ['type'], where: { createdAt: { gte: start, lte: end } }, _count: { _all: true } }),
    prisma.organization.findMany({ orderBy: { createdAt: 'desc' }, take: 6, select: { id: true, name: true, slug: true, status: true, createdAt: true } }),
    prisma.tenantSubscription.findMany({ where: { status: { in: ['active', 'trialing'] }, OR: [{ currentPeriodEnd: { gte: now, lte: addDays(now, 14) } }, { trialEndsAt: { gte: now, lte: addDays(now, 14) } }] }, select: { status: true, currentPeriodEnd: true, trialEndsAt: true, priceAmount: true, priceCurrency: true, organization: { select: { name: true, slug: true } } }, take: 10, orderBy: { currentPeriodEnd: 'asc' } }),
    prisma.tenantSubscription.findMany({ where: { status: { in: ['past_due', 'expired'] } }, select: { status: true, currentPeriodEnd: true, trialEndsAt: true, priceAmount: true, priceCurrency: true, organization: { select: { name: true, slug: true } } }, take: 10 }),
    prisma.subscriptionPlan.findMany({ select: { id: true, name: true } }),
    prisma.tenantSubscription.count({ where: { trialStartedAt: { not: null }, trialEndsAt: { lte: now } } }),
    prisma.tenantSubscription.count({ where: { trialStartedAt: { not: null }, trialEndsAt: { lte: now }, invoices: { some: { status: 'paid' } } } }),
    prisma.organization.count({ where: { createdAt: { gte: start, lte: end } } }),
  ]);

  // Recurring revenue from the prices companies actually agreed to (annual ÷ 12), only for paying statuses.
  const mrr = {};
  const byPlan = Object.fromEntries(plans.map((p) => [p.id, { planId: p.id, name: p.name, subscribers: 0, mrr: {} }]));
  for (const s of subs) {
    const row = byPlan[s.planId];
    if (row) row.subscribers += 1;
    if (s.status === 'active' || s.status === 'past_due') {
      const monthly = num(s.priceAmount) / (s.interval === 'annual' ? 12 : 1);
      mrr[s.priceCurrency] = round2((mrr[s.priceCurrency] ?? 0) + monthly);
      if (row) row.mrr[s.priceCurrency] = round2((row.mrr[s.priceCurrency] ?? 0) + monthly);
    }
  }
  const arr = Object.fromEntries(Object.entries(mrr).map(([c, v]) => [c, round2(v * 12)]));

  // Companies close to a plan limit (80%+), from real usage.
  const limited = subs.filter((s) => s.plan.maxProperties || s.plan.maxUsers).slice(0, 60);
  const nearLimit = [];
  for (const s of limited) {
    const usage = await getUsage(s.organizationId);
    const hits = [];
    if (s.plan.maxProperties && usage.properties / s.plan.maxProperties >= 0.8) hits.push({ resource: 'properties', used: usage.properties, limit: s.plan.maxProperties });
    if (s.plan.maxUsers && usage.users / s.plan.maxUsers >= 0.8) hits.push({ resource: 'users', used: usage.users, limit: s.plan.maxUsers });
    if (hits.length) nearLimit.push({ organization: s.organization, plan: s.plan.name, hits });
  }

  const revenueByCurrency = {};
  const series = {};
  for (const r of payRows) {
    revenueByCurrency[r.currency] = round2((revenueByCurrency[r.currency] ?? 0) + r.total);
    const day = new Date(r.day).toISOString().slice(0, 10);
    (series[day] ??= { day })[r.currency] = round2(r.total);
  }
  const paid = payByStatus.find((p) => p.status === 'confirmed')?._count._all ?? 0;
  const reversed = payByStatus.find((p) => p.status === 'reversed')?._count._all ?? 0;
  const inv = {};
  for (const r of invoiceStats) (inv[r.status] ??= { count: 0, amount: {} }, inv[r.status].count += r._count._all, inv[r.status].amount[r.currency] = round2(num(r._sum.amount)));
  const ev = countBy(events, 'type');

  return {
    range: { start, end },
    companies: { total: orgStatus.reduce((n, r) => n + r._count._all, 0), byStatus: countBy(orgStatus, 'status'), newInRange: newCompanies, recent },
    subscriptions: {
      byStatus: countBy(subStatus, 'status'), byPlan: Object.values(byPlan), mrr, arr,
      trialConversion: { ended: trialEnded, converted: trialConverted, rate: trialEnded ? round2((trialConverted / trialEnded) * 100) : null },
      changesInRange: { trialsStarted: ev.trial_started ?? 0, planChanges: ev.plan_changed ?? 0, migrations: ev.plan_migrated ?? 0, trialsExpired: ev.trial_expired ?? 0 },
      upcomingRenewals: renewals.map((r) => ({ organization: r.organization, status: r.status, date: r.status === 'trialing' ? r.trialEndsAt : r.currentPeriodEnd, price: { amount: num(r.priceAmount), currency: r.priceCurrency } })),
      attention: pastDue.map((r) => ({ organization: r.organization, status: r.status, since: r.currentPeriodEnd ?? r.trialEndsAt, price: { amount: num(r.priceAmount), currency: r.priceCurrency } })),
      nearLimit,
    },
    revenue: {
      // What companies paid the platform for subscriptions — separate from the money they take in themselves.
      totalByCurrency: revenueByCurrency, series: Object.values(series),
      payments: { confirmed: paid, reversed, successRate: paid + reversed ? round2((paid / (paid + reversed)) * 100) : null },
      invoices: { open: inv.open ?? { count: 0, amount: {} }, paid: inv.paid ?? { count: 0, amount: {} }, void: inv.void ?? { count: 0, amount: {} } },
    },
    // Counts of what happens inside the companies (not platform revenue).
    activity: { users: userTotal, properties: propertyTotal, units: unitTotal, tenants: tenantTotal, leases: leaseTotal, rentInvoices: rentInvoiceTotal, rentPayments: rentPaymentTotal },
  };
}
