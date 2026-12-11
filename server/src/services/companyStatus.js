// Rules for a company's own status (separate from its billing subscription).
// A suspended or deleted company is shut out completely; nothing is ever erased.
const TRANSITIONS = {
  active: ['suspended', 'deleted'],
  suspended: ['active', 'deleted'],
  deleted: ['active'], // restoring
  cancelled: ['active', 'deleted'],
};

export const canChangeCompanyStatus = (from, to) => (TRANSITIONS[from] ?? []).includes(to);
export const statusNeedsReason = (to) => to === 'suspended' || to === 'deleted';

export function companyStatusAction(from, to) {
  if (to === 'suspended') return 'suspended';
  if (to === 'deleted') return 'deleted';
  return from === 'deleted' ? 'restored' : 'reactivated';
}
