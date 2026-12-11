import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

// A small client for the parts of the Monime API this app uses, written to the official docs
// (https://docs.monime.io, release caph.2025-08-23): bearer token, Monime-Space-Id on every call,
// Idempotency-Key on every create. `fetchImpl` is injectable so the request shapes can be tested without the network.
const SUPPORTED_CURRENCIES = ['SLE', 'USD'];

export const monimeConfigured = () => Boolean(env.MONIME_ACCESS_TOKEN && env.MONIME_SPACE_ID);
export const webhookConfigured = () => Boolean(env.MONIME_WEBHOOK_SECRET);

// Monime amounts are integers in the minor unit: SLE 250.00 is 25000.
export const toMinorUnits = (amount) => Math.round(Number(amount) * 100);
export const fromMinorUnits = (value) => Number(value) / 100;

const envConfig = () => ({ token: env.MONIME_ACCESS_TOKEN, spaceId: env.MONIME_SPACE_ID, base: env.MONIME_API_BASE, version: env.MONIME_API_VERSION });

// `config` and `fetchImpl` can be supplied by tests; in production both come from the environment.
async function call(method, path, { body, idempotencyKey, fetchImpl = fetch, config = envConfig() } = {}) {
  if (!config.token || !config.spaceId) throw new AppError('ONLINE_PAYMENTS_UNAVAILABLE', 'Online payments are not set up.', 503);
  const headers = {
    Authorization: `Bearer ${config.token}`, 'Monime-Space-Id': config.spaceId, Accept: 'application/json',
    ...(config.version ? { 'Monime-Version': config.version } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  };
  let res;
  try {
    res = await fetchImpl(`${config.base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new AppError('ONLINE_PAYMENTS_UNREACHABLE', 'The payment service could not be reached. Please try again.', 502, { cause: err.name });
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    // The reason code is Monime's own; the message shown to people stays generic.
    throw new AppError('ONLINE_PAYMENTS_ERROR', 'The payment service rejected the request.', res.status >= 500 ? 502 : 400, { status: res.status, reason: json.error?.reason });
  }
  return json.result;
}

// Starts a hosted checkout for one invoice. The invoice id travels as the session's reference, so the
// payment can be matched back to it; the idempotency key makes a repeated click return the same session.
export async function createCheckoutSession({ invoice, successUrl, cancelUrl }, opts) {
  if (!SUPPORTED_CURRENCIES.includes(invoice.currency)) throw AppError.badRequest(`Online payment supports ${SUPPORTED_CURRENCIES.join(' and ')} only.`);
  return call('POST', '/v1/checkout-sessions', {
    ...opts,
    idempotencyKey: `invoice-${invoice.id}`,
    body: {
      name: `Subscription ${invoice.number}`.slice(0, 150),
      reference: invoice.id,
      description: `${invoice.planName} subscription`.slice(0, 1000),
      successUrl, cancelUrl,
      lineItems: [{ type: 'custom', name: `${invoice.planName} subscription`.slice(0, 100), price: { currency: invoice.currency, value: toMinorUnits(invoice.amount) }, quantity: 1, reference: invoice.number.slice(0, 100) }],
      metadata: { invoiceId: invoice.id, organizationId: invoice.organizationId },
    },
  });
}

export const getCheckoutSession = (id, opts) => call('GET', `/v1/checkout-sessions/${encodeURIComponent(id)}`, opts);

// Only used to read the platform account's balance for display. Moving money out is deliberately not built.
export const getFinancialAccountBalance = (id, opts) => call('GET', `/v1/financial-accounts/${encodeURIComponent(id)}?withBalance=true`, opts);

// Sends money out of the platform's own Monime account. The idempotency key makes a retry safe: Monime returns the
// original result instead of paying twice, as long as the body is identical.
export const createPayout = (body, idempotencyKey, opts) => call('POST', '/v1/payouts', { ...opts, body, idempotencyKey });
export const getPayout = (id, opts) => call('GET', `/v1/payouts/${encodeURIComponent(id)}`, opts);

export const newIdempotencyKey = () => randomUUID();
