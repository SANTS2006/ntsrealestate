import { useEffect, useState } from 'react';
import { apiClient } from '../api/client.js';

// Which optional modules the signed-in company's plan includes. Only used to hide menu entries a plan
// doesn't offer — the server enforces the plan on every request regardless (see middleware/entitlements.js).
// null means "no plan limits" (a company without a subscription).
let features = null;
const listeners = new Set();

export const featureEnabled = (key) => features === null || features.includes(key);

const PATH_FEATURE = {
  '/expenses': 'expenses', '/reports/financial': 'reports', '/audit-logs': 'audit_logs',
  '/maintenance': 'maintenance', '/work-orders': 'maintenance', '/vendors': 'maintenance', '/inspections': 'inspections',
  '/agents': 'agents_network', '/network': 'agents_network', '/referrals': 'agents_network',
  '/lands': 'lands_deals', '/deals': 'lands_deals', '/my-deals': 'lands_deals',
};
export const featureForPath = (path) => PATH_FEATURE[path];

// Loads the plan's features on mount and re-renders the caller when they arrive.
export function useEntitlements() {
  const [, bump] = useState(0);
  useEffect(() => {
    const listener = () => bump((n) => n + 1);
    listeners.add(listener);
    apiClient.get('/organizations/me/subscription')
      .then((res) => { features = res.data?.subscription?.plan?.features ?? null; listeners.forEach((l) => l()); })
      .catch(() => {});
    return () => listeners.delete(listener);
  }, []);
}
