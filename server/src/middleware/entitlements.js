import { asyncHandler } from '../utils/asyncHandler.js';
import { authenticate } from './auth.js';
import { assertFeature } from '../services/subscription.service.js';

// Blocks a whole API area unless the signed-in company's plan includes the feature.
// Authenticates first (it is cheap to repeat: `authenticate` skips itself once req.user is set), so the
// check always runs against the caller's own company, never anything the client sent.
// The plan is enforced here on the server; hiding a menu item in the UI is only a convenience.
export function requireFeature(featureKey) {
  return [
    authenticate,
    asyncHandler(async (req, res, next) => {
      await assertFeature(req.user.organizationId, featureKey);
      next();
    }),
  ];
}
