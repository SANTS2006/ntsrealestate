import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { parsePagination } from '../utils/pagination.js';
import * as data from '../services/dataManagement.service.js';

const as = (req) => req.platformAdmin;

export const modules = asyncHandler(async (req, res) => sendSuccess(res, { data: data.listModules() }));
export const list = asyncHandler(async (req, res) => {
  const r = await data.listRecords(req.params.module, { ...parsePagination(req.query), organizationId: req.query.organizationId, search: req.query.search || undefined, archived: req.query.archived });
  sendSuccess(res, { data: r.records, meta: r.meta });
});
export const get = asyncHandler(async (req, res) => {
  const { _org, ...rest } = await data.getRecord(req.params.module, req.params.id);
  sendSuccess(res, { data: rest });
});
export const update = asyncHandler(async (req, res) => {
  const { _org, ...rest } = await data.updateRecord(req.params.module, req.params.id, req.body, as(req), req);
  sendSuccess(res, { data: rest, message: 'Record updated.' });
});
export const archive = asyncHandler(async (req, res) => {
  const { _org, ...rest } = await data.setArchived(req.params.module, req.params.id, true, req.body.reason, as(req), req);
  sendSuccess(res, { data: rest, message: 'Record removed. It can be restored.' });
});
export const restore = asyncHandler(async (req, res) => {
  const { _org, ...rest } = await data.setArchived(req.params.module, req.params.id, false, req.body.reason, as(req), req);
  sendSuccess(res, { data: rest, message: 'Record restored.' });
});
export const removals = asyncHandler(async (req, res) => {
  const r = await data.listRemovals(parsePagination(req.query));
  sendSuccess(res, { data: r.removals, meta: r.meta });
});
