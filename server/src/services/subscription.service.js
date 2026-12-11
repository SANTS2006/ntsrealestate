import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { PLAN_FEATURE_KEYS } from '../constants/planFeatures.js';
import { platformAudit } from './platformAudit.service.js';
import { invalidateAccess } from './subscription/accessGate.js';
import { notifyCompanyAdmins, messages } from './subscriptionNotifications.js';
import {
  UNLIMITED, addDays, periodEnd, effectivePrice, exceedsLimit, featureAllowed, canTransition, DEFAULT_TRIAL_DAYS,
} from './subscription/planRules.js';

const num = (d) => (d === null || d === undefined ? null : Number(d));
const actorName = (a) => (a ? `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim() || a.email : 'System');

// ─────────────────────────── Usage and entitlements ───────────────────────────

// "Users" are everyone with a login who is not only a tenant (renter): administrators,
// staff, agents and owners, whether active or still pending. Tenants are customers, not seats.
// A "branch" in this system is a property; archived properties don't count.
export async function getUsage(organizationId, db = prisma) {
  const [properties, users] = await Promise.all([
    db.property.count({ where: { organizationId, status: { not: 'archived' } } }),
    db.user.count({
      where: { organizationId, status: { in: ['active', 'pending'] }, userRoles: { some: { role: { name: { not: 'tenant' } } } } },
    }),
  ]);
  return { properties, users };
}

// What a company may do right now. No subscription means a company that predates
// plans: unrestricted, so introducing plans never breaks an existing tenant.
export async function getEntitlements(organizationId, db = prisma) {
  const sub = await db.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } });
  if (!sub) return { subscribed: false, status: null, ...UNLIMITED };
  return {
    subscribed: true, status: sub.status, planId: sub.planId, planName: sub.plan.name,
    maxProperties: sub.plan.maxProperties, maxUsers: sub.plan.maxUsers, features: sub.plan.features,
  };
}

const LIMIT_FIELD = { properties: 'maxProperties', users: 'maxUsers' };
const LIMIT_LABEL = { properties: 'properties', users: 'users' };

// Serialises changes to one company's counted resources: while a transaction holds this lock, no other
// transaction can pass its own limit check for the same company, so two simultaneous requests can't both
// slip under a limit. Released automatically when the transaction ends.
export async function lockOrganization(tx, organizationId) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org-limits:${organizationId}`}))`;
}

// Throws if adding `adding` more of `resource` would pass the plan limit. Call it
// right before creating the record, inside the same request.
export async function assertWithinLimit(organizationId, resource, adding = 1, db = prisma) {
  const ent = await getEntitlements(organizationId, db);
  const limit = ent[LIMIT_FIELD[resource]];
  if (limit === null || limit === undefined) return;
  const used = (await getUsage(organizationId, db))[resource];
  if (exceedsLimit(used, limit, adding)) {
    throw new AppError(
      'PLAN_LIMIT_REACHED',
      `Your ${ent.planName} plan allows ${limit} ${LIMIT_LABEL[resource]} and you are using ${used}. Upgrade your plan to add more.`,
      403,
      { resource, limit, used },
    );
  }
}

export async function assertFeature(organizationId, featureKey, db = prisma) {
  const ent = await getEntitlements(organizationId, db);
  if (!featureAllowed(ent.features, featureKey)) {
    throw new AppError('FEATURE_NOT_IN_PLAN', `This feature isn't included in your ${ent.planName} plan. Upgrade your plan to use it.`, 403, { feature: featureKey });
  }
}

// ─────────────────────────── Serialisation ───────────────────────────

export function serializeSubscription(sub, usage) {
  if (!sub) return null;
  const { plan } = sub;
  return {
    id: sub.id, organizationId: sub.organizationId, status: sub.status, interval: sub.interval,
    price: { amount: num(sub.priceAmount), currency: sub.priceCurrency },
    trialStartedAt: sub.trialStartedAt, trialEndsAt: sub.trialEndsAt,
    currentPeriodStart: sub.currentPeriodStart, currentPeriodEnd: sub.currentPeriodEnd, cancelledAt: sub.cancelledAt,
    plan: plan ? {
      id: plan.id, code: plan.code, name: plan.name, status: plan.status, maxProperties: plan.maxProperties, maxUsers: plan.maxUsers, features: plan.features,
    } : { id: sub.planId },
    usage: usage ?? undefined,
  };
}

export async function getOrganizationSubscription(organizationId) {
  const [sub, usage] = await Promise.all([
    prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } }),
    getUsage(organizationId),
  ]);
  if (!sub) return { subscribed: false, usage };
  const events = await prisma.subscriptionEvent.findMany({ where: { subscriptionId: sub.id }, orderBy: { createdAt: 'desc' }, take: 25 });
  return { subscribed: true, subscription: serializeSubscription(sub, usage), events };
}

// For the company's own administrators: their plan, status and usage, nothing about other tenants.
export async function getMySubscription(organizationId) {
  const [sub, usage] = await Promise.all([
    prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } }),
    getUsage(organizationId),
  ]);
  if (!sub) return { subscribed: false, usage };
  return { subscribed: true, subscription: serializeSubscription(sub, usage) };
}

// ─────────────────────────── Subscribing ───────────────────────────

async function loadAssignablePlan(db, planId) {
  const plan = await db.subscriptionPlan.findUnique({ where: { id: planId }, include: { prices: true } });
  if (!plan) throw AppError.notFound('Plan not found.');
  if (plan.status !== 'active') throw AppError.conflict('That plan is not active, so it can’t be assigned to a company.');
  return plan;
}

function agreedPrice(plan, interval, now) {
  const price = effectivePrice(plan.prices, interval, now);
  if (!price) throw AppError.badRequest(`The ${plan.name} plan has no ${interval} price. Set one first or choose another billing interval.`);
  return price;
}

// Gives a company a subscription (or changes its plan). A first subscription on a plan with a trial
// starts the free trial: once per company — a company that has already had one never gets another.
// Safe to call inside a caller's transaction (pass `db` = the transaction client).
export async function assignPlan({ organizationId, planId, interval = 'monthly', startTrial = true, allowOverLimit = false, reason }, actor, req, db = prisma) {
  const now = new Date();
  const plan = await loadAssignablePlan(db, planId);
  const price = agreedPrice(plan, interval, now);
  const existing = await db.tenantSubscription.findUnique({ where: { organizationId } });
  const name = actorName(actor);

  if (existing) {
    const usage = await getUsage(organizationId, db);
    const over = [];
    if (exceedsLimit(usage.properties, plan.maxProperties, 0)) over.push({ resource: 'properties', limit: plan.maxProperties, used: usage.properties });
    if (exceedsLimit(usage.users, plan.maxUsers, 0)) over.push({ resource: 'users', limit: plan.maxUsers, used: usage.users });
    if (over.length && !allowOverLimit) {
      throw AppError.conflict('This company is already over the new plan’s limits. Reduce its usage first, or explicitly approve the transition.', { over });
    }
    const updated = await db.tenantSubscription.update({
      where: { organizationId },
      data: { planId, interval, priceAmount: price.amount, priceCurrency: price.currency },
      include: { plan: true },
    });
    await db.subscriptionEvent.create({
      data: {
        subscriptionId: existing.id, organizationId, type: 'plan_changed', fromPlanId: existing.planId, toPlanId: planId,
        details: { interval, price: num(price.amount), currency: price.currency, overLimit: over.length ? over : undefined }, reason, actorId: actor?.id ?? null, actorName: name,
      },
    });
    return { subscription: updated, created: false };
  }

  const hadTrial = (await db.subscriptionEvent.count({ where: { organizationId, type: 'trial_started' } })) > 0;
  const trial = startTrial && plan.trialEnabled && !hadTrial;
  const trialDays = plan.trialDays || DEFAULT_TRIAL_DAYS;
  const data = trial
    ? { status: 'trialing', trialStartedAt: now, trialEndsAt: addDays(now, trialDays) }
    : { status: 'active', currentPeriodStart: now, currentPeriodEnd: periodEnd(now, interval) };

  const sub = await db.tenantSubscription.create({
    data: { organizationId, planId, interval, priceAmount: price.amount, priceCurrency: price.currency, ...data },
    include: { plan: true },
  });
  await db.subscriptionEvent.create({
    data: {
      subscriptionId: sub.id, organizationId, type: trial ? 'trial_started' : 'plan_assigned', toPlanId: planId, toStatus: sub.status,
      details: { interval, price: num(price.amount), currency: price.currency, trialEndsAt: sub.trialEndsAt ?? undefined }, reason, actorId: actor?.id ?? null, actorName: name,
    },
  });
  return { subscription: sub, created: true };
}

export async function assignPlanByPlatformAdmin(organizationId, body, actor, req) {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true, name: true } });
  if (!org) throw AppError.notFound('Organization not found.');
  const result = await prisma.$transaction((tx) => assignPlan({ organizationId, ...body }, actor, req, tx), { timeout: 15_000 });
  await platformAudit({
    actor, action: result.created ? 'subscription.created' : 'subscription.plan_changed', targetType: 'organization', targetId: organizationId, targetLabel: org.name,
    details: { planId: body.planId, interval: body.interval, trial: result.subscription.status === 'trialing' }, req,
  });
  invalidateAccess(organizationId);
  const sub = result.subscription;
  const price = { amount: Number(sub.priceAmount), currency: sub.priceCurrency };
  notifyCompanyAdmins(organizationId, ...(sub.status === 'trialing' && result.created ? messages.trialStarted(sub.plan.name, sub.trialEndsAt) : messages.planChanged(sub.plan.name, price, sub.interval)));
  return getOrganizationSubscription(organizationId);
}

export async function setSubscriptionStatus(organizationId, status, reason, actor, req) {
  const sub = await prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { organization: { select: { name: true } } } });
  if (!sub) throw AppError.notFound('This company has no subscription.');
  if (sub.status === status) return getOrganizationSubscription(organizationId);
  if (!canTransition(sub.status, status)) throw AppError.conflict(`A ${sub.status.replace('_', ' ')} subscription can’t move to ${status.replace('_', ' ')}.`);

  const now = new Date();
  const data = { status };
  if (status === 'active') {
    data.currentPeriodStart = now;
    data.currentPeriodEnd = periodEnd(now, sub.interval);
    data.cancelledAt = null;
  }
  if (status === 'cancelled') data.cancelledAt = now;

  await prisma.$transaction([
    prisma.tenantSubscription.update({ where: { organizationId }, data }),
    prisma.subscriptionEvent.create({
      data: { subscriptionId: sub.id, organizationId, type: 'status_changed', fromStatus: sub.status, toStatus: status, reason, actorId: actor?.id ?? null, actorName: actorName(actor) },
    }),
  ]);
  invalidateAccess(organizationId);
  const note = { suspended: messages.suspended, cancelled: messages.cancelled, active: messages.reactivated }[status];
  if (note) notifyCompanyAdmins(organizationId, ...note());
  await platformAudit({
    actor, action: 'subscription.status_changed', targetType: 'organization', targetId: organizationId, targetLabel: sub.organization.name,
    details: { from: sub.status, to: status, reason }, req,
  });
  return getOrganizationSubscription(organizationId);
}

// ─────────────────────────── Scheduled work ───────────────────────────

// Moves trials that have run out to "expired". Idempotent: a second run finds nothing to do.
// (Blocking access for expired subscriptions arrives with the billing phase, once there is a
// way for a company to pay; until then this only keeps the status truthful.)
export async function expireTrials(now = new Date()) {
  const due = await prisma.tenantSubscription.findMany({ where: { status: 'trialing', trialEndsAt: { lte: now } }, select: { id: true, organizationId: true, priceAmount: true, interval: true } });
  let expired = 0;
  for (const s of due) {
    // A free plan has nothing to pay: its trial simply becomes the first paid-up period.
    const free = Number(s.priceAmount) === 0;
    const res = await prisma.tenantSubscription.updateMany({
      where: { id: s.id, status: 'trialing' },
      data: free ? { status: 'active', currentPeriodStart: now, currentPeriodEnd: periodEnd(now, s.interval) } : { status: 'expired' },
    });
    if (res.count === 1 && free) continue;
    if (res.count === 1) {
      invalidateAccess(s.organizationId);
      notifyCompanyAdmins(s.organizationId, ...messages.trialExpired());
      expired += 1;
      await prisma.subscriptionEvent.create({
        data: { subscriptionId: s.id, organizationId: s.organizationId, type: 'trial_expired', fromStatus: 'trialing', toStatus: 'expired', actorName: 'System' },
      });
    }
  }
  if (expired) logger.info({ expired }, 'trial subscriptions expired');
  return { expired };
}

export { PLAN_FEATURE_KEYS };
