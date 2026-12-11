import { AppError } from '../../utils/AppError.js';
import { toMinorUnits } from './client.js';

// Payout destinations exactly as Monime's OpenAPI describes them (POST /v1/payouts, release caph.2025-08-23):
//   bank   { type:'bank',   providerId: slb001|slb004|slb007, accountNumber }
//   momo   { type:'momo',   providerId: m17|m18,              phoneNumber }
//   wallet { type:'wallet', providerId: dw001,                walletId }
const BANKS = ['slb001', 'slb004', 'slb007'];
const MOMO = ['m17', 'm18'];
const WALLETS = ['dw001'];

export function normalizeDestination(input) {
  const d = input ?? {};
  const bad = (m) => { throw AppError.badRequest(m); };
  if (d.type === 'bank') {
    if (!BANKS.includes(d.providerId)) bad('Choose a supported bank.');
    const accountNumber = String(d.accountNumber ?? '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9-]{4,40}$/.test(accountNumber)) bad('Enter a valid bank account number.');
    return { type: 'bank', providerId: d.providerId, accountNumber };
  }
  if (d.type === 'momo') {
    if (!MOMO.includes(d.providerId)) bad('Choose a supported mobile-money provider.');
    const phoneNumber = String(d.phoneNumber ?? '').replace(/[\s()-]+/g, '');
    if (!/^\+?\d{6,15}$/.test(phoneNumber)) bad('Enter a valid mobile number.');
    return { type: 'momo', providerId: d.providerId, phoneNumber };
  }
  if (d.type === 'wallet') {
    if (!WALLETS.includes(d.providerId)) bad('Choose a supported wallet.');
    const walletId = String(d.walletId ?? '').trim();
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(walletId)) bad('Enter a valid wallet id.');
    return { type: 'wallet', providerId: d.providerId, walletId };
  }
  return bad('Choose where to send the money: bank, mobile money or wallet.');
}

// What the payout request body is for a stored withdrawal. Built the same way every time, because Monime's
// idempotency only accepts a retry whose body matches the original byte for byte.
export function buildPayoutBody(withdrawal) {
  const d = withdrawal.destination;
  const destination = d.type === 'bank' ? { type: 'bank', providerId: d.providerId, accountNumber: d.accountNumber }
    : d.type === 'momo' ? { type: 'momo', providerId: d.providerId, phoneNumber: d.phoneNumber }
      : { type: 'wallet', providerId: d.providerId, walletId: d.walletId };
  return { amount: { currency: withdrawal.currency, value: toMinorUnits(withdrawal.amount) }, destination, metadata: { withdrawalId: withdrawal.id } };
}

// Shown in lists and logs: enough to recognise the destination, never the whole number.
export function maskDestination(d) {
  const tail = (s) => (s && s.length > 4 ? `••••${s.slice(-4)}` : '••••');
  if (!d) return null;
  if (d.type === 'bank') return { type: 'bank', providerId: d.providerId, account: tail(d.accountNumber) };
  if (d.type === 'momo') return { type: 'momo', providerId: d.providerId, account: tail(d.phoneNumber) };
  return { type: 'wallet', providerId: d.providerId, account: tail(d.walletId) };
}

// Monime payout statuses (pending, processing, completed, failed) → ours.
export const mapPayoutStatus = (s) => ({ completed: 'completed', failed: 'failed' }[s] ?? 'processing');
