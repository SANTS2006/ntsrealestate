// What each platform role may do. Roles are checked on the server for every platform API route; the console
// only hides what a role can't use. "super_admin" is the unrestricted owner role (every existing admin keeps it).
export const PLATFORM_ROLES = ['super_admin', 'admin', 'support', 'finance'];

export const PLATFORM_ROLE_LABELS = {
  super_admin: 'Super administrator', admin: 'Platform administrator', support: 'Support administrator', finance: 'Finance administrator',
};

const ALL = [
  'companies:read', 'companies:write', 'companies:delete', 'plans:read', 'plans:write', 'billing:read', 'billing:write',
  'data:read', 'data:write', 'data:delete', 'analytics:read', 'inquiries:manage', 'audit:read', 'admins:manage', 'system:manage', 'withdrawals:manage',
];

export const ROLE_PERMISSIONS = {
  super_admin: ALL,
  // Runs companies, plans and tenant data, but can't touch money, other admins or backups.
  admin: ['companies:read', 'companies:write', 'companies:delete', 'plans:read', 'plans:write', 'billing:read', 'data:read', 'data:write', 'data:delete', 'analytics:read', 'inquiries:manage', 'audit:read'],
  // Looks things up and answers enquiries; changes nothing.
  support: ['companies:read', 'plans:read', 'billing:read', 'data:read', 'analytics:read', 'inquiries:manage', 'audit:read'],
  // Records and reverses payments and manages withdrawals; no access to tenant data.
  finance: ['companies:read', 'plans:read', 'billing:read', 'billing:write', 'withdrawals:manage', 'analytics:read', 'audit:read'],
};

export const permissionsFor = (role) => ROLE_PERMISSIONS[role] ?? [];
export const roleCan = (role, permission) => permissionsFor(role).includes(permission);
