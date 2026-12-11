import { useEffect, useState } from 'react';
import { ShieldOff, CheckCircle2, Trash2, ArchiveRestore } from 'lucide-react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { platformAdminApi } from '../../api/platformAdmin.js';

const LABEL = { active: 'Active', suspended: 'Suspended', deleted: 'Deleted', cancelled: 'Cancelled' };
const TONE = { active: 'success', suspended: 'warning', deleted: 'danger', cancelled: 'neutral' };

export const StatusBadge = ({ status }) => <Badge tone={TONE[status] ?? 'neutral'}>{LABEL[status] ?? status}</Badge>;

// The actions that make sense for a company's current status. Suspending or deleting asks for a reason first.
export function StatusButtons({ org, onChange, className }) {
  const pick = (nextStatus) => () => onChange({ org, nextStatus });
  return (
    <>
      {org.status === 'active' && <Button variant="secondary" size="sm" className={className} onClick={pick('suspended')}><ShieldOff size={14} aria-hidden="true" />Suspend</Button>}
      {org.status === 'suspended' && <Button variant="secondary" size="sm" className={className} onClick={pick('active')}><CheckCircle2 size={14} aria-hidden="true" />Activate</Button>}
      {org.status === 'deleted' && <Button variant="secondary" size="sm" className={className} onClick={pick('active')}><ArchiveRestore size={14} aria-hidden="true" />Restore</Button>}
      {org.status !== 'deleted' && <Button variant="danger" size="sm" className={className} onClick={pick('deleted')}><Trash2 size={14} aria-hidden="true" />Delete</Button>}
    </>
  );
}

const COPY = {
  suspended: { title: 'Suspend company', body: (n) => `${n} will be shut out immediately: staff, owners, agents and tenants can’t sign in, and signed-in sessions stop working. All data is kept.`, label: 'Suspend company', variant: 'danger', reason: true },
  deleted: { title: 'Delete company', body: (n) => `${n} will be removed from the active list and everyone locked out. Nothing is erased: all records, invoices and payments are kept, and you can restore the company later from the Deleted filter.`, label: 'Delete company', variant: 'danger', reason: true },
  restoring: { title: 'Restore company', body: (n) => `${n} will be able to sign in again. If its subscription has lapsed it stays paused until it pays.`, label: 'Restore company', variant: 'primary', reason: false },
  active: { title: 'Activate company', body: (n) => `${n} will be able to sign in again. If its subscription has lapsed it stays paused until it pays.`, label: 'Activate company', variant: 'primary', reason: false },
};

export function StatusDialog({ change, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (change) { setReason(''); setError(null); } }, [change]);
  const key = change ? (change.nextStatus === 'active' && change.org.status === 'deleted' ? 'restoring' : change.nextStatus) : null;
  const copy = key ? COPY[key] : null;

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const res = await platformAdminApi.setOrganizationStatus(change.org.id, change.nextStatus, copy.reason ? reason.trim() : undefined);
      onDone(res.data?.billingPaused ? `${change.org.name} is active again, but its subscription has lapsed so it stays paused until payment is recorded.` : null);
    } catch (err) { setError(err.details?.map?.((d) => d.message).join(' ') || err.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={Boolean(change)} onClose={onClose} title={copy ? `${copy.title}?` : ''} description={copy ? copy.body(change.org.name) : ''}>
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {copy && (
        <form onSubmit={submit} className="flex flex-col gap-4">
          {copy.reason && (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Reason (kept in the company’s history)</span>
              <input className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} autoFocus />
            </label>
          )}
          <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" variant={copy.variant} loading={busy}>{copy.label}</Button></div>
        </form>
      )}
    </Modal>
  );
}
