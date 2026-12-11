import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import { verifyPassword } from '../auth/password.js';
import { findPlatformAdminById } from '../repositories/platformAdmin.repository.js';
import { getFinancialAccountBalance, createPayout, getPayout, monimeConfigured, fromMinorUnits } from '../integrations/monime/client.js';
import { normalizeDestination, buildPayoutBody, maskDestination, mapPayoutStatus } from '../integrations/monime/payout.js';
import { platformAudit } from './platformAudit.service.js';

// Paying out the platform's own subscription revenue from its Monime account. Never simulated: a withdrawal is
// only "completed" when Monime says so. The platform's money and companies' money are never mixed — this reads the
// platform account only, and no company-facing route reaches it.
const RESERVING = ['requested', 'processing', 'needs_review'];
const RETRY_AFTER_MS = 30_000;
const KEY_LIFETIME_MS = 23 * 60 * 60 * 1000; // Monime remembers an idempotency key for 24 hours
const num = (d) => Number(d);
const round2 = (n) => Math.round(n * 100) / 100;

export const withdrawalsConfigured = (opts = {}) => Boolean((opts.config ? true : monimeConfigured()) && (opts.accountId ?? env.MONIME_FINANCIAL_ACCOUNT_ID));

export function serializeWithdrawal(w) {
  return {
    id: w.id, amount: num(w.amount), currency: w.currency, destination: maskDestination(w.destination), status: w.status,
    failureCode: w.failureCode, failureMessage: w.failureMessage, fees: w.fees ?? null, requestedByName: w.requestedByName,
    createdAt: w.createdAt, completedAt: w.completedAt, lastCheckedAt: w.lastCheckedAt,
  };
}

async function readBalance(opts) {
  const account = await getFinancialAccountBalance(opts.accountId ?? env.MONIME_FINANCIAL_ACCOUNT_ID, opts);
  const available = account?.balance?.available;
  if (!available || typeof available.value !== 'number') throw new AppError('BALANCE_UNAVAILABLE', 'The account balance could not be read, so no withdrawal can be made right now.', 502);
  return { currency: available.currency ?? account.currency, amount: fromMinorUnits(available.value) };
}

const reservedTotal = async (db) => round2(num((await db.platformWithdrawal.aggregate({ where: { status: { in: RESERVING } }, _sum: { amount: true } }))._sum.amount ?? 0));

export async function getOverview(opts = {}) {
  const configured = withdrawalsConfigured(opts);
  const [reserved, totals, recent] = await Promise.all([
    reservedTotal(prisma),
    prisma.platformWithdrawal.groupBy({ by: ['status', 'currency'], _sum: { amount: true }, _count: { _all: true } }),
    prisma.subscriptionPayment.aggregate({ where: { status: 'confirmed' }, _sum: { amount: true } }),
  ]);
  let balance = null; let error = null;
  if (configured) { try { balance = await readBalance(opts); } catch (e) { error = e.message; } }
  return {
    configured, error, balance, reserved,
    availableToWithdraw: balance ? Math.max(round2(balance.amount - reserved), 0) : null,
    totals: totals.map((t) => ({ status: t.status, currency: t.currency, count: t._count._all, amount: num(t._sum.amount ?? 0) })),
    recordedSubscriptionPayments: num(recent._sum.amount ?? 0),
  };
}

// Applies what Monime reports about a payout to our record.
async function applyPayout(row, payout) {
  const status = mapPayoutStatus(payout.status);
  const data = {
    monimePayoutId: payout.id ?? row.monimePayoutId, status, lastCheckedAt: new Date(),
    fees: payout.fees?.length ? payout.fees : row.fees ?? undefined,
    ...(status === 'completed' ? { completedAt: new Date() } : {}),
    ...(status === 'failed' ? { failureCode: payout.failureDetail?.code ?? 'unknown', failureMessage: payout.failureDetail?.message ?? 'The payout failed.' } : {}),
  };
  return prisma.platformWithdrawal.update({ where: { id: row.id }, data });
}

// Sends the payout to Monime. A definite refusal fails the withdrawal and releases its reservation; anything
// uncertain (network error, 5xx, rate limit) leaves it 'requested' so it is retried with the SAME idempotency key —
// Monime then returns the original payout instead of paying twice.
async function dispatch(row, opts) {
  try {
    const payout = await createPayout(buildPayoutBody(row), row.idempotencyKey, opts);
    return await applyPayout(row, payout);
  } catch (err) {
    const status = err.details?.status;
    if (err.details?.reason === 'idempotency_key_in_use') return prisma.platformWithdrawal.update({ where: { id: row.id }, data: { status: 'needs_review', failureMessage: 'Monime reported the request key as already in use. Check the payout in the Monime dashboard.', lastCheckedAt: new Date() } });
    if (err.code === 'ONLINE_PAYMENTS_ERROR' && status >= 400 && status < 500 && status !== 429) {
      return prisma.platformWithdrawal.update({ where: { id: row.id }, data: { status: 'failed', failureCode: err.details?.reason ?? 'rejected', failureMessage: 'Monime refused the payout request.', lastCheckedAt: new Date() } });
    }
    logger.warn({ withdrawalId: row.id, code: err.code, status }, 'payout not confirmed yet; it will be retried');
    return prisma.platformWithdrawal.update({ where: { id: row.id }, data: { lastCheckedAt: new Date() } });
  }
}

export async function requestWithdrawal({ amount, currency, destination, password }, actor, req, opts = {}) {
  if (!withdrawalsConfigured(opts)) throw new AppError('WITHDRAWALS_UNAVAILABLE', 'Withdrawals are not set up (the Monime account is not configured).', 503);
  const admin = await findPlatformAdminById(actor.id);
  if (!admin || !(await verifyPassword(admin.passwordHash, password ?? ''))) throw AppError.forbidden('Your password is incorrect.');
  const dest = normalizeDestination(destination);
  const value = round2(Number(amount));
  if (!(value > 0)) throw AppError.badRequest('Enter an amount greater than zero.');

  // The balance check and the reservation happen together under a lock, so two simultaneous requests can never both
  // be approved against the same money.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-withdrawals'))`;
    const balance = await readBalance(opts);
    if (balance.currency !== currency) throw AppError.badRequest(`The account holds ${balance.currency}; withdraw in ${balance.currency}.`);
    const reserved = await reservedTotal(tx);
    const available = round2(balance.amount - reserved);
    if (value > available) throw new AppError('INSUFFICIENT_BALANCE', `Only ${currency} ${Math.max(available, 0)} is available to withdraw.`, 409, { available: Math.max(available, 0), reserved, balance: balance.amount });
    return tx.platformWithdrawal.create({
      data: { amount: value, currency, destination: dest, idempotencyKey: `wd-${randomUUID()}`, requestedById: actor.id ?? null, requestedByName: `${actor.firstName ?? ''} ${actor.lastName ?? ''}`.trim() || actor.email },
    });
  }, { timeout: 30_000 });

  await platformAudit({ actor, action: 'withdrawal.requested', targetType: 'withdrawal', targetId: row.id, targetLabel: `${currency} ${value}`, details: { destination: maskDestination(dest) }, req });
  const sent = await dispatch(row, opts);
  if (sent.status !== row.status) await platformAudit({ actor, action: `withdrawal.${sent.status}`, targetType: 'withdrawal', targetId: row.id, targetLabel: `${currency} ${value}`, details: { monimePayoutId: sent.monimePayoutId }, req });
  return serializeWithdrawal(sent);
}

export async function listWithdrawals({ page, pageSize, skip, take }) {
  const [rows, total] = await Promise.all([prisma.platformWithdrawal.findMany({ orderBy: { createdAt: 'desc' }, skip, take }), prisma.platformWithdrawal.count()]);
  return { withdrawals: rows.map(serializeWithdrawal), meta: buildPaginationMeta({ page, pageSize, total }) };
}

// Asks Monime where a withdrawal stands (or, if it never reached Monime, tries again with the same key).
export async function syncWithdrawal(id, actor, req, opts = {}) {
  const row = await prisma.platformWithdrawal.findUnique({ where: { id } });
  if (!row) throw AppError.notFound('Withdrawal not found.');
  if (['completed', 'failed'].includes(row.status)) return serializeWithdrawal(row);
  const next = row.monimePayoutId ? await applyPayout(row, await getPayout(row.monimePayoutId, opts)) : await dispatch(row, opts);
  if (actor) await platformAudit({ actor, action: 'withdrawal.synced', targetType: 'withdrawal', targetId: id, targetLabel: `${row.currency} ${num(row.amount)}`, details: { status: next.status }, req });
  return serializeWithdrawal(next);
}

// Webhook path: a payout.completed / payout.failed event is only a prompt; the payout is read back from Monime.
export async function confirmPayout(payoutId, opts = {}) {
  const payout = await getPayout(payoutId, opts);
  const withdrawalId = payout?.metadata?.withdrawalId;
  const row = await prisma.platformWithdrawal.findFirst({ where: { OR: [{ monimePayoutId: payoutId }, ...(withdrawalId ? [{ id: withdrawalId }] : [])] } });
  if (!row) { logger.warn({ payoutId }, 'payout event for an unknown withdrawal'); return { handled: false, reason: 'unknown withdrawal' }; }
  await applyPayout(row, payout);
  return { handled: true };
}

// Hourly: retries withdrawals that never reached Monime and refreshes the ones in flight. A withdrawal that has not
// reached Monime within the idempotency window is flagged for a person to check rather than blindly retried.
export async function reconcileWithdrawals({ now = new Date(), ...opts } = {}) {
  if (!withdrawalsConfigured(opts)) return { checked: 0 };
  const rows = await prisma.platformWithdrawal.findMany({ where: { status: { in: ['requested', 'processing'] } }, orderBy: { createdAt: 'asc' }, take: 50 });
  let checked = 0;
  for (const r of rows) {
    try {
      if (r.status === 'requested' && !r.monimePayoutId) {
        const age = now - r.createdAt;
        if (age < RETRY_AFTER_MS) continue;
        if (age > KEY_LIFETIME_MS) { await prisma.platformWithdrawal.update({ where: { id: r.id }, data: { status: 'needs_review', failureMessage: 'This withdrawal never reached Monime within 24 hours. Check Monime before retrying.' } }); continue; }
        await dispatch(r, opts);
      } else if (r.monimePayoutId) await applyPayout(r, await getPayout(r.monimePayoutId, opts));
      checked += 1;
    } catch (err) { logger.error({ err, withdrawalId: r.id }, 'withdrawal reconciliation failed'); }
  }
  return { checked };
}

export async function withdrawalsCsv() {
  const rows = await prisma.platformWithdrawal.findMany({ orderBy: { createdAt: 'desc' }, take: 5000 });
  // Quotes the cell, and neutralises anything a spreadsheet would run as a formula.
  const esc = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const lines = [['id', 'created', 'amount', 'currency', 'destination', 'status', 'requested_by', 'completed', 'failure'].join(',')];
  for (const w of rows) {
    const d = maskDestination(w.destination);
    lines.push([w.id, w.createdAt.toISOString(), num(w.amount), w.currency, `${d.type}:${d.providerId}:${d.account}`, w.status, w.requestedByName, w.completedAt?.toISOString() ?? '', w.failureMessage ?? ''].map(esc).join(','));
  }
  return lines.join('\n');
}
