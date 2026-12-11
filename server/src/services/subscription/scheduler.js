import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { expireTrials } from '../subscription.service.js';
import { generateDueInvoices, markOverdue, sendReminders } from '../billing.service.js';
import { reconcileOnlinePayments } from '../onlinePayment.service.js';
import { reconcileWithdrawals } from '../platformWithdrawal.service.js';
import { reconcileCompanyWithdrawals } from '../companyFunds.service.js';

const TICK_MS = 60 * 60 * 1000; // hourly
let timer = null;
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try { await expireTrials(); await generateDueInvoices(); await markOverdue(); await sendReminders(); await reconcileOnlinePayments(); await reconcileWithdrawals(); await reconcileCompanyWithdrawals(); } catch (err) { logger.error({ err }, 'subscription scheduler tick failed'); } finally { running = false; }
}

// Runs once at start-up (to catch anything that lapsed while the server was down) and then hourly.
// Every job inside is idempotent, so overlapping or repeated runs are harmless.
export function startSubscriptionScheduler() {
  if (env.NODE_ENV === 'test' || timer) return;
  setTimeout(tick, 15_000).unref();
  timer = setInterval(tick, TICK_MS);
  timer.unref();
  logger.info('Subscription scheduler on (hourly)');
}

export function stopSubscriptionScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
