// Optional modules a subscription plan can switch on or off. Only modules that
// exist in the application and are gated by `requireFeature` on their API routes
// (see routes/v1/index.js) are listed. Everything not listed — properties,
// units, owners, tenants, leases, invoices, payments, documents, notifications,
// chat — is core and available on every plan.
export const PLAN_FEATURES = [
  { key: 'expenses', label: 'Expense management', description: 'Record and approve expenses and categories.' },
  { key: 'maintenance', label: 'Maintenance & vendors', description: 'Maintenance requests, work orders and the vendor directory.' },
  { key: 'inspections', label: 'Inspections', description: 'Move-in, move-out and routine inspections.' },
  { key: 'reports', label: 'Reports', description: 'Occupancy, rent-collection and financial reports.' },
  { key: 'audit_logs', label: 'Audit log', description: 'Organisation audit log and remarks.' },
  { key: 'agents_network', label: 'Agents, referrals & network', description: 'Agent assignments, referrals and the owner/agent network.' },
  { key: 'lands_deals', label: 'Land & deals', description: 'Land register, sales/lease deals and instalment plans.' },
];

export const PLAN_FEATURE_KEYS = PLAN_FEATURES.map((f) => f.key);

// What a plan limit counts. "Properties" are this system's equivalent of a branch.
export const LIMITED_RESOURCES = {
  properties: { label: 'properties', field: 'maxProperties' },
  users: { label: 'users', field: 'maxUsers' },
};
