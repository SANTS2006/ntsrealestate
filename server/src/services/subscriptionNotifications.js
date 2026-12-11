import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { notify } from './notification.service.js';

const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtMoney = (amount, currency) => `${currency} ${Number(amount).toLocaleString()}`;

// Tells a company's active administrators about something that happened to its subscription: an in-app
// notification plus an email (the existing notify() does both). It never fails the action that triggered it —
// errors are logged and swallowed — and callers don't wait for it.
export function notifyCompanyAdmins(organizationId, title, message) {
  return (async () => {
    const admins = await prisma.user.findMany({
      where: { organizationId, status: 'active', userRoles: { some: { role: { name: 'administrator' } } } }, select: { id: true },
    });
    await Promise.all(admins.map((a) => notify({ organizationId, userId: a.id, type: 'system', title, message })));
  })().catch((err) => logger.error({ err, organizationId, title }, 'failed to notify company administrators'));
}

export const messages = {
  trialStarted: (plan, ends) => ['Your free trial has started', `Your ${plan} trial is running until ${fmtDate(ends)}. Everything in the plan is available until then.`],
  trialEndingSoon: (ends) => ['Your free trial ends soon', `Your free trial ends on ${fmtDate(ends)}. Settle your first invoice before then to keep the system running without a pause.`],
  trialExpired: () => ['Your free trial has ended', 'Your free trial is over, so the system is paused until your first invoice is paid. Your data is safe. Open Billing to see what is owed.'],
  planChanged: (plan, price, interval) => ['Your plan has changed', `You are now on the ${plan} plan at ${fmtMoney(price.amount, price.currency)} per ${interval === 'annual' ? 'year' : 'month'}.`],
  invoiceCreated: (inv) => ['New subscription invoice', `Invoice ${inv.number} for ${fmtMoney(inv.amount, inv.currency)} (${fmtDate(inv.periodStart)} – ${fmtDate(inv.periodEnd)}) is due on ${fmtDate(inv.dueDate)}.`],
  invoiceDueSoon: (inv) => ['A subscription invoice is due soon', `Invoice ${inv.number} for ${fmtMoney(inv.amount, inv.currency)} is due on ${fmtDate(inv.dueDate)}. Pay it to avoid a pause in service.`],
  paymentReceived: (inv, reactivated) => ['Payment received', `We recorded your payment of ${fmtMoney(inv.amount, inv.currency)} for invoice ${inv.number}. Thank you.${reactivated ? ' Your system is active again.' : ''}`],
  paymentReversed: (inv) => ['A payment was reversed', `The payment for invoice ${inv.number} was reversed, so the invoice is open again. Contact the platform administrator if you didn’t expect this.`],
  pastDue: (graceDays) => ['Your subscription payment is overdue', `Your subscription period ended without payment. The system will pause ${graceDays} days after the period end unless the outstanding invoice is paid.`],
  suspended: () => ['Your subscription has been suspended', 'Your company’s subscription has been suspended and the system is paused. Contact the platform administrator.'],
  reactivated: () => ['Your subscription is active', 'Your subscription is active again and the system is available.'],
  cancelled: () => ['Your subscription was cancelled', 'Your company’s subscription has been cancelled and the system is paused.'],
  companySuspended: () => ['Your company has been suspended', 'Your company’s access has been suspended by the platform administrator. Contact them for details.'],
  companyDeleted: () => ['Your company has been removed', 'Your company has been removed from the platform. Your data is kept; contact the platform administrator if this is unexpected.'],
  companyRestored: () => ['Your company has been restored', 'Your company is available again. You can sign in as usual.'],
};
