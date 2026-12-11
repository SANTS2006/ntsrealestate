// Exercises the withdrawal service against the real database with a stand-in for Monime's API (no real money moves).
// Run: node scripts/smoke-withdrawals.mjs
import { prisma } from '../src/config/database.js';
import { hashPassword } from '../src/auth/password.js';
import * as w from '../src/services/platformWithdrawal.service.js';

const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const code = async (fn) => { try { await fn(); return null; } catch (e) { return e.code ?? e.statusCode; } };

const PASSWORD = 'Correct-Falcon-Runway9';
const tag = Date.now().toString(36);
const admin = await prisma.platformAdmin.create({ data: { firstName: 'Wd', lastName: 'Smoke', email: `wd-${tag}@test.invalid`, passwordHash: await hashPassword(PASSWORD), role: 'finance' } });
const actor = { id: admin.id, firstName: 'Wd', lastName: 'Smoke', email: admin.email };

// A stand-in for Monime: a balance, and payouts that behave as told.
const monime = { balanceMinor: 100000, posts: [], mode: 'ok', payouts: {}, n: 0 };
const fetchImpl = async (url, init) => {
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  if (url.includes('/v1/financial-accounts/')) return json(200, { success: true, result: { id: 'fac-1', currency: 'SLE', balance: { available: { currency: 'SLE', value: monime.balanceMinor } } } });
  if (init.method === 'POST' && url.endsWith('/v1/payouts')) {
    monime.posts.push({ key: init.headers['Idempotency-Key'], body: JSON.parse(init.body) });
    if (monime.mode === 'network') throw new Error('connection reset');
    if (monime.mode === 'refuse') return json(400, { success: false, error: { code: 400, reason: 'validation_failed' } });
    const id = `pyt-${monime.n += 1}`;
    monime.payouts[id] = { id, status: 'pending', amount: JSON.parse(init.body).amount, metadata: JSON.parse(init.body).metadata, fees: [] };
    return json(200, { success: true, result: monime.payouts[id] });
  }
  const id = url.split('/v1/payouts/')[1];
  return json(200, { success: true, result: monime.payouts[id] });
};
const opts = { config: { token: 'mon_test_smoke123', spaceId: 'spc-smoke', base: 'https://api.example.test' }, accountId: 'fac-1', fetchImpl };
const dest = { type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' };
const ask = (amount, extra = {}) => w.requestWithdrawal({ amount, currency: 'SLE', destination: dest, password: PASSWORD, ...extra }, actor, undefined, opts);

try {
  check('a wrong password is refused', (await code(() => ask(10, { password: 'nope-nope' }))) === 'FORBIDDEN');
  check('an invalid destination is refused', (await code(() => ask(10, { destination: { type: 'momo', providerId: 'zzz', phoneNumber: '1' } }))) === 'BAD_REQUEST');
  check('more than the balance is refused', (await code(() => ask(5000))) === 'INSUFFICIENT_BALANCE');
  check('the wrong currency is refused', (await code(() => w.requestWithdrawal({ amount: 10, currency: 'USD', destination: dest, password: PASSWORD }, actor, undefined, opts))) === 'BAD_REQUEST');

  const first = await ask(600);
  check('a valid withdrawal is sent to Monime in minor units with an idempotency key', first.status === 'processing' && monime.posts[0].body.amount.value === 60000 && /^wd-/.test(monime.posts[0].key) && monime.posts[0].body.destination.type === 'momo');
  check('the destination is masked in responses', first.destination.account.startsWith('••••') && !JSON.stringify(first).includes('76000111'));
  check('the reserved amount can’t be withdrawn again', (await code(() => ask(600))) === 'INSUFFICIENT_BALANCE');
  const ov = await w.getOverview(opts);
  check('overview shows the balance, the reservation and what is left', ov.balance.amount === 1000 && ov.reserved === 600 && ov.availableToWithdraw === 400);

  // five simultaneous requests of 150 against 400 available: exactly two can be approved
  const settled = await Promise.allSettled(Array.from({ length: 5 }, () => ask(150)));
  const ok = settled.filter((r) => r.status === 'fulfilled').length;
  check('simultaneous withdrawals can’t overdraw the balance (5 × 150 against 400: exactly 2)', ok === 2, `approved=${ok}`);

  // a network failure leaves the withdrawal pending, and the retry reuses the same key
  await prisma.platformWithdrawal.updateMany({ where: { requestedById: admin.id, status: 'processing' }, data: { status: 'completed' } });
  monime.balanceMinor = 100000; monime.mode = 'network'; const before = monime.posts.length;
  const lost = await ask(100);
  check('a network failure leaves the withdrawal requested (not lost, not paid twice)', lost.status === 'requested');
  monime.mode = 'ok';
  const lostRow = await prisma.platformWithdrawal.findFirst({ where: { requestedById: admin.id, status: 'requested' } });
  const retried = await w.syncWithdrawal(lostRow.id, actor, undefined, opts);
  check('the retry uses the same idempotency key and succeeds', retried.status === 'processing' && monime.posts.length === before + 2 && monime.posts.at(-1).key === monime.posts.at(-2).key);

  // a definite refusal fails the withdrawal and frees its reservation
  monime.mode = 'refuse';
  const refused = await ask(100);
  check('a refusal from Monime fails the withdrawal and releases the money', refused.status === 'failed' && (await w.getOverview(opts)).reserved === (await prisma.platformWithdrawal.aggregate({ where: { status: { in: ['requested', 'processing', 'needs_review'] } }, _sum: { amount: true } }))._sum.amount.toNumber());
  monime.mode = 'ok';

  // payout events are read back from Monime, never believed at their word
  const live = await prisma.platformWithdrawal.findFirst({ where: { requestedById: admin.id, status: 'processing' } });
  monime.payouts[live.monimePayoutId].status = 'completed';
  await w.confirmPayout(live.monimePayoutId, opts);
  check('a completed payout marks the withdrawal completed', (await prisma.platformWithdrawal.findUnique({ where: { id: live.id } })).status === 'completed');
  await ask(50);
  const live2 = await prisma.platformWithdrawal.findFirst({ where: { requestedById: admin.id, status: 'processing' } });
  monime.payouts[live2.monimePayoutId].status = 'failed'; monime.payouts[live2.monimePayoutId].failureDetail = { code: 'fund_insufficient', message: 'Not enough funds' };
  await w.confirmPayout(live2.monimePayoutId, opts);
  const failed = await prisma.platformWithdrawal.findUnique({ where: { id: live2.id } });
  check('a failed payout records Monime’s reason', failed.status === 'failed' && failed.failureCode === 'fund_insufficient');

  // one that never reached Monime in 24h is flagged, not retried blindly
  const stale = await prisma.platformWithdrawal.create({ data: { amount: 5, currency: 'SLE', destination: dest, idempotencyKey: `wd-stale-${tag}`, requestedById: admin.id, requestedByName: 'x', createdAt: new Date(Date.now() - 25 * 3600 * 1000) } });
  await w.reconcileWithdrawals({ ...opts });
  check('a withdrawal that never reached Monime within 24h needs review', (await prisma.platformWithdrawal.findUnique({ where: { id: stale.id } })).status === 'needs_review');

  const csv = await w.withdrawalsCsv();
  check('the CSV export lists withdrawals without full account numbers', csv.includes('momo:m17:••••0111') && !csv.includes('+23276000111'));
} catch (err) {
  console.error('ERROR', err);
  results.push(false);
} finally {
  await prisma.platformWithdrawal.deleteMany({ where: { requestedById: admin.id } });
  await prisma.platformAuditLog.deleteMany({ where: { actorEmail: admin.email } });
  await prisma.platformAdmin.delete({ where: { id: admin.id } }).catch(() => {});
  await prisma.$disconnect();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
