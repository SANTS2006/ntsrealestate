import { prisma } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { platformAudit } from './platformAudit.service.js';
import { getUsage } from './subscription.service.js';
import { nextNumber } from './billing.service.js';
import { notifyCompanyAdmins, messages } from './subscriptionNotifications.js';
import { invalidateAccess } from './subscription/accessGate.js';
import { effectivePrice, exceedsLimit, featureDiff, prorate, classifyChange } from './subscription/planRules.js';

const num = (d) => (d === null || d === undefined ? null : Number(d));
const actorName = (a) => (a ? `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim() || a.email : 'Company administrator');

// Plans a company may switch to by itself: active and public. (A platform admin can choose any active plan.)
export async function listAvailablePlans(organizationId) {
  const [plans, sub] = await Promise.all([
    prisma.subscriptionPlan.findMany({ where: { status: 'active', isPublic: true }, include: { prices: true }, orderBy: { createdAt: 'asc' } }),
    prisma.tenantSubscription.findUnique({ where: { organizationId }, select: { planId: true, interval: true, pendingPlanId: true, pendingInterval: true } }),
  ]);
  const now = new Date();
  return {
    current: sub, plans: plans.map((p) => ({
      id: p.id, name: p.name, description: p.description, currency: p.currency, maxProperties: p.maxProperties, maxUsers: p.maxUsers, features: p.features, trialEnabled: p.trialEnabled,
      prices: Object.fromEntries(['monthly', 'annual'].map((i) => { const x = effectivePrice(p.prices, i, now); return [i, x ? { amount: num(x.amount), currency: x.currency } : null]; })),
    })),
  };
}

async function context(organizationId, planId, interval, { publicOnly }) {
  const now = new Date();
  const sub = await prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true } });
  if (!sub) throw AppError.notFound('This company has no subscription.');
  if (!['trialing', 'active', 'past_due'].includes(sub.status)) throw AppError.conflict(`A ${sub.status.replace('_', ' ')} subscription can’t change plan. Settle what is owed or contact the platform administrator first.`);
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId }, include: { prices: true } });
  if (!plan || plan.status !== 'active' || (publicOnly && !plan.isPublic)) throw AppError.notFound('That plan isn’t available.');
  const price = effectivePrice(plan.prices, interval, now);
  if (!price) throw AppError.badRequest(`${plan.name} has no ${interval} price.`);
  if (sub.status !== 'trialing' && price.currency !== sub.priceCurrency) throw AppError.conflict('Changing currency isn’t supported on a running subscription. Ask the platform administrator.');

  const usage = await getUsage(organizationId);
  const violations = [];
  if (exceedsLimit(usage.properties, plan.maxProperties, 0)) violations.push({ resource: 'properties', limit: plan.maxProperties, used: usage.properties });
  if (exceedsLimit(usage.users, plan.maxUsers, 0)) violations.push({ resource: 'users', limit: plan.maxUsers, used: usage.users });
  const current = { planId: sub.planId, interval: sub.interval, amount: num(sub.priceAmount) };
  const next = { planId: plan.id, interval, amount: num(price.amount) };
  const kind = classifyChange({ status: sub.status, current, next });
  const proration = kind === 'upgrade' && sub.currentPeriodStart && sub.currentPeriodEnd
    ? prorate({ periodStart: sub.currentPeriodStart, periodEnd: sub.currentPeriodEnd, now, oldAmount: current.amount, newAmount: next.amount }) : null;
  return { now, sub, plan, price, usage, violations, kind, proration, current, next };
}

export async function previewPlanChange(organizationId, planId, interval, opts = {}) {
  const c = await context(organizationId, planId, interval, opts);
  const features = featureDiff(c.sub.plan.features, c.plan.features);
  return {
    kind: c.kind, // none | trial | upgrade | scheduled
    current: { plan: c.sub.plan.name, ...c.current, currency: c.sub.priceCurrency, interval: c.sub.interval },
    next: { plan: c.plan.name, amount: c.next.amount, currency: c.price.currency, interval },
    effective: c.kind === 'upgrade' ? 'after the extra payment is confirmed' : c.kind === 'scheduled' ? `at the next renewal (${c.sub.currentPeriodEnd ? new Date(c.sub.currentPeriodEnd).toISOString().slice(0, 10) : 'end of period'})` : c.kind === 'trial' ? 'immediately (you are on the free trial)' : null,
    proration: c.proration ? { ...c.proration, currency: c.price.currency } : null,
    amountDueNow: c.kind === 'upgrade' ? Math.max(c.proration?.net ?? 0, 0) : 0,
    violations: c.violations, features, blocked: c.violations.length > 0,
    pending: c.sub.pendingPlanId ? { planId: c.sub.pendingPlanId, interval: c.sub.pendingInterval } : null,
  };
}

// Upgrade → a prorated invoice that switches the plan once paid. Downgrade / different interval → scheduled for the
// next renewal. On the free trial → applied straight away. Nothing is deleted, and a company over the new plan's
// limits can't move to it unless a platform admin explicitly allows it.
export async function requestPlanChange(organizationId, { planId, interval, allowOverLimit = false }, actor, { publicOnly = false, byPlatform = false, req } = {}) {
  const c = await context(organizationId, planId, interval, { publicOnly });
  if (c.kind === 'none') throw AppError.badRequest('That is already your plan.');
  if (c.violations.length && !(byPlatform && allowOverLimit)) {
    throw AppError.conflict('Your current usage is above that plan’s limits. Reduce it first, or choose a larger plan.', { violations: c.violations });
  }
  const name = actorName(actor);
  const { sub, plan, price } = c;
  let result;

  if (c.kind === 'trial') {
    await prisma.$transaction([
      prisma.tenantSubscription.update({ where: { id: sub.id }, data: { planId: plan.id, interval, priceAmount: price.amount, priceCurrency: price.currency, pendingPlanId: null, pendingInterval: null } }),
      prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, organizationId, type: 'plan_changed', fromPlanId: sub.planId, toPlanId: plan.id, reason: 'Changed during the trial', actorId: actor?.id ?? null, actorName: name } }),
    ]);
    result = { outcome: 'applied' };
    notifyCompanyAdmins(organizationId, ...messages.planChanged(plan.name, { amount: c.next.amount, currency: price.currency }, interval));
  } else if (c.kind === 'upgrade') {
    if (sub.status !== 'active') throw AppError.conflict('Pay the outstanding invoice first, then upgrade.');
    if (await prisma.subscriptionInvoice.count({ where: { subscriptionId: sub.id, status: 'open', kind: 'upgrade' } })) throw AppError.conflict('An upgrade invoice is already waiting for payment. Pay it or ask for it to be voided.');
    const due = Math.max(c.proration?.net ?? 0, 0);
    const now = c.now;
    const invoice = await prisma.subscriptionInvoice.create({
      data: {
        number: await nextNumber(prisma, now), organizationId, subscriptionId: sub.id, planId: plan.id, planName: `${plan.name} (upgrade)`, interval, amount: due, currency: price.currency,
        kind: 'upgrade', targetPlanId: plan.id, periodStart: now, periodEnd: sub.currentPeriodEnd ?? now, dueDate: now, createdById: actor?.id ?? null, createdByName: name,
      },
    });
    result = { outcome: 'invoice', invoiceId: invoice.id, number: invoice.number, amount: due, currency: price.currency, proration: c.proration };
    notifyCompanyAdmins(organizationId, ...messages.invoiceCreated({ number: invoice.number, amount: due, currency: price.currency, periodStart: now, periodEnd: invoice.periodEnd, dueDate: now }));
  } else {
    await prisma.$transaction([
      prisma.tenantSubscription.update({ where: { id: sub.id }, data: { pendingPlanId: plan.id, pendingInterval: interval } }),
      prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, organizationId, type: 'plan_change_scheduled', fromPlanId: sub.planId, toPlanId: plan.id, details: { interval }, actorId: actor?.id ?? null, actorName: name } }),
    ]);
    result = { outcome: 'scheduled', effective: sub.currentPeriodEnd };
  }
  invalidateAccess(organizationId);
  await platformAudit({ actor: byPlatform ? actor : { id: null, firstName: name, lastName: '', email: 'company-admin' }, action: 'subscription.plan_change_requested', targetType: 'organization', targetId: organizationId, targetLabel: plan.name, details: { kind: c.kind, interval, byPlatform, ...result }, req });
  return result;
}

export async function cancelPendingChange(organizationId, actor) {
  const sub = await prisma.tenantSubscription.findUnique({ where: { organizationId } });
  if (!sub?.pendingPlanId) throw AppError.conflict('No change is scheduled.');
  await prisma.$transaction([
    prisma.tenantSubscription.update({ where: { id: sub.id }, data: { pendingPlanId: null, pendingInterval: null } }),
    prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, organizationId, type: 'plan_change_cancelled', toPlanId: sub.pendingPlanId, actorId: actor?.id ?? null, actorName: actorName(actor) } }),
  ]);
  return { cancelled: true };
}
