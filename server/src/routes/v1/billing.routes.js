import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/authorize.js';
import * as billingController from '../../controllers/billing.controller.js';

// A company's own billing: its invoices and payment history. Always scoped to the signed-in user's
// organization on the server (there is no organization id in the URL to tamper with), and reachable
// even while the company is paused for non-payment.
export const billingRouter = Router();

billingRouter.use(authenticate);
billingRouter.get('/invoices', requirePermission('organizations:read'), billingController.myInvoices);
billingRouter.get('/payments', requirePermission('organizations:read'), billingController.myPayments);
