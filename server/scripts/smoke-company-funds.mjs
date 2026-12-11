// Exercises company Monime connections and withdrawals against the real database with a stand-in for Monime's API.
// No real money moves. Run: node scripts/smoke-company-funds.mjs
import { prisma } from '../src/config/database.js';
import { hashPassword } from '../src/auth/password.js';
import { env } from '../src/config/env.js';
import * as f from '../src/services/companyFunds.service.js';

const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const code = async (fn) => { try { await fn(); return null; } catch (e) { return e.code ?? e.statusCode; } };
const PASSWORD = 'Correct-Falcon-Runway9';
const tag = Date.now().toString(36);
const TOKEN = `mon_test_${tag}SECRETTOKEN`;

const mkOrg = async (n) => {
  const org = await prisma.organization.create({ data: { name: `Funds ${n} ${tag}`, slug: `funds-${n}-${tag}`, email: `funds-${n}-${tag}@test.invalid` } });
  const u = await prisma.user.create({ data: { organizationId: org.id, firstName: 'A', lastName: n, email: `a-${n}-${tag}@test.invalid`, passwordHash: await hashPassword(PASSWORD), status: 'active' } });
  return { org, user: { id: u.id, firstName: 'A', lastName: n, email: u.email, roles: ['administrator'], organizationId: org.id } };
};
// One stand-in per company: its own balance and payouts, and it records which token it was called with.
const mkMonime = (balanceMinor) => {
  const m = { balanceMinor, posts: [], tokens: new Set(), payouts: {}, n: 0 };
  m.fetchImpl = async (url, init) => {
    m.tokens.add(init.headers.Authorization);
    const json = (s, b) => ({ ok: s < 400, status: s, json: async () => b });
    if (url.includes('/v1/financial-accounts/')) return json(200, { success: true, result: { id: 'fac-x', balance: { available: { currency: 'SLE', value: m.balanceMinor } } } });
    if (init.method === 'POST') { const body = JSON.parse(init.body); m.posts.push(body); const id = `pyt-${m.n += 1}`; m.payouts[id] = { id, status: 'pending', metadata: body.metadata }; return json(200, { success: true, result: m.payouts[id] }); }
    return json(200, { success: true, result: m.payouts[url.split('/v1/payouts/')[1]] });
  };
  return m;
};
const dest = { type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' };
const orgIds = [];

try {
  const A = await mkOrg('a'); const B = await mkOrg('b'); orgIds.push(A.org.id, B.org.id);
  const mA = mkMonime(100000); const mB = mkMonime(50000);
  const asA = (o) => ({ fetchImpl: mA.fetchImpl, ...o }); const asB = (o) => ({ fetchImpl: mB.fetchImpl, ...o });
  const conn = { spaceId: `spc-a-${tag}`, financialAccountId: 'fac-a1', accessToken: TOKEN };

  check('only an administrator can connect', (await code(() => f.saveConnection(A.org.id, conn, { ...A.user, roles: ['manager'] }, undefined, asA({ config: { token: TOKEN, spaceId: conn.spaceId } })))) === 'FORBIDDEN');
  check('a malformed token is refused', (await code(() => f.saveConnection(A.org.id, { ...conn, accessToken: 'hello world' }, A.user, undefined, asA()))) === 'BAD_REQUEST');
  try { env.MONIME_SPACE_ID = savedSpace; } catch { /* frozen */ }
  const savedSpace = env.MONIME_SPACE_ID; try { env.MONIME_SPACE_ID = 'spc-platform-own'; } catch { /* frozen */ }
  check('the platform’s own account can’t be connected', (await code(() => f.saveConnection(A.org.id, { ...conn, spaceId: 'spc-platform-own' }, A.user, undefined, asA()))) === 'BAD_REQUEST');

  const view = await f.saveConnection(A.org.id, conn, A.user, undefined, asA({ config: { token: TOKEN, spaceId: conn.spaceId } }));
  check('connecting verifies with Monime and returns no secret', view.connected && view.tokenHint === '••••OKEN' && !JSON.stringify(view).includes(TOKEN));
  const raw = await prisma.companyMonimeConnection.findUnique({ where: { organizationId: A.org.id } });
  check('the token is stored encrypted, not in plain text', !raw.accessTokenEnc.includes('SECRETTOKEN') && raw.accessTokenEnc.length > 40);
  const auditRows = JSON.stringify(await prisma.auditLog.findMany({ where: { organizationId: A.org.id } }));
  check('the audit trail never contains the token', !auditRows.includes('SECRETTOKEN') && !auditRows.includes(raw.accessTokenEnc));
  check('the same Space can’t be connected to another company', (await code(() => f.saveConnection(B.org.id, { ...conn, financialAccountId: 'fac-b1' }, B.user, undefined, asB({ config: { token: TOKEN, spaceId: conn.spaceId } })))) === 'CONFLICT');
  await f.saveConnection(B.org.id, { spaceId: `spc-b-${tag}`, financialAccountId: 'fac-b1', accessToken: `mon_test_${tag}OTHERTOKEN` }, B.user, undefined, asB({ config: { token: `mon_test_${tag}OTHERTOKEN`, spaceId: `spc-b-${tag}` } }));

  // Withdrawals use each company's own credentials and balance.
  const optsA = asA({ config: { token: TOKEN, spaceId: conn.spaceId }, accountId: 'fac-a1' });
  const optsB = asB({ config: { token: `mon_test_${tag}OTHERTOKEN`, spaceId: `spc-b-${tag}` }, accountId: 'fac-b1' });
  const ask = (c, amt, o, extra = {}) => f.requestWithdrawal(c.org.id, { amount: amt, currency: 'SLE', destination: dest, password: PASSWORD, ...extra }, c.user, undefined, o);
  check('a wrong password is refused', (await code(() => ask(A, 10, optsA, { password: 'nope-nope' }))) === 'FORBIDDEN');
  check('more than the company’s balance is refused', (await code(() => ask(B, 600, optsB))) === 'INSUFFICIENT_BALANCE');
  const w = await ask(A, 600, optsA);
  check('a withdrawal is sent in minor units and is processing', w.status === 'processing' && mA.posts[0].amount.value === 60000 && w.destination.account.startsWith('••••'));
  check('company A’s money never moved through company B’s account', mB.posts.length === 0);
  check('company B only ever used its own token', !mB.tokens.has(`Bearer ${TOKEN}`) && mB.tokens.size === 1);
  check('A’s reserved money can’t be withdrawn twice', (await code(() => ask(A, 600, optsA))) === 'INSUFFICIENT_BALANCE');
  const settled = await Promise.allSettled(Array.from({ length: 5 }, () => ask(A, 150, optsA)));
  check('simultaneous withdrawals can’t overdraw (5 × 150 against 400: exactly 2)', settled.filter((r) => r.status === 'fulfilled').length === 2);

  // isolation of reads and writes
  const listB = await f.listWithdrawals(B.org.id, B.user, { page: 1, pageSize: 20, skip: 0, take: 20 });
  check('company B can’t see company A’s withdrawals', listB.withdrawals.length === 0);
  check('company B can’t refresh company A’s withdrawal', (await code(() => f.syncWithdrawal(B.org.id, w.id, B.user, undefined, optsB))) === 'RESOURCE_NOT_FOUND');
  check('overview shows own balance, reservation and what is left', (await f.getOverview(A.org.id, A.user, optsA)).reserved === 900 && (await f.getOverview(B.org.id, B.user, optsB)).balance.amount === 500);

  // payout results, via the company's own signed webhook
  const live = await prisma.companyWithdrawal.findFirst({ where: { organizationId: A.org.id, status: 'processing' } });
  mA.payouts[live.monimePayoutId].status = 'completed';
  await f.syncWithdrawal(A.org.id, live.id, A.user, undefined, optsA);
  check('a completed payout marks the withdrawal completed', (await prisma.companyWithdrawal.findUnique({ where: { id: live.id } })).status === 'completed');
  const live2 = await prisma.companyWithdrawal.findFirst({ where: { organizationId: A.org.id, status: 'processing' } });
  mA.payouts[live2.monimePayoutId].status = 'failed'; mA.payouts[live2.monimePayoutId].failureDetail = { code: 'fund_insufficient', message: 'Not enough funds' };
  await f.reconcileCompanyWithdrawals({ ...optsA });
  check('a failed payout records the reason and frees the money', (await prisma.companyWithdrawal.findUnique({ where: { id: live2.id } })).failureCode === 'fund_insufficient');

  // webhooks are verified per company
  const body = Buffer.from(JSON.stringify({ event: { name: 'payout.completed' }, object: { id: live2.monimePayoutId } }));
  check('a webhook for a company with no secret is refused', (await code(() => f.handleCompanyWebhook({ organizationId: A.org.id, rawBody: body, signatureHeader: 't=1,v1=abc' }))) === 'WEBHOOKS_UNAVAILABLE');
  await f.saveConnection(A.org.id, { spaceId: conn.spaceId, financialAccountId: 'fac-a1', webhookSecret: 'whsec-0123456789abcdef' }, A.user, undefined, asA({ config: { token: TOKEN, spaceId: conn.spaceId } }));
  check('a webhook with a bad signature is refused', (await code(() => f.handleCompanyWebhook({ organizationId: A.org.id, rawBody: body, signatureHeader: 't=1,v1=abc' }))) === 'INVALID_SIGNATURE');

  check('disconnect is blocked while a withdrawal is in progress', (await code(() => f.disconnect(A.org.id, A.user))) === 'CONFLICT');
  await prisma.companyWithdrawal.updateMany({ where: { organizationId: A.org.id }, data: { status: 'completed' } });
  await f.disconnect(A.org.id, A.user);
  check('disconnecting deletes the stored token', (await prisma.companyMonimeConnection.count({ where: { organizationId: A.org.id } })) === 0);
} catch (err) {
  console.error('ERROR', err); results.push(false);
} finally {
  for (const id of orgIds) {
    await prisma.companyWithdrawal.deleteMany({ where: { organizationId: id } });
    await prisma.auditLog.deleteMany({ where: { organizationId: id } });
    await prisma.user.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch((e) => console.error('cleanup', e.message));
  }
  await prisma.$disconnect();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
