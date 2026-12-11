import { describe, it, expect } from 'vitest';
import { canChangeCompanyStatus, statusNeedsReason, companyStatusAction } from '../../../server/src/services/companyStatus.js';
import { organizationStatusSchema } from '../../../server/src/validators/platformAdmin.validators.js';

const id = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';

describe('company status rules', () => {
  it('allows suspending, deleting, reactivating and restoring', () => {
    expect(canChangeCompanyStatus('active', 'suspended')).toBe(true);
    expect(canChangeCompanyStatus('active', 'deleted')).toBe(true);
    expect(canChangeCompanyStatus('suspended', 'active')).toBe(true);
    expect(canChangeCompanyStatus('deleted', 'active')).toBe(true);
  });
  it('does not let a deleted company be suspended directly or an active one be "activated"', () => {
    expect(canChangeCompanyStatus('deleted', 'suspended')).toBe(false);
    expect(canChangeCompanyStatus('active', 'active')).toBe(false);
  });
  it('needs a reason to suspend or delete, and names the action', () => {
    expect(statusNeedsReason('suspended')).toBe(true);
    expect(statusNeedsReason('deleted')).toBe(true);
    expect(statusNeedsReason('active')).toBe(false);
    expect(companyStatusAction('deleted', 'active')).toBe('restored');
    expect(companyStatusAction('suspended', 'active')).toBe('reactivated');
  });
  it('validates the request: reason required except when activating', () => {
    const parse = (body) => organizationStatusSchema.safeParse({ params: { id }, body });
    expect(parse({ status: 'suspended' }).success).toBe(false);
    expect(parse({ status: 'deleted', reason: 'Non-payment' }).success).toBe(true);
    expect(parse({ status: 'active' }).success).toBe(true);
    expect(parse({ status: 'gone', reason: 'x' }).success).toBe(false);
  });
});
