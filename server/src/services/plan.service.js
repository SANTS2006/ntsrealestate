import { prisma } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { PLAN_FEATURES } from '../constants/planFeatures.js';
import { platformAudit } from './platformAudit.service.js';
import { getUsage } from './subscription.service.js';
import { notifyCompanyAdmins, messages } from './subscriptionNotifications.js';
import { effectivePrice, scheduledPrices, restrictiveChanges, featureDiff, exceedsLimit } from './subscription/planRules.js';

const num = (d) => (d === null || d === undefined ? null : Number(d));
const actorName = (a) => (a ? `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim() || a.email : 'System');
const INTERVALS = ['monthly', 'annual'];

function serializePrice(p) {
  return {
    id: p.id, interval: p.interval, amount: num(p.amount), currency: p.currency, effectiveFrom: p.effectiveFrom,
    previousAmount: num(p.previousAmount), previousCurrency: p.previousCurrency, reason: p.reason, changedByName: p.changedByName, createdAt: p.createdAt,
  };
}

function serializePlan(plan, extra = {}) {
  const now = new Date();
  const current = {};
  for (const i of INTERVALS) {
    const p = effectivePrice(plan.prices ?? [], i, now);
    current[i] = p ? { amount: num(p.amount), currency: p.currency, effectiveFrom: p.effectiveFrom } : null;
  }
  return {
    id: plan.id, code: plan.code, name: plan.name, description: plan.description, status: plan.status, currency: plan.currency,
    maxProperties: plan.maxProperties, maxUsers: plan.maxUsers, trialEnabled: plan.trialEnabled, trialDays: plan.trialDays,
    features: plan.features, isPublic: plan.isPublic, archivedAt: plan.archivedAt, createdAt: plan.createdAt, updatedAt: plan.updatedAt,
    prices: current,
    scheduledPrices: scheduledPrices(plan.prices ?? [], now).map(serializePrice),
    ...extra,
  };
}

async function subscriberCounts(planIds) {
  const rows = await prisma.tenantSubscription.groupBy({ by: ['planId', 'status'], where: { planId: { in: planIds } }, _count: { _all: true } });
  const byPlan = {};
  for (const r of rows) {
    const e = (byPlan[r.planId] ??= { total: 0, byStatus: {} });
    e.total += r._count._all;
    e.byStatus[r.status] = r._count._all;
  }
  return byPlan;
}

async function loadPlan(id, db = prisma) {
  const plan = await db.subscriptionPlan.findUnique({ where: { id }, include: { prices: { orderBy: { effectiveFrom: 'desc' } } } });
  if (!plan) throw AppError.notFound('Plan not found.');
  return plan;
}

const catalogKeys = new Set(PLAN_FEATURES.map((f) => f.key));
function assertKnownFeatures(features) {
  const unknown = (features ?? []).filter((f) => !catalogKeys.has(f));
  if (unknown.length) throw AppError.badRequest(`Unknown feature(s): ${unknown.join(', ')}.`);
}

// ─────────────────────────── Read ───────────────────────────

export async function listPlans({ status } = {}) {
  const plans = await prisma.subscriptionPlan.findMany({ where: status ? { status } : {}, include: { prices: true }, orderBy: [{ createdAt: 'asc' }] });
  const counts = await subscriberCounts(plans.map((p) => p.id));
  return plans.map((p) => serializePlan(p, { subscribers: counts[p.id] ?? { total: 0, byStatus: {} } }));
}

export async function getPlan(id) {
  const plan = await loadPlan(id);
  const counts = await subscriberCounts([id]);
  const history = await prisma.subscriptionEvent.count({ where: { OR: [{ fromPlanId: id }, { toPlanId: id }] } });
  return serializePlan(plan, {
    subscribers: counts[id] ?? { total: 0, byStatus: {} },
    historicalEvents: history,
    priceHistory: plan.prices.map(serializePrice),
  });
}

export async function listPlanSubscribers(id) {
  await loadPlan(id);
  const subs = await prisma.tenantSubscription.findMany({
    where: { planId: id }, include: { organization: { select: { id: true, name: true, slug: true, status: true } } }, orderBy: { createdAt: 'desc' },
  });
  return subs.map((s) => ({
    organization: s.organization, status: s.status, interval: s.interval, price: { amount: num(s.priceAmount), currency: s.priceCurrency },
    trialEndsAt: s.trialEndsAt, currentPeriodEnd: s.currentPeriodEnd, since: s.createdAt,
  }));
}

// Real numbers from real rows: subscribers by plan and status, and the monthly-equivalent
// revenue those agreed prices represent (annual prices ÷ 12). Only paying statuses count towards revenue.
export async function planAnalytics() {
  const [plans, subs, upgrades] = await Promise.all([
    prisma.subscriptionPlan.findMany({ select: { id: true, name: true, code: true } }),
    prisma.tenantSubscription.findMany({ select: { planId: true, status: true, interval: true, priceAmount: true, priceCurrency: true } }),
    prisma.subscriptionEvent.groupBy({ by: ['type'], where: { type: { in: ['plan_changed', 'plan_migrated', 'trial_started', 'trial_expired'] } }, _count: { _all: true } }),
  ]);
  const rows = plans.map((p) => ({ planId: p.id, name: p.name, code: p.code, subscribers: 0, active: 0, trialing: 0, cancelled: 0, mrr: {} }));
  const byId = Object.fromEntries(rows.map((r) => [r.planId, r]));
  for (const s of subs) {
    const r = byId[s.planId];
    if (!r) continue;
    r.subscribers += 1;
    if (s.status === 'active' || s.status === 'past_due') {
      r.active += 1;
      const monthly = num(s.priceAmount) / (s.interval === 'annual' ? 12 : 1);
      r.mrr[s.priceCurrency] = Math.round(((r.mrr[s.priceCurrency] ?? 0) + monthly) * 100) / 100;
    }
    if (s.status === 'trialing') r.trialing += 1;
    if (s.status === 'cancelled') r.cancelled += 1;
  }
  return { plans: rows, events: Object.fromEntries(upgrades.map((u) => [u.type, u._count._all])) };
}

// ─────────────────────────── Create / edit ───────────────────────────

export async function createPlan(input, actor, req) {
  assertKnownFeatures(input.features);
  const code = input.code.trim().toLowerCase();
  if (await prisma.subscriptionPlan.findUnique({ where: { code } })) throw AppError.conflict('A plan with that code already exists.');

  const name = actorName(actor);
  const plan = await prisma.$transaction(async (tx) => {
    const created = await tx.subscriptionPlan.create({
      data: {
        code, name: input.name, description: input.description ?? null, currency: input.currency, status: input.status ?? 'active',
        maxProperties: input.maxProperties ?? null, maxUsers: input.maxUsers ?? null, trialEnabled: input.trialEnabled, trialDays: input.trialDays,
        features: input.features, isPublic: input.isPublic, createdById: actor?.id ?? null,
      },
    });
    const effectiveFrom = input.effectiveFrom ?? new Date();
    for (const interval of INTERVALS) {
      const amount = input.prices?.[interval];
      if (amount === undefined || amount === null) continue;
      await tx.planPrice.create({
        data: { planId: created.id, interval, amount, currency: input.currency, effectiveFrom, reason: 'Initial price', changedById: actor?.id ?? null, changedByName: name },
      });
    }
    return created;
  });
  await platformAudit({ actor, action: 'plan.created', targetType: 'plan', targetId: plan.id, targetLabel: `${plan.name} (${plan.code})`, details: { prices: input.prices, limits: { maxProperties: input.maxProperties ?? null, maxUsers: input.maxUsers ?? null } }, req });
  return getPlan(plan.id);
}

export async function updatePlan(id, input, actor, req) {
  const plan = await loadPlan(id);
  if (plan.status === 'archived') throw AppError.conflict('Restore this archived plan before editing it.');
  if (input.features) assertKnownFeatures(input.features);

  const subscribers = await prisma.tenantSubscription.count({ where: { planId: id } });
  const data = {};
  for (const k of ['name', 'description', 'maxProperties', 'maxUsers', 'trialEnabled', 'trialDays', 'features', 'isPublic']) {
    if (input[k] !== undefined) data[k] = input[k];
  }

  if (input.code !== undefined) {
    const code = input.code.trim().toLowerCase();
    if (code !== plan.code) {
      if (subscribers > 0 || (await prisma.subscriptionEvent.count({ where: { OR: [{ fromPlanId: id }, { toPlanId: id }] } })) > 0) {
        throw AppError.conflict('This plan is already referenced by subscriptions, so its code can’t change.');
      }
      if (await prisma.subscriptionPlan.findUnique({ where: { code } })) throw AppError.conflict('A plan with that code already exists.');
      data.code = code;
    }
  }

  // Lowering a limit or removing a feature can affect companies already on the plan: make the admin say so.
  const restrictive = restrictiveChanges(plan, { maxProperties: data.maxProperties ?? plan.maxProperties, maxUsers: data.maxUsers ?? plan.maxUsers, features: data.features ?? plan.features });
  if (subscribers > 0 && restrictive.length && !input.confirmAffectsSubscribers) {
    throw new AppError('CONFIRMATION_REQUIRED', `${subscribers} compan${subscribers === 1 ? 'y is' : 'ies are'} on this plan. Confirm to apply: ${restrictive.join('; ')}.`, 409, { subscribers, changes: restrictive });
  }

  await prisma.subscriptionPlan.update({ where: { id }, data });
  await platformAudit({ actor, action: 'plan.updated', targetType: 'plan', targetId: id, targetLabel: `${plan.name} (${plan.code})`, details: { changes: data, affectedSubscribers: subscribers, restrictive }, req });
  return getPlan(id);
}

// ─────────────────────────── Pricing ───────────────────────────

// Adds a new price version. Old versions and every existing subscriber's agreed price are left untouched;
// the new price applies to companies that subscribe (or are re-priced) from its effective date.
export async function changePrice(id, { interval, amount, currency, effectiveFrom, reason }, actor, req) {
  const plan = await loadPlan(id);
  if (plan.status === 'archived') throw AppError.conflict('Restore this archived plan before changing its price.');
  const when = effectiveFrom ?? new Date();
  const now = new Date();
  const current = effectivePrice(plan.prices, interval, now);
  const subscribers = await prisma.tenantSubscription.count({ where: { planId: id } });
  if (currency !== plan.currency && subscribers > 0) throw AppError.conflict('This plan has subscribers, so its currency can’t change. Create a new plan for the new currency.');

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.planPrice.create({
      data: {
        planId: id, interval, amount, currency, effectiveFrom: when, previousAmount: current?.amount ?? null, previousCurrency: current?.currency ?? null,
        reason: reason ?? null, changedById: actor?.id ?? null, changedByName: actorName(actor),
      },
    });
    if (currency !== plan.currency) await tx.subscriptionPlan.update({ where: { id }, data: { currency } });
    return row;
  });
  await platformAudit({
    actor, action: 'plan.price_changed', targetType: 'plan', targetId: id, targetLabel: `${plan.name} (${plan.code})`,
    details: { interval, from: num(current?.amount), to: amount, currency, effectiveFrom: when, reason, existingSubscribersKeepAgreedPrice: subscribers }, req,
  });
  return { price: serializePrice(created), existingSubscribersKeepAgreedPrice: subscribers, plan: await getPlan(id) };
}

// ─────────────────────────── Lifecycle ───────────────────────────

const LIFECYCLE = {
  activate: { from: ['inactive'], to: 'active' },
  deactivate: { from: ['active'], to: 'inactive' },
  archive: { from: ['active', 'inactive'], to: 'archived' },
  restore: { from: ['archived'], to: 'inactive' },
};

// Deactivating or archiving stops new sign-ups only: existing subscriptions, invoices and prices are untouched.
export async function setPlanStatus(id, action, actor, req) {
  const plan = await loadPlan(id);
  const rule = LIFECYCLE[action];
  if (!rule.from.includes(plan.status)) throw AppError.conflict(`A ${plan.status} plan can’t be ${action}d.`);
  await prisma.subscriptionPlan.update({ where: { id }, data: { status: rule.to, archivedAt: rule.to === 'archived' ? new Date() : null } });
  await platformAudit({ actor, action: `plan.${action}d`, targetType: 'plan', targetId: id, targetLabel: `${plan.name} (${plan.code})`, details: { from: plan.status, to: rule.to }, req });
  return getPlan(id);
}

// A plan that has ever had a subscriber keeps its history: it can only be archived. Only a plan nobody
// has ever used can be permanently deleted.
export async function deletePlan(id, actor, req) {
  const plan = await loadPlan(id);
  const [subscribers, events] = await Promise.all([
    prisma.tenantSubscription.count({ where: { planId: id } }),
    prisma.subscriptionEvent.count({ where: { OR: [{ fromPlanId: id }, { toPlanId: id }] } }),
  ]);
  if (subscribers > 0 || events > 0) {
    throw new AppError('PLAN_IN_USE', 'This plan has subscription history, so it can’t be deleted. Archive it instead — existing subscriptions, invoices and prices are kept.', 409, { subscribers, historicalEvents: events, priceVersions: plan.prices.length });
  }
  await prisma.subscriptionPlan.delete({ where: { id } });
  await platformAudit({ actor, action: 'plan.deleted', targetType: 'plan', targetId: id, targetLabel: `${plan.name} (${plan.code})`, details: { priceVersions: plan.prices.length }, req });
  return { deleted: true };
}

// ─────────────────────────── Migration ───────────────────────────

export async function previewMigration(fromPlanId, toPlanId) {
  if (fromPlanId === toPlanId) throw AppError.badRequest('Choose a different plan to migrate to.');
  const [from, to] = await Promise.all([loadPlan(fromPlanId), loadPlan(toPlanId)]);
  const subs = await prisma.tenantSubscription.findMany({ where: { planId: fromPlanId }, include: { organization: { select: { id: true, name: true, slug: true } } } });
  const now = new Date();
  const rows = [];
  for (const s of subs) {
    const usage = await getUsage(s.organizationId);
    const violations = [];
    if (exceedsLimit(usage.properties, to.maxProperties, 0)) violations.push({ resource: 'properties', limit: to.maxProperties, used: usage.properties });
    if (exceedsLimit(usage.users, to.maxUsers, 0)) violations.push({ resource: 'users', limit: to.maxUsers, used: usage.users });
    const newPrice = effectivePrice(to.prices, s.interval, now);
    rows.push({
      organization: s.organization, status: s.status, interval: s.interval,
      currentPrice: { amount: num(s.priceAmount), currency: s.priceCurrency },
      newPrice: newPrice ? { amount: num(newPrice.amount), currency: newPrice.currency } : null,
      usage, violations,
    });
  }
  return {
    from: serializePlan(from), to: serializePlan(to), targetActive: to.status === 'active',
    features: featureDiff(from.features, to.features),
    limits: { from: { maxProperties: from.maxProperties, maxUsers: from.maxUsers }, to: { maxProperties: to.maxProperties, maxUsers: to.maxUsers } },
    affected: rows, blocked: rows.filter((r) => r.violations.length).length,
  };
}

// Moves companies from one plan to another. Nothing is ever deleted: a company over the new plan's limits
// is skipped unless the admin explicitly approves the transition. Agreed prices are kept unless `reprice`.
export async function migrateSubscribers({ fromPlanId, toPlanId, reprice = false, allowOverLimit = false, reason }, actor, req) {
  const preview = await previewMigration(fromPlanId, toPlanId);
  if (!preview.targetActive) throw AppError.conflict('The replacement plan must be active.');
  const to = await loadPlan(toPlanId);
  const name = actorName(actor);
  const migrated = [];
  const skipped = [];

  for (const row of preview.affected) {
    if (row.violations.length && !allowOverLimit) { skipped.push({ organization: row.organization, reason: 'over the new plan’s limits', violations: row.violations }); continue; }
    if (reprice && !row.newPrice) { skipped.push({ organization: row.organization, reason: `new plan has no ${row.interval} price` }); continue; }
    try {
      await prisma.$transaction(async (tx) => {
        const sub = await tx.tenantSubscription.findUnique({ where: { organizationId: row.organization.id } });
        if (!sub || sub.planId !== fromPlanId) return; // already moved by a concurrent run
        const price = reprice ? effectivePrice(to.prices, sub.interval, new Date()) : null;
        await tx.tenantSubscription.update({
          where: { id: sub.id },
          data: { planId: toPlanId, ...(price ? { priceAmount: price.amount, priceCurrency: price.currency } : {}) },
        });
        await tx.subscriptionEvent.create({
          data: {
            subscriptionId: sub.id, organizationId: sub.organizationId, type: 'plan_migrated', fromPlanId, toPlanId, reason,
            details: { repriced: Boolean(price), overLimit: row.violations.length ? row.violations : undefined }, actorId: actor?.id ?? null, actorName: name,
          },
        });
      });
      notifyCompanyAdmins(row.organization.id, ...messages.planChanged(to.name, row.currentPrice, row.interval));
      migrated.push(row.organization);
    } catch (err) {
      skipped.push({ organization: row.organization, reason: 'could not be migrated' });
    }
  }
  await platformAudit({
    actor, action: 'plan.subscribers_migrated', targetType: 'plan', targetId: fromPlanId, targetLabel: `${preview.from.name} → ${preview.to.name}`,
    details: { migrated: migrated.length, skipped: skipped.length, reprice, allowOverLimit, reason }, req,
  });
  return { migrated, skipped };
}
