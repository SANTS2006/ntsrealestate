import { generateKeyPairSync, createSign } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { verifyMonimeSignature, signMonimePayload } from '../../../server/src/integrations/monime/signature.js';
import { createCheckoutSession, getFinancialAccountBalance, toMinorUnits, fromMinorUnits } from '../../../server/src/integrations/monime/client.js';

const secret = 'a-webhook-secret-of-sufficient-length';
const body = Buffer.from(JSON.stringify({ event: { name: 'checkout_session.completed' }, object: { id: 'sps-1' } }));
const now = 1_800_000_000;

describe('Monime webhook signature (HMAC guide)', () => {
  it('accepts a correctly signed, fresh payload', () => {
    const header = signMonimePayload({ rawBody: body, secret, t: now });
    expect(verifyMonimeSignature({ header, rawBody: body, secret, nowSeconds: now + 5 }).ok).toBe(true);
  });
  it('rejects a changed body, a wrong secret and a malformed or missing header', () => {
    const header = signMonimePayload({ rawBody: body, secret, t: now });
    expect(verifyMonimeSignature({ header, rawBody: Buffer.from(`${body}x`), secret, nowSeconds: now }).reason).toBe('mismatch');
    expect(verifyMonimeSignature({ header, rawBody: body, secret: 'another-secret-entirely!!', nowSeconds: now }).reason).toBe('mismatch');
    expect(verifyMonimeSignature({ header: 'garbage', rawBody: body, secret, nowSeconds: now }).ok).toBe(false);
    expect(verifyMonimeSignature({ header: undefined, rawBody: body, secret, nowSeconds: now }).ok).toBe(false);
  });
  it('rejects replays older than 5 minutes and timestamps more than a minute ahead', () => {
    const header = signMonimePayload({ rawBody: body, secret, t: now });
    expect(verifyMonimeSignature({ header, rawBody: body, secret, nowSeconds: now + 301 }).reason).toBe('timestamp');
    expect(verifyMonimeSignature({ header, rawBody: body, secret, nowSeconds: now - 61 }).reason).toBe('timestamp');
    expect(verifyMonimeSignature({ header, rawBody: body, secret, nowSeconds: now + 299 }).ok).toBe(true);
  });
  it('uses the t_body format from the docs (underscore, base64)', () => {
    const header = signMonimePayload({ rawBody: body, secret, t: 1700000000 });
    expect(header).toMatch(/^t=1700000000,v1=[A-Za-z0-9+/]+=*$/);
  });
});

describe('Monime requests follow the documented API', () => {
  const config = { token: 'mon_test_abcdefghij', spaceId: 'spc-123', base: 'https://api.example.test', version: 'caph.2025-08-23' };
  const invoice = { id: 'inv-1', number: 'INV-2026-000001', planName: 'Starter', currency: 'SLE', amount: 250, organizationId: 'org-1' };
  const capture = (result) => { const calls = []; return { calls, fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ success: true, messages: [], result }) }; } }; };

  it('converts between amounts and minor units', () => {
    expect(toMinorUnits(250)).toBe(25000);
    expect(toMinorUnits(19.99)).toBe(1999);
    expect(fromMinorUnits(25000)).toBe(250);
  });
  it('creates a checkout session with the required headers and body', async () => {
    const { calls, fetchImpl } = capture({ id: 'sps-1', redirectUrl: 'https://pay.example/x' });
    const session = await createCheckoutSession({ invoice, successUrl: 'https://app/ok', cancelUrl: 'https://app/no' }, { config, fetchImpl });
    expect(session.redirectUrl).toBe('https://pay.example/x');
    const { url, init } = calls[0];
    expect(url).toBe('https://api.example.test/v1/checkout-sessions');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer mon_test_abcdefghij', 'Monime-Space-Id': 'spc-123', 'Idempotency-Key': 'invoice-inv-1', 'Monime-Version': 'caph.2025-08-23' });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ reference: 'inv-1', successUrl: 'https://app/ok', cancelUrl: 'https://app/no' });
    expect(body.lineItems).toEqual([expect.objectContaining({ type: 'custom', quantity: 1, price: { currency: 'SLE', value: 25000 } })]);
    expect(body.metadata).toEqual({ invoiceId: 'inv-1', organizationId: 'org-1' });
  });
  it('refuses currencies Monime doesn’t support', async () => {
    await expect(createCheckoutSession({ invoice: { ...invoice, currency: 'EUR' }, successUrl: 'https://a', cancelUrl: 'https://b' }, { config, fetchImpl: async () => { throw new Error('should not be called'); } })).rejects.toThrow(/SLE and USD/);
  });
  it('reads a balance with withBalance=true and surfaces errors without leaking details', async () => {
    const { calls, fetchImpl } = capture({ id: 'fac-1', balance: { available: { currency: 'SLE', value: 100 } } });
    await getFinancialAccountBalance('fac-1', { config, fetchImpl });
    expect(calls[0].url).toBe('https://api.example.test/v1/financial-accounts/fac-1?withBalance=true');
    const failing = async () => ({ ok: false, status: 401, json: async () => ({ success: false, error: { code: 401, reason: 'unauthorized', message: 'secret detail' } }) });
    await expect(getFinancialAccountBalance('fac-1', { config, fetchImpl: failing })).rejects.toMatchObject({ code: 'ONLINE_PAYMENTS_ERROR', details: { reason: 'unauthorized' } });
  });
  it('reports "not set up" when no credentials are configured', async () => {
    await expect(createCheckoutSession({ invoice, successUrl: 'https://a', cancelUrl: 'https://b' }, { config: {} })).rejects.toMatchObject({ code: 'ONLINE_PAYMENTS_UNAVAILABLE', statusCode: 503 });
  });
});

describe('Monime webhook signature (ES256 option)', () => {
  
  const t = 1_800_000_000;
  const raw = Buffer.from('{"event":{"name":"checkout_session.completed"},"object":{"id":"sps-9"}}');
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const sign = (dsaEncoding) => `t=${t},v1=${createSign('sha256').update(Buffer.concat([Buffer.from(`${t}_`), raw])).sign({ key: privateKey, dsaEncoding }).toString('base64')}`;

  it('accepts a signature made with the matching private key, in either encoding', () => {
    expect(verifyMonimeSignature({ header: sign('der'), rawBody: raw, publicKey: pem, nowSeconds: t }).ok).toBe(true);
    expect(verifyMonimeSignature({ header: sign('ieee-p1363'), rawBody: raw, publicKey: pem, nowSeconds: t }).ok).toBe(true);
  });
  it('rejects a changed body, another key, a bad key and a stale timestamp', () => {
    expect(verifyMonimeSignature({ header: sign('der'), rawBody: Buffer.from('{}'), publicKey: pem, nowSeconds: t }).ok).toBe(false);
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' });
    expect(verifyMonimeSignature({ header: sign('der'), rawBody: raw, publicKey: other, nowSeconds: t }).ok).toBe(false);
    expect(verifyMonimeSignature({ header: sign('der'), rawBody: raw, publicKey: 'not a key', nowSeconds: t }).reason).toBe('bad key');
    expect(verifyMonimeSignature({ header: sign('der'), rawBody: raw, publicKey: pem, nowSeconds: t + 400 }).reason).toBe('timestamp');
  });
});
