import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { newAgent, primeCsrf, prisma } from './helpers/testApp.js';
import { authedPost, uniqueSuffix } from './helpers/testUser.js';
import { deleteTestOrganization } from './helpers/cleanup.js';
import { hashPassword } from '../../../server/src/auth/password.js';
import { createOrganizationByPlatformAdmin } from '../../../server/src/services/platformAdmin.service.js';

// A company's own Monime account, through the real HTTP pipeline. Monime itself is not contacted successfully here:
// these tests cover access control, validation and the paths that must refuse before any money could move.
const suffix = uniqueSuffix();
const PASSWORD = 'Correct-Falcon-Runway9';
const ORIGIN = 'http://localhost:5173';
let org; let anon;
const put = (a, csrf, path, body) => a.put(path).set('X-CSRF-Token', csrf).set('Origin', ORIGIN).send(body ?? {});

beforeAll(async () => {
  const slug = `http-funds-${suffix}`.toLowerCase().slice(0, 48);
  const email = `${slug}@rems-test.local`;
  const { organization } = await createOrganizationByPlatformAdmin({ name: `Funds ${suffix}`, slug, adminFirstName: 'Admin', adminLastName: 'User', adminEmail: email, primaryColor: '#0f172a', secondaryColor: '#0ea5e9' }, { id: null, firstName: 'Test', lastName: 'Setup', email: 'setup@rems-test.local' });
  await prisma.user.updateMany({ where: { organizationId: organization.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
  const agent = newAgent(); const csrf = await primeCsrf(agent);
  const res = await authedPost(agent, csrf, `/api/v1/orgs/${slug}/auth/login`, { email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed ${res.status}`);
  org = { agent, csrf, organizationId: organization.id };
  anon = newAgent();
}, 120_000);

afterAll(async () => {
  await deleteTestOrganization(org?.organizationId);
  await prisma.platformAuditLog.deleteMany({ where: { actorEmail: 'setup@rems-test.local' } }).catch(() => {});
}, 120_000);

describe('company funds over HTTP', () => {
  it('requires sign-in for every funds route', async () => {
    expect((await anon.get('/api/v1/funds/overview')).status).toBe(401);
    expect((await anon.get('/api/v1/funds/withdrawals')).status).toBe(401);
  });
  it('starts disconnected, and never reveals credentials', async () => {
    const res = await org.agent.get('/api/v1/funds/connection');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ connected: false });
  });
  it('rejects malformed connection details and unknown fields', async () => {
    expect((await put(org.agent, org.csrf, '/api/v1/funds/connection', { spaceId: 'x', financialAccountId: 'y' })).status).toBe(422);
    expect((await put(org.agent, org.csrf, '/api/v1/funds/connection', { spaceId: 'spc-abcde', financialAccountId: 'fac-abcde', isPlatform: true })).status).toBe(422);
    expect((await put(org.agent, org.csrf, '/api/v1/funds/connection', { spaceId: 'spc-abcde', financialAccountId: 'fac-abcde', accessToken: 'not-a-token-at-all' })).status).toBe(400);
  });
  it('does not save a connection Monime does not accept', async () => {
    const res = await put(org.agent, org.csrf, '/api/v1/funds/connection', { spaceId: `spc-test-${suffix}`, financialAccountId: 'fac-test1', accessToken: 'mon_test_not_a_real_token_123' });
    expect(res.status).toBe(400);
    expect(await prisma.companyMonimeConnection.count({ where: { organizationId: org.organizationId } })).toBe(0);
  });
  it('refuses a withdrawal without a connection, a confirmation or the right password', async () => {
    const body = { amount: 10, currency: 'SLE', destination: { type: 'momo', providerId: 'm17', phoneNumber: '+23276000111' }, password: PASSWORD, confirm: true };
    expect((await authedPost(org.agent, org.csrf, '/api/v1/funds/withdrawals', { ...body, confirm: false })).status).toBe(422);
    expect((await authedPost(org.agent, org.csrf, '/api/v1/funds/withdrawals', { ...body, password: 'wrong-password-1' })).status).toBe(403);
    const res = await authedPost(org.agent, org.csrf, '/api/v1/funds/withdrawals', body);
    expect(res.status).toBe(409);
    expect(await prisma.companyWithdrawal.count({ where: { organizationId: org.organizationId } })).toBe(0);
  });
  it('needs the CSRF token to change anything', async () => {
    const res = await org.agent.put('/api/v1/funds/connection').set('Origin', ORIGIN).send({ spaceId: 'spc-abcde', financialAccountId: 'fac-abcde', accessToken: 'mon_test_abcdefghij' });
    expect(res.status).toBe(403);
  });
  it('refuses company webhooks when the company has no webhook secret', async () => {
    const res = await anon.post(`/api/v1/webhooks/monime/company/${org.organizationId}`).set('Content-Type', 'application/json').send('{}');
    expect(res.status).toBe(503);
  });
});
