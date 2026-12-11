import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { parsePagination } from '../utils/pagination.js';
import * as billing from '../services/billing.service.js';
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
