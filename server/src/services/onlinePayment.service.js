import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { appBaseUrl } from '../utils/appUrl.js';
import { verifyMonimeSignature } from '../integrations/monime/signature.js';
import { createCheckoutSession, getCheckoutSession, fromMinorUnits, monimeConfigured } from '../integrations/monime/client.js';
import { recordPayment } from './billing.service.js';
import { confirmPayout } from './platformWithdrawal.service.js';

const MONIME = { id: null, firstName: 'Monime', lastName: 'online payment', email: 'monime' };
const RECHECK_AFTER_MS = 2 * 60 * 1000;
const GIVE_UP_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const onlinePaymentsEnabled = () => monimeConfigured();

// A company's administrator starts paying one of its own open invoices. Returns where to send them (Monime's
// hosted checkout). Starting a checkout proves nothing: the invoice only becomes paid when Monime reports the
// payment and we confirm it (see confirmSession). The checkout is remembered so that, if the webhook never
// arrives, the scheduled reconciliation can still find it.
export async function startOnlinePayment(invoiceId, organizationId, opts = {}) {
  const invoice = await prisma.subscriptionInvoice.findFirst({ where: { id: invoiceId, organizationId } }); // scoped to the caller's company
  if (!invoice) throw AppError.notFound('Invoice not found.');
  if (invoice.status !== 'open') throw AppError.conflict(`This invoice is already ${invoice.status}.`);
  if (Number(invoice.amount) <= 0) throw AppError.conflict('There is nothing to pay on this invoice.');
  const base = appBaseUrl();
  const session = await createCheckoutSession({ invoice: { ...invoice, amount: Number(invoice.amount) }, successUrl: `${base}/billing?paid=1`, cancelUrl: `${base}/billing` }, opts);
  if (!session?.redirectUrl || !session?.id) throw new AppError('ONLINE_PAYMENTS_ERROR', 'The payment service did not return a payment page.', 502);
  await prisma.onlinePaymentSession.upsert({ where: { sessionId: session.id }, update: {}, create: { sessionId: session.id, invoiceId: invoice.id, organizationId } });
  return { redirectUrl: session.redirectUrl, sessionId: session.id };
}

const track = (sessionId, status) => prisma.onlinePaymentSession.updateMany({ where: { sessionId }, data: { status, lastCheckedAt: new Date() } });

// Asks Monime for the truth about a checkout session and, only if it was really paid in full, records the payment.
// Used by both the webhook and the scheduled reconciliation, so they can never disagree. Safe to run any number of
// times: the payment reference is the session id (recordable once), and a paid invoice can't be paid again.
export async function confirmSession(sessionId, opts = {}) {
  const session = await getCheckoutSession(sessionId, opts);
  if (session?.status === 'cancelled' || session?.status === 'expired') { await track(sessionId, session.status); return { handled: false, reason: session.status }; }
  if (session?.status !== 'completed') {
    await prisma.onlinePaymentSession.updateMany({ where: { sessionId }, data: { lastCheckedAt: new Date() } });
    logger.info({ sessionId, status: session?.status }, 'Monime session not completed (yet)');
    return { handled: false, reason: 'not completed' };
  }
  const invoiceId = session.reference ?? session.metadata?.invoiceId;
  const invoice = invoiceId ? await prisma.subscriptionInvoice.findUnique({ where: { id: invoiceId } }) : null;
  if (!invoice) { logger.warn({ sessionId, invoiceId }, 'Monime payment for an unknown invoice'); return { handled: false, reason: 'unknown invoice' }; }

  const items = session.lineItems?.data ?? [];
  const currencies = new Set(items.map((i) => i.price?.currency));
  const paidMinor = items.reduce((sum, i) => sum + Number(i.price?.value ?? 0) * Number(i.quantity ?? 1), 0);
  if (currencies.size !== 1 || !currencies.has(invoice.currency) || fromMinorUnits(paidMinor) !== Number(invoice.amount)) {
    logger.error({ sessionId, invoiceId, paidMinor, currency: [...currencies] }, 'Monime payment does not match the invoice; not recorded');
    await track(sessionId, 'mismatch');
    return { handled: false, reason: 'amount mismatch' };
  }

  try {
    await recordPayment(invoice.id, { amount: Number(invoice.amount), currency: invoice.currency, method: 'other', provider: 'monime', reference: sessionId, note: 'Paid online through Monime' }, MONIME);
    await track(sessionId, 'completed');
    return { handled: true };
  } catch (err) {
    if (err.statusCode === 409) { await track(sessionId, 'completed'); return { handled: true, duplicate: true }; } // already recorded: a replay
    throw err;
  }
}

// Handles a webhook from Monime. The signature is checked first, over the raw bytes; the event is then only a
// prompt to go and confirm with Monime (see confirmSession), never proof by itself.
export async function handleMonimeWebhook({ rawBody, signatureHeader, secret = env.MONIME_WEBHOOK_SECRET, publicKey = env.MONIME_WEBHOOK_PUBLIC_KEY, nowSeconds, ...opts }) {
  if (!secret && !publicKey) throw new AppError('WEBHOOKS_UNAVAILABLE', 'Online payments are not set up.', 503);
  const verdict = verifyMonimeSignature({ header: signatureHeader, rawBody, secret, publicKey, nowSeconds });
  if (!verdict.ok) throw new AppError('INVALID_SIGNATURE', 'Invalid webhook signature.', 401, { reason: verdict.reason });

  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { throw AppError.badRequest('Malformed webhook body.'); }
  const name = event?.event?.name;
  const sessionId = event?.object?.id ?? event?.data?.id;
  // Payout events concern withdrawals, not invoices; they too are only a prompt to read the payout back from Monime.
  if (sessionId && (name === 'payout.completed' || name === 'payout.failed')) return confirmPayout(sessionId, opts);
  if (!sessionId || !['checkout_session.completed', 'checkout_session.cancelled', 'checkout_session.expired'].includes(name)) return { handled: false, reason: 'ignored event' };
  return confirmSession(sessionId, opts);
}

// Re-checks checkouts that were started but never confirmed (a webhook that was lost, or arrived while we were down).
// Looks at sessions between two minutes and seven days old; anything Monime says was paid is recorded exactly as
// a webhook would have recorded it. Idempotent.
export async function reconcileOnlinePayments({ now = new Date(), ...opts } = {}) {
  if (!opts.config && !monimeConfigured()) return { checked: 0, paid: 0 };
  const rows = await prisma.onlinePaymentSession.findMany({
    where: { status: 'pending', createdAt: { lte: new Date(now.getTime() - RECHECK_AFTER_MS), gte: new Date(now.getTime() - GIVE_UP_AFTER_MS) } },
    orderBy: { createdAt: 'asc' }, take: 50,
  });
  let paid = 0;
  for (const r of rows) {
    try {
      const out = await confirmSession(r.sessionId, opts);
      if (out.handled && !out.duplicate) paid += 1;
    } catch (err) { logger.error({ err, sessionId: r.sessionId }, 'online payment reconciliation failed for a session'); }
  }
  if (rows.length) logger.info({ checked: rows.length, paid }, 'online payments reconciled');
  return { checked: rows.length, paid };
}
