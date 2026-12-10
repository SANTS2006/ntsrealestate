import { prisma } from '../../config/database.js';
import { isAccessBlocked, DEFAULT_GRACE_DAYS } from './planRules.js';

const TTL_MS = 15_000;
const cache = new Map();
const grace = () => Number(process.env.SUBSCRIPTION_GRACE_DAYS ?? DEFAULT_GRACE_DAYS);

// Is this company currently shut out of the operational app because of its subscription? Cached for a few
// seconds so the check doesn't add a query to every request; any change to a subscription calls invalidateAccess().
export async function getAccessState(organizationId) {
  const hit = cache.get(organizationId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.state;
  const sub = await prisma.tenantSubscription.findUnique({ where: { organizationId }, select: { status: true, currentPeriodEnd: true } });
  const state = { blocked: isAccessBlocked(sub, new Date(), grace()), status: sub?.status ?? null };
  cache.set(organizationId, { state, at: Date.now() });
  return state;
}

export function invalidateAccess(organizationId) {
  cache.delete(organizationId);
}

// The only API areas a blocked company can still reach: signing in/out, its own organisation and subscription
// details, and billing — enough to see what is owed and get back in good standing.
const ALLOWED_WHEN_BLOCKED = ['/api/v1/auth', '/api/v1/organizations/me', '/api/v1/billing'];
export const isAllowedWhenBlocked = (url) => ALLOWED_WHEN_BLOCKED.some((p) => url === p || url.startsWith(`${p}/`) || url.startsWith(`${p}?`));
