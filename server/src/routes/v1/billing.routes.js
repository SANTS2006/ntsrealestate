import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/authorize.js';
import * as billingController from '../../controllers/billing.controller.js';
import { csrfProtection } from '../../middleware/csrf.js';
import { validate } from '../../middleware/validate.js';
import { payInvoiceSchema, changePreviewSchema, changePlanSchema } from '../../validators/billing.validators.js';

// A company's own billing: its invoices and payment history. Always scoped to the signed-in user's
// organization on the server (there is no organization id in the URL to tamper with), and reachable
// even while the company is paused for non-payment.
export const billingRouter = Router();

billingRouter.use(authenticate);
billingRouter.get('/invoices', requirePermission('organizations:read'), billingController.myInvoices);
billingRouter.get('/payments', requirePermission('organizations:read'), billingController.myPayments);
billingRouter.get('/online-payments', requirePermission('organizations:read'), billingController.onlinePaymentStatus);
billingRouter.post('/invoices/:id/pay', csrfProtection, requirePermission('organizations:update'), validate(payInvoiceSchema), billingController.payOnline);

// Switching plan: preview what it would cost, then request it. Upgrades are invoiced and apply once paid;
// downgrades and interval changes are scheduled for the next renewal.
billingRouter.get('/plans', requirePermission('organizations:read'), billingController.availablePlans);
billingRouter.get('/change-preview', requirePermission('organizations:read'), validate(changePreviewSchema), billingController.myChangePreview);
billingRouter.post('/change', csrfProtection, requirePermission('organizations:update'), validate(changePlanSchema), billingController.myChangePlan);
billingRouter.delete('/pending', csrfProtection, requirePermission('organizations:update'), billingController.myCancelPending);
