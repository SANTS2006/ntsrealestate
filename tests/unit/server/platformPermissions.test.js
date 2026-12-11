import { describe, it, expect } from 'vitest';
import { roleCan, permissionsFor, PLATFORM_ROLES } from '../../../server/src/constants/platformPermissions.js';

describe('platform role permissions', () => {
  it('lets a super administrator do everything', () => {
    for (const p of ['billing:write', 'admins:manage', 'system:manage', 'data:delete']) expect(roleCan('super_admin', p)).toBe(true);
  });
  it('keeps money and admin management away from the everyday admin role', () => {
    expect(roleCan('admin', 'companies:delete')).toBe(true);
    expect(roleCan('admin', 'billing:write')).toBe(false);
    expect(roleCan('admin', 'admins:manage')).toBe(false);
    expect(roleCan('admin', 'system:manage')).toBe(false);
  });
  it('makes support read-only apart from enquiries', () => {
    expect(roleCan('support', 'inquiries:manage')).toBe(true);
    for (const p of ['companies:write', 'plans:write', 'billing:write', 'data:write', 'data:delete']) expect(roleCan('support', p)).toBe(false);
  });
  it('lets finance record payments but not touch tenant data or companies', () => {
    expect(roleCan('finance', 'billing:write')).toBe(true);
    for (const p of ['data:read', 'data:write', 'companies:write', 'plans:write']) expect(roleCan('finance', p)).toBe(false);
  });
  it('grants nothing to an unknown role', () => {
    expect(permissionsFor('intern')).toEqual([]);
    expect(PLATFORM_ROLES).toEqual(['super_admin', 'admin', 'support', 'finance']);
  });
});
