import { Router } from 'express';
import { logger } from '../../config/logger.js';
import { handleMonimeWebhook } from '../../services/onlinePayment.service.js';
import { handleCompanyWebhook } from '../../services/companyFunds.service.js';
import { validate } from '../../middleware/validate.js';
import { companyWebhookSchema } from '../../validators/companyFunds.validators.js';

// Called by payment providers, not by people: no session, no CSRF token. What makes a request trustworthy here is the
// provider's signature over the exact bytes it sent, checked before anything is read from the body.
export const webhooksRouter = Router();

webhooksRouter.post('/monime', async (req, res, next) => {
  try {
    const result = await handleMonimeWebhook({ rawBody: req.rawBody, signatureHeader: req.get('monime-signature') });
    res.status(200).json({ received: true, handled: result.handled });
  } catch (err) {
    if (err.statusCode === 401 || err.statusCode === 503 || err.statusCode === 400) return next(err);
    // Anything else (Monime unreachable, a database hiccup): answer with an error so Monime retries later.
    logger.error({ err }, 'Monime webhook could not be processed');
    return res.status(500).json({ received: false });
  }
});

// Events from a company's OWN Monime Space (payout results). Verified with that company's webhook secret.
webhooksRouter.post('/monime/company/:organizationId', validate(companyWebhookSchema), async (req, res, next) => {
  try {
    const result = await handleCompanyWebhook({ organizationId: req.params.organizationId, rawBody: req.rawBody, signatureHeader: req.get('monime-signature') });
    res.status(200).json({ received: true, handled: result.handled });
  } catch (err) {
    if (err.statusCode === 401 || err.statusCode === 503 || err.statusCode === 400) return next(err);
    logger.error({ err }, 'company Monime webhook could not be processed');
    return res.status(500).json({ received: false });
  }
});
