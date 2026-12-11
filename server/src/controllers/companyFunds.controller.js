import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { parsePagination } from '../utils/pagination.js';
import * as funds from '../services/companyFunds.service.js';

// The company is always the signed-in user's own (req.user.organizationId); nothing in a request can name another.
const org = (req) => req.user.organizationId;

export const getConnection = asyncHandler(async (req, res) => sendSuccess(res, { data: await funds.getConnection(org(req)) }));
export const saveConnection = asyncHandler(async (req, res) => sendSuccess(res, { data: await funds.saveConnection(org(req), req.body, req.user, req), message: 'Monime account connected.' }));
export const verifyConnection = asyncHandler(async (req, res) => sendSuccess(res, { data: await funds.verifyConnection(org(req), req.user, req) }));
export const disconnect = asyncHandler(async (req, res) => sendSuccess(res, { data: await funds.disconnect(org(req), req.user, req), message: 'Monime account disconnected.' }));
export const overview = asyncHandler(async (req, res) => sendSuccess(res, { data: await funds.getOverview(org(req), req.user) }));
export const list = asyncHandler(async (req, res) => {
  const r = await funds.listWithdrawals(org(req), req.user, parsePagination(req.query));
  sendSuccess(res, { data: r.withdrawals, meta: r.meta });
});
export const create = asyncHandler(async (req, res) => {
  const { confirm, ...rest } = req.body;
  sendSuccess(res, { statusCode: 201, data: await funds.requestWithdrawal(org(req), rest, req.user, req), message: 'Withdrawal requested.' });
});
export const sync = asyncHandler(async (req, res) => sendSuccess(res, { data: await funds.syncWithdrawal(org(req), req.params.id, req.user, req), message: 'Status refreshed.' }));
