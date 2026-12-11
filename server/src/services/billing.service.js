import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import { platformAudit } from './platformAudit.service.js';
import { invalidateAccess } from './subscription/accessGate.js';
import { notifyCompanyAdmins, messages } from './subscriptionNotifications.js';
import { addDays, periodEnd, nextInvoicePeriod, PAYMENT_REACTIVATES, effectivePrice, exceedsLimit, featureDiff, prorate, classifyChange } from './subscription/planRules.js';
import { getUsage } from './subscription.service.js';

const num = (d) => (d === null || d === undefined ? null : Number(d));
const actorName = (a) => (a ? `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim() || a.email : 'System');
const SYSTEM = { id: null, firstName: 'System', lastName: '', email: 'system@billing' };
const INVOICE_LEAD_DAYS = 7;

export function serializeInvoice(i) {
  return {
    id: i.id, number: i.number, organizationId: i.organizationId, organization: i.organization ?? undefined, planName: i.planName, interval: i.interval,
    amount: num(i.amount), currency: i.currency, status: i.status, kind: i.kind, targetPlanId: i.targetPlanId, periodStart: i.periodStart, periodEnd: i.periodEnd, dueDate: i.dueDate,
    paidAt: i.paidAt, voidedAt: i.voidedAt, voidReason: i.voidReason, createdAt: i.createdAt,
    overdue: i.status === 'open' && new Date(i.dueDate) < new Date(),
    payments: i.payments?.map(serializePayment),
  };
}

export function serializePayment(p) {
  return {
    id: p.id, invoiceId: p.invoiceId, invoiceNumber: p.invoice?.number, organizationId: p.organizationId, organization: p.organization ?? undefined,
    amount: num(p.amount), currency: p.currency, method: p.method, provider: p.provider, reference: p.reference, note: p.note, status: p.status,
    receivedAt: p.receivedAt, recordedByName: p.recordedByName, reversedAt: p.reversedAt, reversalReason: p.reversalReason,
  };
}

export async function nextNumber(db, now) {
  const year = now.getUTCFullYear();
  const count = await db.subscriptionInvoice.count({ where: { number: { startsWith: `INV-${year}-` } } });
  return `INV-${year}-${String(count + 1).padStart(6, '0')}`;
}

// ─────────────────────────── Invoices ───────────────────────────

// Creates the invoice for a company's next billing period at its agreed price. One invoice per period, ever:
// asking again returns the existing one instead of creating a duplicate.
export async function generateInvoice(organizationId, actor = SYSTEM, req) {
  const now = new Date();
  const sub = await prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true, organization: { select: { name: true } } } });
  if (!sub) throw AppError.notFound('This company has no subscription.');
  if (['cancelled', 'suspended'].includes(sub.status)) throw AppError.conflict(`A ${sub.status} subscription can’t be invoiced. Reactivate it first.`);
  // A change scheduled for the next renewal (a downgrade, or a different interval) is billed here, unless the
  // company has since grown past the new plan's limits — then it stays as it is.
  let target = null;
  if (sub.pendingPlanId) {
    const plan = await prisma.subscriptionPlan.findUnique({ where: { id: sub.pendingPlanId }, include: { prices: true } });
    const price = plan && plan.status !== 'archived' ? effectivePrice(plan.prices, sub.pendingInterval ?? sub.interval, now) : null;
    const usage = await getUsage(organizationId);
    const fits = plan && !exceedsLimit(usage.properties, plan.maxProperties, 0) && !exceedsLimit(usage.users, plan.maxUsers, 0);
    if (price && fits) target = { plan, price, interval: sub.pendingInterval ?? sub.interval };
    else {
      await prisma.tenantSubscription.update({ where: { id: sub.id }, data: { pendingPlanId: null, pendingInterval: null } });
      await prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, organizationId, type: 'pending_change_dropped', toPlanId: sub.pendingPlanId, reason: 'The scheduled plan is no longer available or the company is over its limits', actorName: 'System' } });
    }
  }
  const billed = target ? { ...sub, interval: target.interval } : sub;
  const { periodStart, periodEnd: end, dueDate } = nextInvoicePeriod(billed, now);

  const existing = await prisma.subscriptionInvoice.findUnique({ where: { subscriptionId_periodStart: { subscriptionId: sub.id, periodStart } } });
  if (existing) return { invoice: existing, created: false };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const invoice = await prisma.subscriptionInvoice.create({
        data: {
          number: await nextNumber(prisma, new Date(now.getTime() + attempt)), organizationId, subscriptionId: sub.id,
          planId: target ? target.plan.id : sub.planId, planName: target ? target.plan.name : sub.plan.name, targetPlanId: target ? target.plan.id : null,
          interval: target ? target.interval : sub.interval, amount: target ? target.price.amount : sub.priceAmount, currency: target ? target.price.currency : sub.priceCurrency, periodStart, periodEnd: end, dueDate,
          createdById: actor?.id ?? null, createdByName: actorName(actor),
        },
      });
      notifyCompanyAdmins(organizationId, ...messages.invoiceCreated({ number: invoice.number, amount: num(invoice.amount), currency: invoice.currency, periodStart, periodEnd: end, dueDate }));
      if (actor?.id) await platformAudit({ actor, action: 'billing.invoice_created', targetType: 'invoice', targetId: invoice.id, targetLabel: `${invoice.number} · ${sub.organization.name}`, details: { amount: num(invoice.amount), currency: invoice.currency, periodStart, periodEnd: end }, req });
      return { invoice, created: true };
    } catch (err) {
      if (err.code !== 'P2002') throw err;
      // Either another run just made this period's invoice, or the number was taken: look again, otherwise retry.
      const again = await prisma.subscriptionInvoice.findUnique({ where: { subscriptionId_periodStart: { subscriptionId: sub.id, periodStart } } });
      if (again) return { invoice: again, created: false };
    }
  }
  throw AppError.internal('Could not allocate an invoice number. Please try again.');
}

export async function voidInvoice(invoiceId, reason, actor, req) {
  const res = await prisma.subscriptionInvoice.updateMany({ where: { id: invoiceId, status: 'open' }, data: { status: 'void', voidedAt: new Date(), voidReason: reason } });
  const invoice = await prisma.subscriptionInvoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) throw AppError.notFound('Invoice not found.');
  if (res.count === 0) throw AppError.conflict(`A ${invoice.status} invoice can’t be voided.${invoice.status === 'paid' ? ' Reverse its payment first.' : ''}`);
  await platformAudit({ actor, action: 'billing.invoice_voided', targetType: 'invoice', targetId: invoiceId, targetLabel: invoice.number, details: { reason }, req });
  return serializeInvoice(invoice);
}

// ─────────────────────────── Payments ───────────────────────────

// Records a payment received outside the system (cash, bank transfer, mobile money …) against an open invoice.
// The whole invoice must be paid, in its own currency. The invoice is claimed atomically, so two admins
// recording at once, or the same reference twice, can never produce two payments.
export async function recordPayment(invoiceId, { amount, currency, method, reference, note, receivedAt, provider = 'manual' }, actor, req) {
  const when = receivedAt ?? new Date();
  const result = await prisma.$transaction(async (tx) => {
    const invoice = await tx.subscriptionInvoice.findUnique({ where: { id: invoiceId }, include: { subscription: true } });
    if (!invoice) throw AppError.notFound('Invoice not found.');
    if (invoice.status !== 'open') throw AppError.conflict(`This invoice is already ${invoice.status}.`);
    if (num(invoice.amount) !== amount) throw AppError.badRequest(`The payment must match the invoice total of ${invoice.currency} ${num(invoice.amount)}.`);
    if (invoice.currency !== currency) throw AppError.badRequest(`The invoice is in ${invoice.currency}.`);

    const claimed = await tx.subscriptionInvoice.updateMany({ where: { id: invoiceId, status: 'open' }, data: { status: 'paid', paidAt: when } });
    if (claimed.count === 0) throw AppError.conflict('This invoice was just paid.');

    let payment;
    try {
      payment = await tx.subscriptionPayment.create({
        data: {
          invoiceId, organizationId: invoice.organizationId, amount, currency, method, provider, reference: reference ?? null, note: note ?? null, receivedAt: when,
          recordedById: actor?.id ?? null, recordedByName: actorName(actor),
        },
      });
    } catch (err) {
      if (err.code === 'P2002') throw AppError.conflict('A payment with that method and reference has already been recorded for this company.');
      throw err;
    }

    const sub = invoice.subscription;
    // Paying an invoice whose period has already passed (a late payment) starts a fresh period from now.
    const now = new Date();
    const stale = invoice.periodEnd <= now;
    const newStart = stale ? now : invoice.periodStart;
    const newEnd = stale ? periodEnd(now, invoice.interval) : invoice.periodEnd;
    const extend = !sub.currentPeriodEnd || newEnd > sub.currentPeriodEnd;
    const reactivate = PAYMENT_REACTIVATES.includes(sub.status);
    // Paying an invoice that carries a target plan (an upgrade, or a scheduled change at renewal) switches the company
    // to that plan, at the price in force when the invoice was issued.
    let planSwitch = {};
    if (invoice.targetPlanId) {
      const plan = await tx.subscriptionPlan.findUnique({ where: { id: invoice.targetPlanId }, include: { prices: true } });
      const price = plan ? effectivePrice(plan.prices, invoice.interval, invoice.createdAt) : null;
      if (price) planSwitch = { planId: plan.id, interval: invoice.interval, priceAmount: price.amount, priceCurrency: price.currency, ...(sub.pendingPlanId === plan.id ? { pendingPlanId: null, pendingInterval: null } : {}) };
    }
    await tx.tenantSubscription.update({
      where: { id: sub.id },
      data: { ...(reactivate ? { status: 'active' } : {}), ...(extend ? { currentPeriodStart: newStart, currentPeriodEnd: newEnd } : {}), ...planSwitch },
    });
    if (planSwitch.planId) {
      await tx.subscriptionEvent.create({ data: { subscriptionId: sub.id, organizationId: invoice.organizationId, type: 'plan_changed', fromPlanId: sub.planId, toPlanId: planSwitch.planId, reason: `Applied on payment of ${invoice.number}`, details: { interval: invoice.interval, price: Number(planSwitch.priceAmount), previous: { planId: sub.planId, interval: sub.interval, priceAmount: Number(sub.priceAmount), priceCurrency: sub.priceCurrency, pendingPlanId: sub.pendingPlanId, pendingInterval: sub.pendingInterval } }, actorId: actor?.id ?? null, actorName: actorName(actor) } });
    }
    await tx.subscriptionEvent.create({
      data: {
        subscriptionId: sub.id, organizationId: invoice.organizationId, type: 'payment_confirmed', fromStatus: sub.status, toStatus: reactivate ? 'active' : sub.status,
        details: { invoice: invoice.number, amount, currency, method, reference }, actorId: actor?.id ?? null, actorName: actorName(actor),
      },
    });
    return { payment, invoice, reactivated: reactivate && sub.status !== 'active' };
  });

  invalidateAccess(result.invoice.organizationId);
  notifyCompanyAdmins(result.invoice.organizationId, ...messages.paymentReceived({ number: result.invoice.number, amount, currency }, result.reactivated));
  await platformAudit({
    actor, action: 'billing.payment_recorded', targetType: 'invoice', targetId: invoiceId, targetLabel: result.invoice.number,
    details: { amount, currency, method, reference, reactivated: result.reactivated }, req,
  });
  return { payment: serializePayment(result.payment), reactivated: result.reactivated };
}

// A payment is never deleted: reversing marks it reversed, reopens the invoice and winds the paid period back.
export async function reversePayment(paymentId, reason, actor, req) {
  const out = await prisma.$transaction(async (tx) => {
    const payment = await tx.subscriptionPayment.findUnique({ where: { id: paymentId }, include: { invoice: { include: { subscription: true } } } });
    if (!payment) throw AppError.notFound('Payment not found.');
    const claimed = await tx.subscriptionPayment.updateMany({ where: { id: paymentId, status: 'confirmed' }, data: { status: 'reversed', reversedAt: new Date(), reversalReason: reason } });
    if (claimed.count === 0) throw AppError.conflict('This payment has already been reversed.');
    const { invoice } = payment;
    const sub = invoice.subscription;

    // A payment that switched the company's plan is undone by putting the previous plan, interval and price back —
    // as long as the plan hasn't been changed again since, and the previous state was recorded when it was applied.
    if (invoice.targetPlanId) {
      const applied = await tx.subscriptionEvent.findFirst({ where: { subscriptionId: sub.id, type: 'plan_changed', reason: `Applied on payment of ${invoice.number}` }, orderBy: { createdAt: 'desc' } });
      const previous = applied?.details?.previous;
      if (!previous) throw AppError.conflict('This payment changed the company’s plan before the previous plan was recorded, so it can’t be reversed automatically. Assign the plan again instead.');
      if (sub.planId !== invoice.targetPlanId) throw AppError.conflict('The company’s plan has changed since this payment, so it can’t be reversed automatically.');
      await tx.tenantSubscription.update({ where: { id: sub.id }, data: { planId: previous.planId, interval: previous.interval, priceAmount: previous.priceAmount, priceCurrency: previous.priceCurrency, pendingPlanId: previous.pendingPlanId ?? null, pendingInterval: previous.pendingInterval ?? null } });
      await tx.subscriptionEvent.create({ data: { subscriptionId: sub.id, organizationId: sub.organizationId, type: 'plan_reverted', fromPlanId: invoice.targetPlanId, toPlanId: previous.planId, reason, details: { invoice: invoice.number }, actorId: actor?.id ?? null, actorName: actorName(actor) } });
    }
    await tx.subscriptionInvoice.update({ where: { id: invoice.id }, data: { status: 'open', paidAt: null } });
    let toStatus = sub.status;
    // Only a renewal invoice paid for a period; an upgrade invoice covered the rest of an already-paid one.
    if (invoice.kind === 'renewal' && sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() === invoice.periodEnd.getTime()) {
      toStatus = sub.status === 'active' && invoice.periodStart <= new Date() ? 'past_due' : sub.status;
      await tx.tenantSubscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: invoice.periodStart, status: toStatus } });
    }
    await tx.subscriptionEvent.create({
      data: { subscriptionId: sub.id, organizationId: sub.organizationId, type: 'payment_reversed', fromStatus: sub.status, toStatus, reason, details: { invoice: invoice.number }, actorId: actor?.id ?? null, actorName: actorName(actor) },
    });
    return { organizationId: sub.organizationId, invoice };
  });
  invalidateAccess(out.organizationId);
  notifyCompanyAdmins(out.organizationId, ...messages.paymentReversed({ number: out.invoice.number }));
  await platformAudit({ actor, action: 'billing.payment_reversed', targetType: 'invoice', targetId: out.invoice.id, targetLabel: out.invoice.number, details: { reason }, req });
  return { reversed: true };
}

// ─────────────────────────── Lists ───────────────────────────

const orgSelect = { select: { id: true, name: true, slug: true } };

export async function listInvoices({ organizationId, status, search, page, pageSize, skip, take }) {
  const where = {
    ...(organizationId ? { organizationId } : {}), ...(status ? { status } : {}),
    ...(search ? { OR: [{ number: { contains: search, mode: 'insensitive' } }, { planName: { contains: search, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.subscriptionInvoice.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { payments: { orderBy: { createdAt: 'desc' } } } }),
    prisma.subscriptionInvoice.count({ where }),
  ]);
  const orgs = await prisma.organization.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.organizationId))] } }, ...orgSelect });
  const byId = Object.fromEntries(orgs.map((o) => [o.id, o]));
  return { invoices: rows.map((r) => serializeInvoice({ ...r, organization: byId[r.organizationId] })), meta: buildPaginationMeta({ page, pageSize, total }) };
}

export async function listPayments({ organizationId, page, pageSize, skip, take }) {
  const where = organizationId ? { organizationId } : {};
  const [rows, total] = await Promise.all([
    prisma.subscriptionPayment.findMany({ where, orderBy: { receivedAt: 'desc' }, skip, take, include: { invoice: { select: { number: true } } } }),
    prisma.subscriptionPayment.count({ where }),
  ]);
  const orgs = await prisma.organization.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.organizationId))] } }, ...orgSelect });
  const byId = Object.fromEntries(orgs.map((o) => [o.id, o]));
  return { payments: rows.map((r) => serializePayment({ ...r, organization: byId[r.organizationId] })), meta: buildPaginationMeta({ page, pageSize, total }) };
}

// ─────────────────────────── Scheduled work (idempotent) ───────────────────────────

// Invoices each subscription whose period (or trial) ends within the next week. Paid-up free plans simply roll forward.
export async function generateDueInvoices(now = new Date()) {
  const horizon = addDays(now, INVOICE_LEAD_DAYS);
  const subs = await prisma.tenantSubscription.findMany({
    where: { OR: [{ status: 'trialing', trialEndsAt: { lte: horizon } }, { status: { in: ['active', 'past_due'] }, currentPeriodEnd: { lte: horizon } }] },
    select: { id: true, organizationId: true, status: true, interval: true, priceAmount: true, currentPeriodEnd: true },
  });
  let created = 0;
  for (const s of subs) {
    try {
      if (num(s.priceAmount) === 0) {
        if (s.status === 'active' && s.currentPeriodEnd && s.currentPeriodEnd <= now) {
          await prisma.tenantSubscription.update({ where: { id: s.id }, data: { currentPeriodStart: s.currentPeriodEnd, currentPeriodEnd: periodEnd(s.currentPeriodEnd, s.interval) } });
        }
        continue;
      }
      if ((await generateInvoice(s.organizationId)).created) created += 1;
    } catch (err) { logger.error({ err, organizationId: s.organizationId }, 'invoice generation failed'); }
  }
  if (created) logger.info({ created }, 'subscription invoices generated');
  return { created };
}

// An active subscription whose paid period has run out without a payment becomes past due; once the grace
// period passes, the access gate shuts the company out until it pays.
export async function markOverdue(now = new Date()) {
  const due = await prisma.tenantSubscription.findMany({ where: { status: 'active', currentPeriodEnd: { lt: now }, priceAmount: { gt: 0 } }, select: { id: true, organizationId: true } });
  let marked = 0;
  for (const s of due) {
    const res = await prisma.tenantSubscription.updateMany({ where: { id: s.id, status: 'active', currentPeriodEnd: { lt: now } }, data: { status: 'past_due' } });
    if (res.count === 1) {
      marked += 1;
      invalidateAccess(s.organizationId);
      notifyCompanyAdmins(s.organizationId, ...messages.pastDue(Number(process.env.SUBSCRIPTION_GRACE_DAYS ?? 3)));
      await prisma.subscriptionEvent.create({ data: { subscriptionId: s.id, organizationId: s.organizationId, type: 'status_changed', fromStatus: 'active', toStatus: 'past_due', reason: 'Billing period ended without payment', actorName: 'System' } });
    }
  }
  if (marked) logger.info({ marked }, 'subscriptions marked past due');
  return { marked };
}

// ─────────────────────────── Reminders (each sent once) ───────────────────────────

const REMINDER_DAYS = 3;

// Reminds company administrators about a trial about to end and an invoice about to fall due. Every reminder is
// recorded as a subscription event the first time it is sent, so running this hourly never repeats one.
export async function sendReminders(now = new Date()) {
  const horizon = addDays(now, REMINDER_DAYS);
  let sent = 0;

  const trials = await prisma.tenantSubscription.findMany({ where: { status: 'trialing', trialEndsAt: { gt: now, lte: horizon } }, select: { id: true, organizationId: true, trialEndsAt: true } });
  for (const t of trials) {
    if (await prisma.subscriptionEvent.count({ where: { subscriptionId: t.id, type: 'reminder_trial_ending' } })) continue;
    await prisma.subscriptionEvent.create({ data: { subscriptionId: t.id, organizationId: t.organizationId, type: 'reminder_trial_ending', actorName: 'System' } });
    notifyCompanyAdmins(t.organizationId, ...messages.trialEndingSoon(t.trialEndsAt));
    sent += 1;
  }

  const invoices = await prisma.subscriptionInvoice.findMany({ where: { status: 'open', dueDate: { lte: horizon } }, select: { id: true, number: true, organizationId: true, subscriptionId: true, amount: true, currency: true, dueDate: true } });
  for (const i of invoices) {
    if (await prisma.subscriptionEvent.count({ where: { subscriptionId: i.subscriptionId, type: 'reminder_invoice_due', details: { path: ['invoiceId'], equals: i.id } } })) continue;
    await prisma.subscriptionEvent.create({ data: { subscriptionId: i.subscriptionId, organizationId: i.organizationId, type: 'reminder_invoice_due', details: { invoiceId: i.id, number: i.number }, actorName: 'System' } });
    notifyCompanyAdmins(i.organizationId, ...messages.invoiceDueSoon({ number: i.number, amount: num(i.amount), currency: i.currency, dueDate: i.dueDate }));
    sent += 1;
  }
  if (sent) logger.info({ sent }, 'subscription reminders sent');
  return { sent };
}
