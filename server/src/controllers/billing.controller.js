import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { parsePagination } from '../utils/pagination.js';
import * as billing from '../services/billing.service.js';
import * as change from '../services/planChange.service.js';
import { startOnlinePayment, onlinePaymentsEnabled } from '../services/onlinePayment.service.js';
import { getPlatformAnalytics } from '../services/platformAnalytics.service.js';

const as = (req) => req.platformAdmin;
const page = (req) => parsePagination(req.query);

// ── Platform admin ──
export const listInvoices = asyncHandler(async (req, res) => {
  const r = await billing.listInvoices({ ...page(req), organizationId: req.query.organizationId, status: req.query.status, search: req.query.search || undefined });
  sendSuccess(res, { data: r.invoices, meta: r.meta });
});
export const listPayments = asyncHandler(async (req, res) => {
  const r = await billing.listPayments({ ...page(req), organizationId: req.query.organizationId });
  sendSuccess(res, { data: r.payments, meta: r.meta });
});
export const generateInvoice = asyncHandler(async (req, res) => {
  const { invoice, created } = await billing.generateInvoice(req.body.organizationId, as(req), req);
  sendSuccess(res, { statusCode: created ? 201 : 200, data: billing.serializeInvoice(invoice), message: created ? 'Invoice created.' : 'This period already has an invoice.' });
});
export const recordPayment = asyncHandler(async (req, res) => sendSuccess(res, { statusCode: 201, data: await billing.recordPayment(req.params.id, req.body, as(req), req), message: 'Payment recorded.' }));
export const voidInvoice = asyncHandler(async (req, res) => sendSuccess(res, { data: await billing.voidInvoice(req.params.id, req.body.reason, as(req), req), message: 'Invoice voided.' }));
export const reversePayment = asyncHandler(async (req, res) => sendSuccess(res, { data: await billing.reversePayment(req.params.id, req.body.reason, as(req), req), message: 'Payment reversed.' }));

export const analytics = asyncHandler(async (req, res) => {
  const { days, from, to } = req.query;
  sendSuccess(res, { data: await getPlatformAnalytics({ days: days ? Number(days) : undefined, from, to }) });
});

// ── A company's own administrators (always scoped to their organization) ──
export const myInvoices = asyncHandler(async (req, res) => {
  const r = await billing.listInvoices({ ...page(req), organizationId: req.user.organizationId });
  sendSuccess(res, { data: r.invoices, meta: r.meta });
});
export const myPayments = asyncHandler(async (req, res) => {
  const r = await billing.listPayments({ ...page(req), organizationId: req.user.organizationId });
  sendSuccess(res, { data: r.payments, meta: r.meta });
});

export const onlinePaymentStatus = asyncHandler(async (req, res) => sendSuccess(res, { data: { enabled: onlinePaymentsEnabled() } }));
export const payOnline = asyncHandler(async (req, res) => sendSuccess(res, { data: await startOnlinePayment(req.params.id, req.user.organizationId) }));

// ── Plan changes ──

export const availablePlans = asyncHandler(async (req, res) => sendSuccess(res, { data: await change.listAvailablePlans(req.user.organizationId) }));
export const myChangePreview = asyncHandler(async (req, res) => sendSuccess(res, { data: await change.previewPlanChange(req.user.organizationId, req.query.planId, req.query.interval, { publicOnly: true }) }));
export const myChangePlan = asyncHandler(async (req, res) => sendSuccess(res, {
  data: await change.requestPlanChange(req.user.organizationId, req.body, { id: req.user.id, firstName: 'Company', lastName: 'administrator', email: 'company-admin' }, { publicOnly: true, req }), message: 'Plan change requested.',
}));
export const myCancelPending = asyncHandler(async (req, res) => sendSuccess(res, { data: await change.cancelPendingChange(req.user.organizationId, null), message: 'Scheduled change cancelled.' }));

export const orgChangePreview = asyncHandler(async (req, res) => sendSuccess(res, { data: await change.previewPlanChange(req.params.id, req.query.planId, req.query.interval) }));
export const orgChangePlan = asyncHandler(async (req, res) => sendSuccess(res, { data: await change.requestPlanChange(req.params.id, req.body, as(req), { byPlatform: true, req }), message: 'Plan change requested.' }));
export const orgCancelPending = asyncHandler(async (req, res) => sendSuccess(res, { data: await change.cancelPendingChange(req.params.id, as(req)), message: 'Scheduled change cancelled.' }));
