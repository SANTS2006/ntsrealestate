import { useState } from 'react';
import { platformAdminApi } from '../../api/platformAdmin.js';

export const ROLE_LABELS = { super_admin: 'Super administrator', admin: 'Platform administrator', support: 'Support administrator', finance: 'Finance administrator' };
export const ROLE_HELP = {
  super_admin: 'Everything, including money, other admins and backups.',
  admin: 'Companies, plans and tenant data. No payments, admins or backups.',
  support: 'Look things up and answer enquiries. Read-only otherwise.',
  finance: 'Record and reverse payments. No tenant data.',
};
export const selectClass = 'rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

// A person's role: a plain label, or (for a super administrator looking at someone else) a selector.
export function RoleControl({ admin, me, onChanged, onError }) {
  const [busy, setBusy] = useState(false);
  const canEdit = me?.role === 'super_admin' && admin.id !== me?.id;
  if (!canEdit) return <span className="text-sm text-slate-700 dark:text-slate-300">{ROLE_LABELS[admin.role] ?? admin.role}</span>;
  const change = async (e) => {
    setBusy(true);
    try { await platformAdminApi.setAdminRole(admin.id, e.target.value); await onChanged(); } catch (err) { onError(err.message); } finally { setBusy(false); }
  };
  return (
    <select value={admin.role} onChange={change} disabled={busy} aria-label={`Role for ${admin.firstName} ${admin.lastName}`} className={selectClass}>
      {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}
