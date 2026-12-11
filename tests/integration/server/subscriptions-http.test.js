import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import { newAgent, primeCsrf, prisma } from './helpers/testApp.js';
import { authedPost, authedPatch, uniqueSuffix } from './helpers/testUser.js';
import { deleteTestOrganization } from './helpers/cleanup.js';
import { hashPassword } from '../../../server/src/auth/password.js';
import { createOrganizationByPlatformAdmin } from '../../../server/src/services/platformAdmin.service.js';

// The subscription, billing, role and company-lifecycle rules, exercised through the real HTTP pipeline
// (helmet, CSRF, sessions, authentication, permissions, validation) against the real database.

const suffix = uniqueSuffix();
const PASSWORD = 'Correct-Falcon-Runway9';
const ORIGIN = 'http://localhost:5173';
const admins = {};
const planIds = [];
let orgA; let orgB; let plan; let planFull;

const put = (agent, csrf, path, body) => agent.put(path).set('X-CSRF-Token', csrf).set('Origin', ORIGIN).send(body ?? {});

async function platformAgent(role) {
  const email = `http-${role}-${suffix}@rems-test.local`;
  const admin = await prisma.platformAdmin.create({ data: { firstName: role, lastName: 'Test', email, role, passwordHash: await hashPassword(PASSWORD) } });
  const agent = newAgent();
  const csrf = await primeCsrf(agent);
  const res = await authedPost(agent, csrf, '/api/v1/platform-admin/auth/login', { email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`platform login failed for ${role}: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, csrf, admin, email };
}

// A real company with an administrator who signs in through the company's own login route.
async function tenant(label) {
  const slug = `http-${label}-${suffix}`.toLowerCase().slice(0, 48);
  const email = `${slug}@rems-test.local`;
  const { organization } = await createOrganizationByPlatformAdmin({
    name: `Http ${label} ${suffix}`, slug, adminFirstName: 'Admin', adminLastName: 'User', adminEmail: email, primaryColor: '#0f172a', secondaryColor: '#0ea5e9',
  }, { id: null, firstName: 'Test', lastName: 'Setup', email: 'setup@rems-test.local' });
  await prisma.user.updateMany({ where: { organizationId: organization.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
  const agent = newAgent();
  const csrf = await primeCsrf(agent);
  const res = await authedPost(agent, csrf, `/api/v1/orgs/${slug}/auth/login`, { email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`tenant login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, csrf, organizationId: organization.id, slug };
}

beforeAll(async () => {
  for (const role of ['super_admin', 'support', 'finance', 'admin']) admins[role] = await platformAgent(role);
  orgA = await tenant('a');
  orgB = await tenant('b');
}, 120_000);

afterAll(async () => {
  await deleteTestOrganization(orgA?.organizationId);
  await deleteTestOrganization(orgB?.organizationId);
  if (planIds.length) await prisma.subscriptionPlan.deleteMany({ where: { id: { in: planIds } } }).catch(() => {});
  const emails = Object.values(admins).map((a) => a.email);
  await prisma.platformAuditLog.deleteMany({ where: { actorEmail: { in: [...emails, 'setup@rems-test.local'] } } }).catch(() => {});
  await prisma.platformAdmin.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
}, 120_000);

describe('platform roles are enforced on the API', () => {
  it('rejects anonymous requests', async () => {
    expect((await newAgent().get('/api/v1/platform-admin/plans')).status).toBe(401);
  });
  it('lets support read plans but not create them', async () => {
    const { agent, csrf } = admins.support;
    expect((await agent.get('/api/v1/platform-admin/plans')).status).toBe(200);
    const res = await authedPost(agent, csrf, '/api/v1/platform-admin/plans', { code: `x-${suffix}`, name: 'X', prices: { monthly: 1 } });
    expect(res.status).toBe(403);
  });
  it('keeps finance away from tenant data but lets it read billing', async () => {
    const { agent } = admins.finance;
    expect((await agent.get('/api/v1/platform-admin/data/properties')).status).toBe(403);
    expect((await agent.get('/api/v1/platform-admin/billing/invoices')).status).toBe(200);
  });
  it('stops the everyday admin role recording payments or managing admins', async () => {
    const { agent, csrf } = admins.admin;
    expect((await authedPost(agent, csrf, '/api/v1/platform-admin/billing/invoices', { organizationId: orgA.organizationId })).status).toBe(403);
    expect((await agent.get('/api/v1/platform-admin/admins')).status).toBe(403);
    expect((await agent.get('/api/v1/platform-admin/data/properties')).status).toBe(200);
  });
  it('only a super administrator can change roles, and never their own', async () => {
    const { agent, csrf, admin } = admins.super_admin;
    expect((await authedPatch(agent, csrf, `/api/v1/platform-admin/admins/${admin.id}/role`, { role: 'support' })).status).toBe(400);
    const support = admins.support;
    expect((await authedPatch(support.agent, support.csrf, `/api/v1/platform-admin/admins/${admins.finance.admin.id}/role`, { role: 'admin' })).status).toBe(403);
  });
});

describe('plans, entitlements and limits over HTTP', () => {
  it('creates a plan with validation and refuses a duplicate code', async () => {
    const { agent, csrf } = admins.super_admin;
    const bad = await authedPost(agent, csrf, '/api/v1/platform-admin/plans', { code: `bad-${suffix}`, name: 'Bad', prices: { monthly: -5 } });
    expect(bad.status).toBe(422);
    const ok = await authedPost(agent, csrf, '/api/v1/platform-admin/plans', {
      code: `http-${suffix}`, name: 'Http Starter', maxProperties: 1, maxUsers: 5, features: ['reports'], prices: { monthly: 100, annual: 1000 },
    });
    expect(ok.status).toBe(201);
    plan = ok.body.data; planIds.push(plan.id);
    expect((await authedPost(agent, csrf, '/api/v1/platform-admin/plans', { code: `http-${suffix}`, name: 'Dup', prices: { monthly: 1 } })).status).toBe(409);
    const full = await authedPost(agent, csrf, '/api/v1/platform-admin/plans', { code: `http-full-${suffix}`, name: 'Http Full', maxProperties: 10, features: ['reports', 'expenses'], prices: { monthly: 300 } });
    planFull = full.body.data; planIds.push(planFull.id);
  });

  it('assigns the plan, which starts a 14-day trial', async () => {
    const { agent, csrf } = admins.super_admin;
    const res = await put(agent, csrf, `/api/v1/platform-admin/organizations/${orgA.organizationId}/subscription`, { planId: plan.id, interval: 'monthly' });
    expect(res.status).toBe(200);
    expect(res.body.data.subscription.status).toBe('trialing');
    const days = Math.round((new Date(res.body.data.subscription.trialEndsAt) - new Date(res.body.data.subscription.trialStartedAt)) / 86400000);
    expect(days).toBe(14);
  });

  it('blocks a module the plan lacks, on the server', async () => {
    const res = await orgA.agent.get('/api/v1/expenses/categories');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FEATURE_NOT_IN_PLAN');
  });

  it('enforces the property limit through the API', async () => {
    const body = (n) => ({ propertyCode: `HT-${suffix}-${n}`, name: `Http ${n}`, propertyType: 'residential', address: '1 Test St' });
    expect((await authedPost(orgA.agent, orgA.csrf, '/api/v1/properties', body(1))).status).toBe(201);
    const second = await authedPost(orgA.agent, orgA.csrf, '/api/v1/properties', body(2));
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('PLAN_LIMIT_REACHED');
    expect(second.body.error.details).toMatchObject({ resource: 'properties', limit: 1, used: 1 });
  });

  it('shows a company only its own subscription', async () => {
    const mine = await orgA.agent.get('/api/v1/organizations/me/subscription');
    expect(mine.body.data.subscription.plan.code).toBe(plan.code);
    const other = await orgB.agent.get('/api/v1/organizations/me/subscription');
    expect(other.body.data.subscribed).toBe(false);
  });
});

describe('billing and the access gate over HTTP', () => {
  let invoiceId;
  it('creates one invoice per period and records a payment', async () => {
    const { agent, csrf } = admins.super_admin;
    const a = await authedPost(agent, csrf, '/api/v1/platform-admin/billing/invoices', { organizationId: orgA.organizationId });
    expect(a.status).toBe(201);
    invoiceId = a.body.data.id;
    const again = await authedPost(agent, csrf, '/api/v1/platform-admin/billing/invoices', { organizationId: orgA.organizationId });
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(invoiceId);
    const wrong = await authedPost(agent, csrf, `/api/v1/platform-admin/billing/invoices/${invoiceId}/payments`, { amount: 5, currency: 'SLE', method: 'bank_transfer', reference: `R-${suffix}` });
    expect(wrong.status).toBe(400);
  });

  it('a company only ever sees its own invoices', async () => {
    const own = await orgA.agent.get('/api/v1/billing/invoices');
    expect(own.status).toBe(200);
    expect(own.body.data.map((i) => i.id)).toContain(invoiceId);
    const other = await orgB.agent.get('/api/v1/billing/invoices');
    expect(other.body.data.find((i) => i.id === invoiceId)).toBeUndefined();
  });

  it('pauses everything except billing when the subscription expires, then restores access on payment', async () => {
    const { agent, csrf } = admins.super_admin;
    const exp = await authedPatch(agent, csrf, `/api/v1/platform-admin/organizations/${orgA.organizationId}/subscription/status`, { status: 'expired', reason: 'Test expiry' });
    expect(exp.status).toBe(200);
    await new Promise((r) => setTimeout(r, 16_000)); // the access state is cached for a few seconds
    const blocked = await orgA.agent.get('/api/v1/properties');
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
    expect((await orgA.agent.get('/api/v1/billing/invoices')).status).toBe(200);
    expect((await orgA.agent.get('/api/v1/organizations/me/subscription')).status).toBe(200);

    const pay = await authedPost(agent, csrf, `/api/v1/platform-admin/billing/invoices/${invoiceId}/payments`, { amount: 100, currency: 'SLE', method: 'bank_transfer', reference: `R-${suffix}` });
    expect(pay.status).toBe(201);
    expect(pay.body.data.reactivated).toBe(true);
    expect((await orgA.agent.get('/api/v1/properties')).status).toBe(200);
    const dup = await authedPost(agent, csrf, `/api/v1/platform-admin/billing/invoices/${invoiceId}/payments`, { amount: 100, currency: 'SLE', method: 'bank_transfer', reference: `R-${suffix}-2` });
    expect(dup.status).toBe(409);
  }, 60_000);
});

describe('company suspension over HTTP', () => {
  it('needs a reason, then shuts the company out and lets it back in on activation', async () => {
    const { agent, csrf } = admins.super_admin;
    const path = `/api/v1/platform-admin/organizations/${orgB.organizationId}/status`;
    expect((await authedPatch(agent, csrf, path, { status: 'suspended' })).status).toBe(422);
    expect((await authedPatch(agent, csrf, path, { status: 'suspended', reason: 'Test suspension' })).status).toBe(200);
    const blocked = await orgB.agent.get('/api/v1/properties');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('COMPANY_SUSPENDED');
    expect((await authedPatch(agent, csrf, path, { status: 'active' })).status).toBe(200);
  });
  it('lets only roles with companies:delete delete a company', async () => {
    const s = admins.support;
    expect((await authedPatch(s.agent, s.csrf, `/api/v1/platform-admin/organizations/${orgB.organizationId}/status`, { status: 'deleted', reason: 'nope' })).status).toBe(403);
  });
});
