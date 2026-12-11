import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { parsePagination } from '../utils/pagination.js';
import * as w from '../services/platformWithdrawal.service.js';

const as = (req) => req.platformAdmin;

export const overview = asyncHandler(async (req, res) => sendSuccess(res, { data: await w.getOverview() }));
export const list = asyncHandler(async (req, res) => {
  const r = await w.listWithdrawals(parsePagination(req.query));
  sendSuccess(res, { data: r.withdrawals, meta: r.meta });
});
export const create = asyncHandler(async (req, res) => {
  const { password, confirm, ...rest } = req.body;
  sendSuccess(res, { statusCode: 201, data: await w.requestWithdrawal({ ...rest, password }, as(req), req), message: 'Withdrawal requested.' });
});
export const sync = asyncHandler(async (req, res) => sendSuccess(res, { data: await w.syncWithdrawal(req.params.id, as(req), req), message: 'Status refreshed.' }));
export const exportCsv = asyncHandler(async (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="withdrawals.csv"');
  res.send(await w.withdrawalsCsv());
});
