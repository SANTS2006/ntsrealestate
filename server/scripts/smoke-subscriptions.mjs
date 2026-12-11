// Exercises the subscription services end to end against the configured database, using a throwaway
// plan and company that are removed again. Run: node scripts/smoke-subscriptions.mjs
import { prisma } from '../src/config/database.js';
import * as plans from '../src/services/plan.service.js';
import * as subs from '../src/services/subscription.service.js';
import * as platformAdmin from '../src/services/platformAdmin.service.js';
import * as data from '../src/services/dataManagement.service.js';
import * as change from '../src/services/planChange.service.js';
import { handleMonimeWebhook, reconcileOnlinePayments } from '../src/services/onlinePayment.service.js';
import { signMonimePayload } from '../src/integrations/monime/signature.js';
import * as billing from '../src/services/billing.service.js';
import { getAccessState, invalidateAccess } from '../src/services/subscription/accessGate.js';

const actor = { id: null, firstName: 'Smoke', lastName: 'Test', email: 'smoke@test.invalid' };
const tag = Date.now().toString(36);
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const throwsCode = async (fn, code) => { try { await fn(); return false; } catch (e) { return e.code === code || e.statusCode === code; } };

let orgId; const planIds = [];
try {
  // 1. plan with limits, a feature, two prices
  const a = await plans.createPlan({ code: `smoke-a-${tag}`, name: 'Smoke A', currency: 'SLE', maxProperties: 1, maxUsers: 2, trialEnabled: true, trialDays: 14, features: ['reports'], isPublic: true, prices: { monthly: 100, annual: 1000 } }, actor);
  planIds.push(a.id);
  check('plan created with current prices', a.prices.monthly.amount === 100 && a.prices.annual.amount === 1000);
  check('duplicate plan code rejected', await throwsCode(() => plans.createPlan({ code: `smoke-a-${tag}`, name: 'Dup', currency: 'SLE', trialEnabled: true, trialDays: 14, features: [], isPublic: true, prices: { monthly: 1 } }, actor), 409));

  // 2. company + 14-day trial
  const org = await prisma.organization.create({ data: { name: `Smoke ${tag}`, slug: `smoke-${tag}`, email: `smoke-${tag}@test.invalid` } });
  orgId = org.id;
  const r = await subs.assignPlanByPlatformAdmin(orgId, { planId: a.id, interval: 'monthly', startTrial: true }, actor);
  const sub = r.subscription;
  const days = Math.round((new Date(sub.trialEndsAt) - new Date(sub.trialStartedAt)) / 86400000);
  check('trial started, 14 days, status trialing', sub.status === 'trialing' && days === 14, `${days} days`);
  check('agreed price copied onto the subscription', sub.price.amount === 100 && sub.price.currency === 'SLE');

  // 3. entitlements
  check('feature in plan allowed', !(await throwsCode(() => subs.assertFeature(orgId, 'reports'), 'FEATURE_NOT_IN_PLAN')));
  check('feature missing from plan blocked', await throwsCode(() => subs.assertFeature(orgId, 'expenses'), 'FEATURE_NOT_IN_PLAN'));
  check('no subscription = unrestricted (legacy company)', (await subs.getEntitlements('00000000-0000-0000-0000-000000000000')).subscribed === false);

  // 4. property limit (1 allowed)
  await subs.assertWithinLimit(orgId, 'properties');
  await prisma.property.create({ data: { organizationId: orgId, propertyCode: `S${tag}`, name: 'Smoke property', propertyType: 'residential', address: '1 Test Street' } });
  check('second property blocked at the limit', await throwsCode(() => subs.assertWithinLimit(orgId, 'properties'), 'PLAN_LIMIT_REACHED'));
  await prisma.property.updateMany({ where: { organizationId: orgId }, data: { status: 'archived' } });
  check('archived properties do not count', !(await throwsCode(() => subs.assertWithinLimit(orgId, 'properties'), 'PLAN_LIMIT_REACHED')));

  // 4b. reminders are sent once
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { trialEndsAt: new Date(Date.now() + 2 * 86400000) } });
  await billing.sendReminders(); await billing.sendReminders();
  check('trial-ending reminder recorded exactly once', (await prisma.subscriptionEvent.count({ where: { organizationId: orgId, type: 'reminder_trial_ending' } })) === 1);
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { trialEndsAt: new Date(Date.now() + 14 * 86400000) } });

  // 5. price change keeps history and grandfathers the subscriber
  const changed = await plans.changePrice(a.id, { interval: 'monthly', amount: 150, currency: 'SLE', reason: 'Smoke test increase' }, actor);
  const after = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('plan price updated', changed.plan.prices.monthly.amount === 150);
  check('existing subscriber keeps agreed price', after.price.amount === 100);
  check('price history preserved (old + new)', changed.plan.priceHistory.length === 3 && changed.plan.priceHistory.some((p) => p.amount === 100));
  check('future-dated price is scheduled, not current', (await plans.changePrice(a.id, { interval: 'monthly', amount: 200, currency: 'SLE', effectiveFrom: new Date(Date.now() + 30 * 86400000), reason: 'Smoke test scheduled' }, actor)).plan.prices.monthly.amount === 150);

  // 6. restrictive edit needs confirmation
  check('lowering a limit with subscribers needs confirmation', await throwsCode(() => plans.updatePlan(a.id, { maxProperties: 1, features: [] }, actor), 'CONFIRMATION_REQUIRED'));
  await plans.updatePlan(a.id, { description: 'harmless edit' }, actor);

  // 7. deactivate blocks new assignment, delete blocked, archive allowed
  await plans.setPlanStatus(a.id, 'deactivate', actor);
  const org2 = await prisma.organization.create({ data: { name: `Smoke2 ${tag}`, slug: `smoke2-${tag}`, email: `smoke2-${tag}@test.invalid` } });
  check('inactive plan can’t get new subscribers', await throwsCode(() => subs.assignPlanByPlatformAdmin(org2.id, { planId: a.id, interval: 'monthly', startTrial: true }, actor), 409));
  await prisma.organization.delete({ where: { id: org2.id } });
  check('plan with subscribers can’t be deleted', await throwsCode(() => plans.deletePlan(a.id, actor), 'PLAN_IN_USE'));
  await plans.setPlanStatus(a.id, 'activate', actor);

  // 8. migration to a plan with a lower limit is blocked, then allowed when approved
  const b = await plans.createPlan({ code: `smoke-b-${tag}`, name: 'Smoke B', currency: 'SLE', maxProperties: 5, maxUsers: 5, trialEnabled: false, trialDays: 14, features: ['reports', 'expenses'], isPublic: true, prices: { monthly: 300 } }, actor);
  planIds.push(b.id);
  const preview = await plans.previewMigration(a.id, b.id);
  check('migration preview lists the company and feature diff', preview.affected.length === 1 && preview.features.added.includes('expenses'));
  const moved = await plans.migrateSubscribers({ fromPlanId: a.id, toPlanId: b.id, reprice: false, allowOverLimit: false, reason: 'Smoke migration' }, actor);
  const afterMove = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('subscriber migrated, agreed price unchanged', moved.migrated.length === 1 && afterMove.plan.id === b.id && afterMove.price.amount === 100);

  // 9. statuses and trial expiry
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
  const first = await subs.expireTrials();
  const second = await subs.expireTrials();
  const expired = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('trial expires automatically, once (idempotent)', expired.status === 'expired' && first.expired >= 1 && second.expired === 0);
  check('invalid status transition rejected (expired → past_due)', await throwsCode(() => subs.setSubscriptionStatus(orgId, 'past_due', 'nope', actor), 'CONFLICT'));
  await subs.setSubscriptionStatus(orgId, 'active', 'Smoke payment confirmed', actor);
  check('expired subscription can be reactivated', (await subs.getOrganizationSubscription(orgId)).subscription.status === 'active');

  // 9b. invoices, manual payments, reversal, void, access gate
  const inv1 = await billing.generateInvoice(orgId, actor);
  const again = await billing.generateInvoice(orgId, actor);
  check('invoice created at the agreed price', inv1.created && Number(inv1.invoice.amount) === 100 && inv1.invoice.status === 'open');
  check('same period can’t be invoiced twice', !again.created && again.invoice.id === inv1.invoice.id);
  check('payment must match the invoice total', await throwsCode(() => billing.recordPayment(inv1.invoice.id, { amount: 50, currency: 'SLE', method: 'bank_transfer', reference: 'REF-1' }, actor), 400));
  check('payment currency must match', await throwsCode(() => billing.recordPayment(inv1.invoice.id, { amount: 100, currency: 'USD', method: 'bank_transfer', reference: 'REF-1' }, actor), 400));
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { status: 'past_due', currentPeriodEnd: new Date(Date.now() - 10 * 86400000) } });
  invalidateAccess(orgId);
  check('past due beyond the grace period blocks access', (await getAccessState(orgId)).blocked === true);
  const paid = await billing.recordPayment(inv1.invoice.id, { amount: 100, currency: 'SLE', method: 'bank_transfer', reference: 'REF-1' }, actor);
  const afterPay = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('payment recorded and company reactivated', paid.reactivated && afterPay.status === 'active' && (await getAccessState(orgId)).blocked === false);
  check('an invoice can’t be paid twice', await throwsCode(() => billing.recordPayment(inv1.invoice.id, { amount: 100, currency: 'SLE', method: 'bank_transfer', reference: 'REF-2' }, actor), 409));
  check('a paid invoice can’t be voided', await throwsCode(() => billing.voidInvoice(inv1.invoice.id, 'nope', actor), 409));
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { currentPeriodEnd: afterPay.currentPeriodEnd } });
  const inv2 = await billing.generateInvoice(orgId, actor);
  check('next period gets its own invoice', inv2.created && inv2.invoice.id !== inv1.invoice.id && inv2.invoice.periodStart.getTime() === new Date(afterPay.currentPeriodEnd).getTime());
  check('the same bank reference can’t be reused', await throwsCode(() => billing.recordPayment(inv2.invoice.id, { amount: 100, currency: 'SLE', method: 'bank_transfer', reference: 'REF-1' }, actor), 409));
  check('failed duplicate left the invoice open', (await prisma.subscriptionInvoice.findUnique({ where: { id: inv2.invoice.id } })).status === 'open');
  await billing.reversePayment(paid.payment.id, 'Smoke reversal', actor);
  check('reversal reopens the invoice, keeps the payment record', (await prisma.subscriptionInvoice.findUnique({ where: { id: inv1.invoice.id } })).status === 'open' && (await prisma.subscriptionPayment.findUnique({ where: { id: paid.payment.id } })).status === 'reversed');
  check('a reversal can’t be repeated', await throwsCode(() => billing.reversePayment(paid.payment.id, 'again', actor), 409));
  await billing.voidInvoice(inv2.invoice.id, 'Smoke void', actor);
  check('open invoice can be voided', (await prisma.subscriptionInvoice.findUnique({ where: { id: inv2.invoice.id } })).status === 'void');
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { status: 'active', currentPeriodEnd: new Date(Date.now() - 86400000) } });
  const m1 = await billing.markOverdue(); const m2 = await billing.markOverdue();
  check('lapsed period marked past due once (idempotent)', m1.marked >= 1 && m2.marked === 0 && (await subs.getOrganizationSubscription(orgId)).subscription.status === 'past_due');
  await subs.setSubscriptionStatus(orgId, 'active', 'Smoke restore', actor);

  // 9c. company lifecycle: suspend, delete, restore, history
  check('suspending needs a reason', await throwsCode(() => platformAdmin.setOrganizationStatusByPlatformAdmin(orgId, 'suspended', actor, undefined, undefined), 400));
  const susp = await platformAdmin.setOrganizationStatusByPlatformAdmin(orgId, 'suspended', actor, undefined, 'Smoke suspension');
  check('company suspended with reason recorded', susp.status === 'suspended' && susp.statusReason === 'Smoke suspension');
  check('a suspended company can be soft-deleted', (await platformAdmin.setOrganizationStatusByPlatformAdmin(orgId, 'deleted', actor, undefined, 'Smoke delete')).status === 'deleted');
  check('a deleted company can’t be suspended directly', await throwsCode(() => platformAdmin.setOrganizationStatusByPlatformAdmin(orgId, 'suspended', actor, undefined, 'nope'), 409));
  const restored = await platformAdmin.setOrganizationStatusByPlatformAdmin(orgId, 'active', actor);
  check('deleted company restored, data intact', restored.status === 'active' && (await prisma.property.count({ where: { organizationId: orgId } })) === 1 && (await subs.getOrganizationSubscription(orgId)).subscribed);
  check('every change is in the status history', (await prisma.organizationStatusHistory.count({ where: { organizationId: orgId } })) === 3);

  // 9d. simultaneous creations can't pass the limit (plan B allows 5 properties)
  const attempt = (i) => prisma.$transaction(async (tx) => {
    await subs.lockOrganization(tx, orgId);
    await subs.assertWithinLimit(orgId, 'properties', 1, tx);
    return tx.property.create({ data: { organizationId: orgId, propertyCode: `R${tag}${i}`, name: 'Race ' + i, propertyType: 'residential', address: '1 Race Road' } });
  }, { timeout: 30000 });
  const raced = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => attempt(i)));
  const ok = raced.filter((r) => r.status === 'fulfilled').length;
  const blocked = raced.filter((r) => r.status === 'rejected' && r.reason?.code === 'PLAN_LIMIT_REACHED').length;
  check('8 simultaneous creations against a limit of 5: exactly 5 succeed', ok === 5 && blocked === 3, `ok=${ok} blocked=${blocked}`);

  // 9e. global data management
  const owner = await prisma.owner.create({ data: { organizationId: orgId, name: 'Smoke Owner', email: 'owner@test.invalid' } });
  const ownedProp = await prisma.property.create({ data: { organizationId: orgId, ownerId: owner.id, propertyCode: `O${tag}`, name: 'Owned', propertyType: 'residential', address: '2 Test Street' } });
  const edited = await data.updateRecord('owners', owner.id, { changes: { name: 'Smoke Owner Renamed', phone: '+23200000000' }, reason: 'Smoke correction' }, actor);
  check('record edited, shown with its company', edited.values.name === 'Smoke Owner Renamed' && edited.organization.id === orgId);
  check('edit history keeps before and after', edited.history[0]?.details?.before?.name === 'Smoke Owner' && edited.history[0]?.details?.after?.name === 'Smoke Owner Renamed');
  check('fields outside the allow-list are refused', await throwsCode(() => data.updateRecord('owners', owner.id, { changes: { organizationId: '00000000-0000-0000-0000-000000000000' }, reason: 'x' }, actor), 400));
  check('an invalid email is refused', await throwsCode(() => data.updateRecord('owners', owner.id, { changes: { email: 'nope' }, reason: 'x' }, actor), 400));
  check('owner with an active property can’t be removed', await throwsCode(() => data.setArchived('owners', owner.id, true, 'Smoke', actor), 409));
  await data.setArchived('properties', ownedProp.id, true, 'Smoke archive', actor);
  const gone = await data.setArchived('owners', owner.id, true, 'Smoke archive', actor);
  check('record removed by archiving, data kept', gone.archived === true && (await prisma.owner.count({ where: { id: owner.id } })) === 1);
  check('removing twice is refused', await throwsCode(() => data.setArchived('owners', owner.id, true, 'Smoke', actor), 409));
  const back = await data.setArchived('owners', owner.id, false, 'Smoke restore', actor);
  check('record restored', back.archived === false && back.values.status === 'active');
  check('financial records can’t be edited or removed', await throwsCode(() => data.updateRecord('invoices', owner.id, { changes: {}, reason: 'x' }, actor), 409) && await throwsCode(() => data.setArchived('payments', owner.id, true, 'x', actor), 409));
  const listed = await data.listRecords('owners', { organizationId: orgId, page: 1, pageSize: 10, skip: 0, take: 10 });
  check('records listed per company', listed.records.length === 1 && listed.records[0].organization.id === orgId);
  check('removals are listed with reason and admin', (await data.listRemovals({ page: 1, pageSize: 50, skip: 0, take: 50 })).removals.some((r) => r.recordId === owner.id && r.reason === 'Smoke archive'));
  await prisma.owner.updateMany({ where: { organizationId: orgId }, data: { status: 'inactive' } });

  // 9f. plan changes: prorated upgrade, checked and scheduled downgrade
  const planC = await plans.createPlan({ code: `smoke-c2-${tag}`, name: 'Smoke C2', currency: 'SLE', maxProperties: 10, maxUsers: 10, trialEnabled: false, trialDays: 14, features: ['reports', 'expenses'], isPublic: true, prices: { monthly: 500, annual: 5000 } }, actor);
  planIds.push(planC.id);
  const up = await change.previewPlanChange(orgId, planC.id, 'monthly');
  check('preview: higher price on the same interval is an upgrade with a prorated amount', up.kind === 'upgrade' && up.amountDueNow > 0 && up.amountDueNow < 400 && up.proration.fraction > 0.9);
  const upReq = await change.requestPlanChange(orgId, { planId: planC.id, interval: 'monthly' }, actor, { byPlatform: true });
  const stillOld = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('upgrade creates an invoice and does not apply until paid', upReq.outcome === 'invoice' && stillOld.plan.id === b.id);
  check('a second upgrade can’t be requested while one is unpaid', await throwsCode(() => change.requestPlanChange(orgId, { planId: planC.id, interval: 'monthly' }, actor, { byPlatform: true }), 409));
  const periodBefore = stillOld.currentPeriodEnd;
  await billing.recordPayment(upReq.invoiceId, { amount: upReq.amount, currency: 'SLE', method: 'mobile_money', reference: 'UPG-1' }, actor);
  const upgraded = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('paying the upgrade switches the plan at the new price, period unchanged', upgraded.plan.id === planC.id && upgraded.price.amount === 500 && String(new Date(upgraded.currentPeriodEnd)) === String(new Date(periodBefore)));
  const upPay = await prisma.subscriptionPayment.findFirst({ where: { organizationId: orgId, reference: 'UPG-1' } });
  await billing.reversePayment(upPay.id, 'Smoke upgrade reversal', actor);
  const reverted = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('reversing an upgrade payment restores the previous plan and price, and keeps the paid period', reverted.plan.id === b.id && reverted.price.amount === 100 && String(new Date(reverted.currentPeriodEnd)) === String(new Date(periodBefore)) && reverted.status === 'active');
  check('the upgrade invoice is open again', (await prisma.subscriptionInvoice.findUnique({ where: { id: upReq.invoiceId } })).status === 'open');
  await billing.recordPayment(upReq.invoiceId, { amount: upReq.amount, currency: 'SLE', method: 'mobile_money', reference: 'UPG-2' }, actor);
  check('paying it again re-applies the upgrade', (await subs.getOrganizationSubscription(orgId)).subscription.plan.id === planC.id);
  const down = await change.previewPlanChange(orgId, a.id, 'monthly');
  check('preview: moving to a plan with a lower limit is blocked while over it', down.kind === 'scheduled' && down.blocked === true && down.violations.some((v) => v.resource === 'properties'));
  check('a blocked downgrade can’t be requested', await throwsCode(() => change.requestPlanChange(orgId, { planId: a.id, interval: 'monthly' }, actor, { byPlatform: false }), 409));
  await prisma.property.updateMany({ where: { organizationId: orgId }, data: { status: 'archived' } });
  const sched = await change.requestPlanChange(orgId, { planId: a.id, interval: 'monthly' }, actor, { byPlatform: false });
  const pending = await prisma.tenantSubscription.findUnique({ where: { organizationId: orgId } });
  check('downgrade within limits is scheduled for renewal, nothing changes yet', sched.outcome === 'scheduled' && pending.pendingPlanId === a.id && pending.planId === planC.id);
  await prisma.tenantSubscription.update({ where: { organizationId: orgId }, data: { currentPeriodEnd: new Date(Date.now() + 2 * 86400000) } });
  const renewal = await billing.generateInvoice(orgId, actor);
  check('renewal invoice bills the scheduled plan', renewal.created && renewal.invoice.targetPlanId === a.id && Number(renewal.invoice.amount) === 150);
  await billing.recordPayment(renewal.invoice.id, { amount: 150, currency: 'SLE', method: 'bank_transfer', reference: 'DOWN-1' }, actor);
  const downgraded = (await subs.getOrganizationSubscription(orgId)).subscription;
  check('paying the renewal applies the downgrade and clears the schedule', downgraded.plan.id === a.id && downgraded.price.amount === 150 && (await prisma.tenantSubscription.findUnique({ where: { organizationId: orgId } })).pendingPlanId === null);

  // 9g. Monime webhook: verified, independently confirmed, idempotent
  const mInv = (await billing.generateInvoice(orgId, actor)).invoice;
  const mSecret = 'smoke-webhook-secret-0123456789';
  const mConfig = { token: 'mon_test_smoketoken', spaceId: 'spc-smoke', base: 'https://api.example.test' };
  const mBody = Buffer.from(JSON.stringify({ apiVersion: 'caph.2025-08-23', event: { id: 'wke-1', name: 'checkout_session.completed', timestamp: String(Math.floor(Date.now() / 1000)) }, object: { id: 'sps-smoke-1', type: 'checkout_session' }, data: { id: 'sps-smoke-1' } }));
  const sessionFor = (value, status = 'completed', currency = 'SLE') => async () => ({ ok: true, status: 200, json: async () => ({ success: true, messages: [], result: { id: 'sps-smoke-1', status, reference: mInv.id, lineItems: { data: [{ type: 'custom', quantity: 1, price: { currency, value } }] } } }) });
  const hook = (over = {}) => handleMonimeWebhook({ rawBody: mBody, signatureHeader: signMonimePayload({ rawBody: mBody, secret: mSecret }), secret: mSecret, config: mConfig, fetchImpl: sessionFor(Number(mInv.amount) * 100), ...over });
  check('a webhook with a bad signature is rejected', await throwsCode(() => hook({ signatureHeader: 't=1,v1=AAAA' }), 401));
  check('a completed event whose session isn’t completed pays nothing', (await hook({ fetchImpl: sessionFor(Number(mInv.amount) * 100, 'pending') })).handled === false && (await prisma.subscriptionInvoice.findUnique({ where: { id: mInv.id } })).status === 'open');
  check('a payment of the wrong amount is not recorded', (await hook({ fetchImpl: sessionFor(100) })).reason === 'amount mismatch' && (await prisma.subscriptionInvoice.findUnique({ where: { id: mInv.id } })).status === 'open');
  const okHook = await hook();
  const paidInv = await prisma.subscriptionInvoice.findUnique({ where: { id: mInv.id } });
  const monimePay = await prisma.subscriptionPayment.findFirst({ where: { invoiceId: mInv.id } });
  check('a verified, confirmed payment marks the invoice paid (provider monime)', okHook.handled && paidInv.status === 'paid' && monimePay.provider === 'monime' && monimePay.reference === 'sps-smoke-1');
  const replay = await hook();
  check('replaying the webhook records nothing twice', replay.duplicate === true && (await prisma.subscriptionPayment.count({ where: { invoiceId: mInv.id } })) === 1);

  // 9h. reconciliation finds a paid checkout whose webhook never arrived
  const inv3 = (await billing.generateInvoice(orgId, actor)).invoice;
  const sess2 = { ok: true, status: 200, json: async () => ({ success: true, messages: [], result: { id: 'sps-smoke-2', status: 'completed', reference: inv3.id, lineItems: { data: [{ type: 'custom', quantity: 1, price: { currency: inv3.currency, value: Number(inv3.amount) * 100 } }] } } }) };
  await prisma.onlinePaymentSession.create({ data: { sessionId: 'sps-smoke-2', invoiceId: inv3.id, organizationId: orgId, createdAt: new Date(Date.now() - 10 * 60000) } });
  const rec = await reconcileOnlinePayments({ config: mConfig, fetchImpl: async () => sess2 });
  check('reconciliation records a payment Monime says was completed', rec.paid === 1 && (await prisma.subscriptionInvoice.findUnique({ where: { id: inv3.id } })).status === 'paid');
  const rec2 = await reconcileOnlinePayments({ config: mConfig, fetchImpl: async () => sess2 });
  check('a second reconciliation run finds nothing to do', rec2.checked === 0 && (await prisma.onlinePaymentSession.findUnique({ where: { sessionId: 'sps-smoke-2' } })).status === 'completed');
  const reversedHook = await (async () => { await billing.reversePayment(monimePay.id, 'Smoke: admin reverses the first online payment', actor); return hook(); })();
  check('a payment an admin reversed is not silently re-recorded by a replayed webhook', reversedHook.duplicate === true && (await prisma.subscriptionInvoice.findUnique({ where: { id: mInv.id } })).status === 'open');

  // 10. a plan that was never used can be deleted
  const c = await plans.createPlan({ code: `smoke-c-${tag}`, name: 'Smoke C', currency: 'SLE', trialEnabled: true, trialDays: 14, features: [], isPublic: true, prices: { monthly: 1 } }, actor);
  await plans.deletePlan(c.id, actor);
  check('unused plan can be deleted', (await prisma.subscriptionPlan.findUnique({ where: { id: c.id } })) === null);

  const analytics = await plans.planAnalytics();
  check('analytics reflects real rows', analytics.plans.some((p) => p.planId === a.id && p.subscribers === 1 && p.active === 1));
} catch (err) {
  console.error('ERROR', err);
  results.push(false);
} finally {
  if (orgId) {
    await prisma.property.updateMany({ where: { organizationId: orgId }, data: { ownerId: null } }).catch(() => {});
    await prisma.owner.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.onlinePaymentSession.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.organizationStatusHistory.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.subscriptionPayment.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.subscriptionInvoice.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.property.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch((e) => console.error('cleanup org failed', e.message));
  }
  await prisma.subscriptionEvent.deleteMany({ where: { OR: [{ organizationId: orgId ?? '00000000-0000-0000-0000-000000000000' }] } }).catch(() => {});
  if (planIds.length) await prisma.subscriptionPlan.deleteMany({ where: { id: { in: planIds } } }).catch(() => {});
  await prisma.platformAuditLog.deleteMany({ where: { actorEmail: actor.email } }).catch(() => {});
  await prisma.$disconnect();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
