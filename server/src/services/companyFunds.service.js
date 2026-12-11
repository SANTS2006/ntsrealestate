import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import { verifyPassword } from '../auth/password.js';
import { encryptSecret, decryptSecret } from '../auth/crypto.js';
import { getFinancialAccountBalance, createPayout, getPayout, fromMinorUnits } from '../integrations/monime/client.js';
import { normalizeDestination, buildPayoutBody, maskDestination, mapPayoutStatus } from '../integrations/monime/payout.js';
import { verifyMonimeSignature } from '../integrations/monime/signature.js';
import { audit } from './audit.service.js';

// A company's own money, in a Monime account that belongs to the company. Everything here is scoped to ONE company id
// that the server takes from the signed-in user (or from a verified webhook), never from anything the client sends.
// The platform's money is separate (platformWithdrawal.service.js) and can't be reached from here: a company can't
// connect the platform's Space, and the company's token only ever works on the company's own Space.
const RESERVING = ['requested', 'processing', 'needs_review'];
const RETRY_AFTER_MS = 30_000;
const KEY_LIFETIME_MS = 23 * 60 * 60 * 1000;
const TOKEN = /^mon_(test_)?[A-Za-z0-9._-]{8,200}$/;
const SPACE = /^spc-[A-Za-z0-9._-]{1,60}$/;
const ACCOUNT = /^fac-[A-Za-z0-9._-]{1,90}$/;
const num = (d) => Number(d);
const round2 = (n) => Math.round(n * 100) / 100;
const nameOf = (u) => u?.name ?? (`${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim() || u?.email || 'Company administrator');

function requireAdministrator(user) {
  if (!user?.roles?.includes('administrator')) throw AppError.forbidden('Only a company administrator can manage the company’s funds.');
}

export function viewConnection(c) {
  if (!c) return { connected: false };
  return {
    connected: true, spaceId: c.spaceId, financialAccountId: c.financialAccountId, tokenHint: `••••${c.tokenHint}`, hasWebhookSecret: Boolean(c.webhookSecretEnc),
    status: c.status, lastVerifiedAt: c.lastVerifiedAt, lastError: c.lastError, updatedByName: c.updatedByName, updatedAt: c.updatedAt,
  };
}

// The connection's decrypted credentials, only ever held in memory for the duration of one call.
async function callOpts(organizationId, opts) {
  if (opts.config) return opts; // supplied by tests
  const c = await prisma.companyMonimeConnection.findUnique({ where: { organizationId } });
  if (!c) throw new AppError('FUNDS_NOT_CONNECTED', 'Connect your Monime account first.', 409);
  return { fetchImpl: opts.fetchImpl, accountId: c.financialAccountId, config: { token: decryptSecret(c.accessTokenEnc), spaceId: c.spaceId, base: env.MONIME_API_BASE, version: env.MONIME_API_VERSION } };
}

async function readBalance(o) {
  const account = await getFinancialAccountBalance(o.accountId, o);
  const available = account?.balance?.available;
  if (!available || typeof available.value !== 'number') throw new AppError('BALANCE_UNAVAILABLE', 'The account balance could not be read.', 502);
  return { currency: available.currency ?? account.currency, amount: fromMinorUnits(available.value) };
}

const monimeProblem = (err) => (err.code === 'ONLINE_PAYMENTS_UNREACHABLE' ? 'Monime could not be reached. Try again in a moment.' : 'Monime did not accept these details. Check the Space ID, access token and account ID, and that the token can read the account.');

// ─────────────────────────── Connection ───────────────────────────

export async function getConnection(organizationId) {
  return viewConnection(await prisma.companyMonimeConnection.findUnique({ where: { organizationId } }));
}

// Connects (or rotates the credentials of) the company's own Monime account. The details are checked against Monime
// before anything is saved; the token is stored encrypted and is never returned again.
export async function saveConnection(organizationId, { spaceId, accessToken, financialAccountId, webhookSecret }, user, req, opts = {}) {
  requireAdministrator(user);
  if (!SPACE.test(spaceId ?? '')) throw AppError.badRequest('The Space ID looks like spc-…');
  if (!ACCOUNT.test(financialAccountId ?? '')) throw AppError.badRequest('The financial account ID looks like fac-…');
  if (accessToken !== undefined && !TOKEN.test(accessToken)) throw AppError.badRequest('That doesn’t look like a Monime access token (it starts with mon_).');
  if (webhookSecret && String(webhookSecret).length < 16) throw AppError.badRequest('The webhook secret must be at least 16 characters.');
  // The platform's own account can never be connected as a company's.
  if (spaceId === env.MONIME_SPACE_ID || financialAccountId === env.MONIME_FINANCIAL_ACCOUNT_ID) throw AppError.badRequest('That account belongs to the platform. Connect your company’s own Monime account.');

  const existing = await prisma.companyMonimeConnection.findUnique({ where: { organizationId } });
  const token = accessToken ?? (existing ? decryptSecret(existing.accessTokenEnc) : null);
  if (!token) throw AppError.badRequest('Enter your Monime access token.');
  const taken = await prisma.companyMonimeConnection.findFirst({ where: { spaceId, organizationId: { not: organizationId } }, select: { id: true } });
  if (taken) throw AppError.conflict('That Monime Space is already connected to another company.');

  const o = { fetchImpl: opts.fetchImpl, accountId: financialAccountId, config: opts.config ?? { token, spaceId, base: env.MONIME_API_BASE, version: env.MONIME_API_VERSION } };
  try { await readBalance(o); } catch (err) { throw AppError.badRequest(monimeProblem(err)); }

  const data = {
    spaceId, financialAccountId, accessTokenEnc: encryptSecret(token), tokenHint: token.slice(-4), status: 'connected', lastVerifiedAt: new Date(), lastError: null,
    updatedById: user.id ?? null, updatedByName: nameOf(user),
    ...(webhookSecret === '' ? { webhookSecretEnc: null } : webhookSecret ? { webhookSecretEnc: encryptSecret(webhookSecret) } : {}),
  };
  let saved;
  try {
    saved = existing ? await prisma.companyMonimeConnection.update({ where: { organizationId }, data }) : await prisma.companyMonimeConnection.create({ data: { organizationId, ...data } });
  } catch (err) {
    if (err.code === 'P2002') throw AppError.conflict('That Monime Space is already connected to another company.');
    throw err;
  }
  // Only hints go into the audit trail, never the token or secret.
  await audit({ organizationId, userId: user.id ?? null, action: existing ? 'funds.connection_updated' : 'funds.connected', entityType: 'monime_connection', entityId: saved.id, newValues: { spaceId, financialAccountId, tokenHint: saved.tokenHint, tokenRotated: accessToken !== undefined, hasWebhookSecret: Boolean(saved.webhookSecretEnc) }, req });
  return viewConnection(saved);
}

export async function verifyConnection(organizationId, user, req, opts = {}) {
  requireAdministrator(user);
  const o = await callOpts(organizationId, opts);
  try {
    await readBalance(o);
    const c = await prisma.companyMonimeConnection.update({ where: { organizationId }, data: { status: 'connected', lastVerifiedAt: new Date(), lastError: null } });
    return viewConnection(c);
  } catch (err) {
    const c = await prisma.companyMonimeConnection.update({ where: { organizationId }, data: { status: 'error', lastError: monimeProblem(err), lastVerifiedAt: new Date() } });
    return viewConnection(c);
  }
}

export async function disconnect(organizationId, user, req) {
  requireAdministrator(user);
  const existing = await prisma.companyMonimeConnection.findUnique({ where: { organizationId } });
  if (!existing) throw AppError.notFound('No Monime account is connected.');
  if (await prisma.companyWithdrawal.count({ where: { organizationId, status: { in: RESERVING } } })) throw AppError.conflict('A withdrawal is still in progress. Disconnect once it has finished.');
  await prisma.companyMonimeConnection.delete({ where: { organizationId } }); // the encrypted token is destroyed with the row
  await audit({ organizationId, userId: user.id ?? null, action: 'funds.disconnected', entityType: 'monime_connection', entityId: existing.id, oldValues: { spaceId: existing.spaceId, tokenHint: existing.tokenHint }, req });
  return { connected: false };
}

// ─────────────────────────── Balance and withdrawals ───────────────────────────

export function serializeWithdrawal(w) {
  return { id: w.id, amount: num(w.amount), currency: w.currency, destination: maskDestination(w.destination), status: w.status, failureCode: w.failureCode, failureMessage: w.failureMessage, fees: w.fees ?? null, requestedByName: w.requestedByName, createdAt: w.createdAt, completedAt: w.completedAt, lastCheckedAt: w.lastCheckedAt };
}

const reservedTotal = async (db, organizationId) => round2(num((await db.companyWithdrawal.aggregate({ where: { organizationId, status: { in: RESERVING } }, _sum: { amount: true } }))._sum.amount ?? 0));

export async function getOverview(organizationId, user, opts = {}) {
  requireAdministrator(user);
  const connection = await getConnection(organizationId);
  if (!connection.connected) return { connection, balance: null };
  const [reserved, totals] = await Promise.all([reservedTotal(prisma, organizationId), prisma.companyWithdrawal.groupBy({ by: ['status', 'currency'], where: { organizationId }, _sum: { amount: true }, _count: { _all: true } })]);
  let balance = null; let error = null;
  try { balance = await readBalance(await callOpts(organizationId, opts)); } catch (e) { error = e.code === 'FUNDS_NOT_CONNECTED' ? e.message : 'The balance could not be read from Monime right now.'; }
  return { connection, balance, error, reserved, availableToWithdraw: balance ? Math.max(round2(balance.amount - reserved), 0) : null, totals: totals.map((t) => ({ status: t.status, currency: t.currency, count: t._count._all, amount: num(t._sum.amount ?? 0) })) };
}

async function applyPayout(row, payout) {
  const status = mapPayoutStatus(payout.status);
  return prisma.companyWithdrawal.update({
    where: { id: row.id },
    data: {
      monimePayoutId: payout.id ?? row.monimePayoutId, status, lastCheckedAt: new Date(), fees: payout.fees?.length ? payout.fees : row.fees ?? undefined,
      ...(status === 'completed' ? { completedAt: new Date() } : {}),
      ...(status === 'failed' ? { failureCode: payout.failureDetail?.code ?? 'unknown', failureMessage: payout.failureDetail?.message ?? 'The payout failed.' } : {}),
    },
  });
}

// Same rules as the platform's withdrawals: a definite refusal fails it and frees the money; anything uncertain stays
// 'requested' and is retried with the SAME key, which Monime answers with the original payout instead of paying twice.
async function dispatch(row, o) {
  try {
    return await applyPayout(row, await createPayout(buildPayoutBody(row), row.idempotencyKey, o));
  } catch (err) {
    const status = err.details?.status;
    if (err.details?.reason === 'idempotency_key_in_use') return prisma.companyWithdrawal.update({ where: { id: row.id }, data: { status: 'needs_review', failureMessage: 'Monime reported the request key as already in use. Check the payout in your Monime dashboard.', lastCheckedAt: new Date() } });
    if (err.code === 'ONLINE_PAYMENTS_ERROR' && status >= 400 && status < 500 && status !== 429) {
      return prisma.companyWithdrawal.update({ where: { id: row.id }, data: { status: 'failed', failureCode: err.details?.reason ?? 'rejected', failureMessage: 'Monime refused the payout request.', lastCheckedAt: new Date() } });
    }
    logger.warn({ withdrawalId: row.id, organizationId: row.organizationId, code: err.code, status }, 'company payout not confirmed yet; it will be retried');
    return prisma.companyWithdrawal.update({ where: { id: row.id }, data: { lastCheckedAt: new Date() } });
  }
}

export async function requestWithdrawal(organizationId, { amount, currency, destination, password }, user, req, opts = {}) {
  requireAdministrator(user);
  const account = await prisma.user.findFirst({ where: { id: user.id, organizationId }, select: { passwordHash: true } });
  if (!account || !(await verifyPassword(account.passwordHash, password ?? ''))) throw AppError.forbidden('Your password is incorrect.');
  const dest = normalizeDestination(destination);
  const value = round2(Number(amount));
  if (!(value > 0)) throw AppError.badRequest('Enter an amount greater than zero.');
  const o = await callOpts(organizationId, opts);

  // Balance check and reservation together, under a per-company lock: simultaneous requests can't overdraw.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`company-withdrawals:${organizationId}`}))`;
    const balance = await readBalance(o);
    if (balance.currency !== currency) throw AppError.badRequest(`Your account holds ${balance.currency}; withdraw in ${balance.currency}.`);
    const reserved = await reservedTotal(tx, organizationId);
    const available = round2(balance.amount - reserved);
    if (value > available) throw new AppError('INSUFFICIENT_BALANCE', `Only ${currency} ${Math.max(available, 0)} is available to withdraw.`, 409, { available: Math.max(available, 0), reserved, balance: balance.amount });
    return tx.companyWithdrawal.create({ data: { organizationId, amount: value, currency, destination: dest, idempotencyKey: `cw-${randomUUID()}`, requestedById: user.id ?? null, requestedByName: nameOf(user) } });
  }, { timeout: 30_000 });

  await audit({ organizationId, userId: user.id ?? null, action: 'funds.withdrawal_requested', entityType: 'company_withdrawal', entityId: row.id, newValues: { amount: value, currency, destination: maskDestination(dest) }, req });
  const sent = await dispatch(row, o);
  if (sent.status !== row.status) await audit({ organizationId, userId: user.id ?? null, action: `funds.withdrawal_${sent.status}`, entityType: 'company_withdrawal', entityId: row.id, newValues: { monimePayoutId: sent.monimePayoutId }, req });
  return serializeWithdrawal(sent);
}

export async function listWithdrawals(organizationId, user, { page, pageSize, skip, take }) {
  requireAdministrator(user);
  const where = { organizationId };
  const [rows, total] = await Promise.all([prisma.companyWithdrawal.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }), prisma.companyWithdrawal.count({ where })]);
  return { withdrawals: rows.map(serializeWithdrawal), meta: buildPaginationMeta({ page, pageSize, total }) };
}

export async function syncWithdrawal(organizationId, id, user, req, opts = {}) {
  requireAdministrator(user);
  const row = await prisma.companyWithdrawal.findFirst({ where: { id, organizationId } }); // another company's id simply isn't found
  if (!row) throw AppError.notFound('Withdrawal not found.');
  if (['completed', 'failed'].includes(row.status)) return serializeWithdrawal(row);
  const o = await callOpts(organizationId, opts);
  return serializeWithdrawal(row.monimePayoutId ? await applyPayout(row, await getPayout(row.monimePayoutId, o)) : await dispatch(row, o));
}

// ─────────────────────────── Webhook and reconciliation ───────────────────────────

// A webhook from a company's own Monime Space. It is verified with THAT company's webhook secret, so one company's
// events can never touch another's data, and the payout is read back from Monime with that company's token.
export async function handleCompanyWebhook({ organizationId, rawBody, signatureHeader, nowSeconds, ...opts }) {
  const c = await prisma.companyMonimeConnection.findUnique({ where: { organizationId } });
  if (!c?.webhookSecretEnc) throw new AppError('WEBHOOKS_UNAVAILABLE', 'Webhooks are not set up for this company.', 503);
  const verdict = verifyMonimeSignature({ header: signatureHeader, rawBody, secret: decryptSecret(c.webhookSecretEnc), nowSeconds });
  if (!verdict.ok) throw new AppError('INVALID_SIGNATURE', 'Invalid webhook signature.', 401, { reason: verdict.reason });
  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { throw AppError.badRequest('Malformed webhook body.'); }
  const payoutId = event?.object?.id ?? event?.data?.id;
  if (!payoutId || !['payout.completed', 'payout.failed'].includes(event?.event?.name)) return { handled: false, reason: 'ignored event' };
  const o = await callOpts(organizationId, opts);
  const payout = await getPayout(payoutId, o);
  const withdrawalId = payout?.metadata?.withdrawalId;
  const row = await prisma.companyWithdrawal.findFirst({ where: { organizationId, OR: [{ monimePayoutId: payoutId }, ...(withdrawalId ? [{ id: withdrawalId }] : [])] } });
  if (!row) return { handled: false, reason: 'unknown withdrawal' };
  await applyPayout(row, payout);
  return { handled: true };
}

// Hourly, for every company with a withdrawal in flight: retry what never reached Monime and refresh the rest.
export async function reconcileCompanyWithdrawals({ now = new Date(), ...opts } = {}) {
  const rows = await prisma.companyWithdrawal.findMany({ where: { status: { in: ['requested', 'processing'] } }, orderBy: { createdAt: 'asc' }, take: 100 });
  let checked = 0;
  const optsByOrg = new Map();
  for (const r of rows) {
    try {
      if (!optsByOrg.has(r.organizationId)) optsByOrg.set(r.organizationId, await callOpts(r.organizationId, opts));
      const o = optsByOrg.get(r.organizationId);
      if (r.status === 'requested' && !r.monimePayoutId) {
        const age = now - r.createdAt;
        if (age < RETRY_AFTER_MS) continue;
        if (age > KEY_LIFETIME_MS) { await prisma.companyWithdrawal.update({ where: { id: r.id }, data: { status: 'needs_review', failureMessage: 'This withdrawal never reached Monime within 24 hours. Check your Monime dashboard before retrying.' } }); continue; }
        await dispatch(r, o);
      } else if (r.monimePayoutId) await applyPayout(r, await getPayout(r.monimePayoutId, o));
      checked += 1;
    } catch (err) { logger.error({ err, withdrawalId: r.id }, 'company withdrawal reconciliation failed'); }
  }
  return { checked };
}
