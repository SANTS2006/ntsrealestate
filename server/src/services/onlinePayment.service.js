import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { appBaseUrl } from '../utils/appUrl.js';
import { verifyMonimeSignature } from '../integrations/monime/signature.js';
import { createCheckoutSession, getCheckoutSession, fromMinorUnits, monimeConfigured } from '../integrations/monime/client.js';
import { recordPayment } from './billing.service.js';

const MONIME = { id: null, firstName: 'Monime', lastName: 'online payment', email: 'monime' };

export const onlinePaymentsEnabled = () => monimeConfigured();

// A company's administrator starts paying one of its own open invoices. Returns where to send them (Monime's
// hosted checkout). Starting a checkout proves nothing: the invoice only becomes paid when Monime reports the
// payment and we confirm it (see handleMonimeWebhook).
export async function startOnlinePayment(invoiceId, organizationId, opts = {}) {
  const invoice = await prisma.subscriptionInvoice.findFirst({ where: { id: invoiceId, organizationId } }); // scoped to the caller's company
  if (!invoice) throw AppError.notFound('Invoice not found.');
  if (invoice.status !== 'open') throw AppError.conflict(`This invoice is already ${invoice.status}.`);
  if (Number(invoice.amount) <= 0) throw AppError.conflict('There is nothing to pay on this invoice.');
  const base = appBaseUrl();
  const session = await createCheckoutSession({ invoice: { ...invoice, amount: Number(invoice.amount) }, successUrl: `${base}/billing?paid=1`, cancelUrl: `${base}/billing` }, opts);
  if (!session?.redirectUrl) throw new AppError('ONLINE_PAYMENTS_ERROR', 'The payment service did not return a payment page.', 502);
  return { redirectUrl: session.redirectUrl, sessionId: session.id };
}

// Handles a webhook from Monime. The signature is checked first, over the raw bytes. A "completed" event is then
// never taken at its word: the session is fetched from Monime, and the invoice is only marked paid if Monime
// itself says the session is completed and the amount and currency match the invoice. Replays are harmless:
// the payment reference is the session id, which can only be recorded once, and a paid invoice can't be paid again.
export async function handleMonimeWebhook({ rawBody, signatureHeader, secret = env.MONIME_WEBHOOK_SECRET, nowSeconds, ...opts }) {
  if (!secret) throw new AppError('WEBHOOKS_UNAVAILABLE', 'Online payments are not set up.', 503);
  const verdict = verifyMonimeSignature({ header: signatureHeader, rawBody, secret, nowSeconds });
  if (!verdict.ok) throw new AppError('INVALID_SIGNATURE', 'Invalid webhook signature.', 401, { reason: verdict.reason });

  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { throw AppError.badRequest('Malformed webhook body.'); }
  const name = event?.event?.name;
  if (name !== 'checkout_session.completed') return { handled: false, reason: 'ignored event' };

  const sessionId = event?.object?.id ?? event?.data?.id;
  if (!sessionId) return { handled: false, reason: 'no session id' };

  const session = await getCheckoutSession(sessionId, opts);
  if (session?.status !== 'completed') { logger.warn({ sessionId, status: session?.status }, 'Monime webhook for a session that is not completed'); return { handled: false, reason: 'not completed' }; }
  const invoiceId = session.reference ?? session.metadata?.invoiceId;
  const invoice = invoiceId ? await prisma.subscriptionInvoice.findUnique({ where: { id: invoiceId } }) : null;
  if (!invoice) { logger.warn({ sessionId, invoiceId }, 'Monime payment for an unknown invoice'); return { handled: false, reason: 'unknown invoice' }; }

  const items = session.lineItems?.data ?? [];
  const currencies = new Set(items.map((i) => i.price?.currency));
  const paidMinor = items.reduce((sum, i) => sum + Number(i.price?.value ?? 0) * Number(i.quantity ?? 1), 0);
  if (currencies.size !== 1 || !currencies.has(invoice.currency) || fromMinorUnits(paidMinor) !== Number(invoice.amount)) {
    logger.error({ sessionId, invoiceId, paidMinor, currency: [...currencies] }, 'Monime payment does not match the invoice; not recorded');
    return { handled: false, reason: 'amount mismatch' };
  }

  try {
    await recordPayment(invoice.id, { amount: Number(invoice.amount), currency: invoice.currency, method: 'other', provider: 'monime', reference: sessionId, note: 'Paid online through Monime' }, MONIME);
    return { handled: true };
  } catch (err) {
    if (err.statusCode === 409) return { handled: true, duplicate: true }; // already recorded: a replay
    throw err;
  }
}
