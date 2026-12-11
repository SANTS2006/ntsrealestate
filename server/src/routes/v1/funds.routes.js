import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/authorize.js';
import { csrfProtection } from '../../middleware/csrf.js';
import { authRateLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import * as c from '../../controllers/companyFunds.controller.js';
import { saveConnectionSchema, requestFundsWithdrawalSchema, listFundsWithdrawalsSchema, fundsWithdrawalIdSchema } from '../../validators/companyFunds.validators.js';

// A company's own Monime account and the money in it. Every route is scoped on the server to the signed-in user's
// company, requires the permission to manage the organisation, and the service additionally requires the
// administrator role. Secrets are accepted here but never returned.
export const fundsRouter = Router();

fundsRouter.use(authenticate);
const manage = requirePermission('organizations:update');
fundsRouter.get('/connection', manage, c.getConnection);
fundsRouter.put('/connection', manage, csrfProtection, authRateLimiter(10), validate(saveConnectionSchema), c.saveConnection);
fundsRouter.post('/connection/verify', manage, csrfProtection, c.verifyConnection);
fundsRouter.delete('/connection', manage, csrfProtection, c.disconnect);
fundsRouter.get('/overview', manage, c.overview);
fundsRouter.get('/withdrawals', manage, validate(listFundsWithdrawalsSchema), c.list);
fundsRouter.post('/withdrawals', manage, csrfProtection, authRateLimiter(10), validate(requestFundsWithdrawalSchema), c.create);
fundsRouter.post('/withdrawals/:id/sync', manage, csrfProtection, validate(fundsWithdrawalIdSchema), c.sync);
