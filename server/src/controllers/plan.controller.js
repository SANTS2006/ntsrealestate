import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { PLAN_FEATURES } from '../constants/planFeatures.js';
import * as plans from '../services/plan.service.js';
import * as subs from '../services/subscription.service.js';

const as = (req) => req.platformAdmin;

// ── Platform admin: plans ──
export const features = asyncHandler(async (req, res) => sendSuccess(res, { data: PLAN_FEATURES }));
export const list = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.listPlans({ status: req.query.status }) }));
export const get = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.getPlan(req.params.id) }));
export const analytics = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.planAnalytics() }));
export const create = asyncHandler(async (req, res) => sendSuccess(res, { statusCode: 201, data: await plans.createPlan(req.body, as(req), req), message: 'Plan created.' }));
export const update = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.updatePlan(req.params.id, req.body, as(req), req), message: 'Plan updated.' }));
export const changePrice = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.changePrice(req.params.id, req.body, as(req), req), message: 'Price updated. Existing subscribers keep their agreed price.' }));
export const setStatus = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.setPlanStatus(req.params.id, req.body.action, as(req), req), message: 'Plan updated.' }));
export const remove = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.deletePlan(req.params.id, as(req), req), message: 'Plan deleted.' }));
export const subscribers = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.listPlanSubscribers(req.params.id) }));
export const migrationPreview = asyncHandler(async (req, res) => sendSuccess(res, { data: await plans.previewMigration(req.params.id, req.query.toPlanId) }));
export const migrate = asyncHandler(async (req, res) => {
  const { toPlanId, ...rest } = req.body;
  sendSuccess(res, { data: await plans.migrateSubscribers({ fromPlanId: req.params.id, toPlanId, ...rest }, as(req), req), message: 'Migration finished.' });
});

// ── Platform admin: a company's subscription ──
export const getSubscription = asyncHandler(async (req, res) => sendSuccess(res, { data: await subs.getOrganizationSubscription(req.params.id) }));
export const assignPlan = asyncHandler(async (req, res) => {
  const { planId, ...rest } = req.body;
  sendSuccess(res, { data: await subs.assignPlanByPlatformAdmin(req.params.id, { planId, ...rest }, as(req), req), message: 'Subscription updated.' });
});
export const setSubscriptionStatus = asyncHandler(async (req, res) => sendSuccess(res, { data: await subs.setSubscriptionStatus(req.params.id, req.body.status, req.body.reason, as(req), req), message: 'Subscription status updated.' }));

// ── A company's own administrators ──
export const mySubscription = asyncHandler(async (req, res) => sendSuccess(res, { data: await subs.getMySubscription(req.user.organizationId) }));
