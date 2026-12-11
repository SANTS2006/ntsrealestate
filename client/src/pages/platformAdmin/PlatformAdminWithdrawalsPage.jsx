import { useCallback, useEffect, useState } from 'react';
import { Banknote } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { LoadingState } from '../../components/ui/Spinner.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { platformAdminApi } from '../../api/platformAdmin.js';
import { fieldClass, Label, money, dateFmt } from '../../components/platformAdmin/planUi.jsx';

const TONE = { requested: 'warning', processing: 'brand', completed: 'success', failed: 'danger', needs_review: 'danger' };
const LABEL = { requested: 'Sending…', processing: 'Processing', completed: 'Completed', failed: 'Failed', needs_review: 'Needs review' };
const PROVIDERS = {
  momo: { label: 'Mobile money', field: 'phoneNumber', fieldLabel: 'Mobile number', options: [['m17', 'Orange Money (m17)'], ['m18', 'Mobile money (m18)']] },
  bank: { label: 'Bank', field: 'accountNumber', fieldLabel: 'Account number', options: [['slb001', 'Bank slb001'], ['slb004', 'Bank slb004'], ['slb007', 'Bank slb007']] },
  wallet: { label: 'Digital wallet', field: 'walletId', fieldLabel: 'Wallet id', options: [['dw001', 'Wallet dw001']] },
};
const errorText = (e) => (e.code === 'INSUFFICIENT_BALANCE' ? e.message : e.details?.map?.((d) => d.message).filter(Boolean).join(' ') || e.message);

// Paying out the platform's own subscription revenue from its Monime account. The balance shown is Monime's own;
// money reserved by withdrawals still in flight is taken off what can be withdrawn.
export default function PlatformAdminWithdrawalsPage() {
  useDocumentTitle('Withdrawals — Platform Admin');
  const [overview, setOverview] = useState(null);
  const [list, setList] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(null);

  const load = useCallback(() => {
    platformAdminApi.withdrawalOverview().then((r) => setOverview(r.data)).catch((e) => setError(e.message));
    platformAdminApi.withdrawalList({ page, pageSize: 15 }).then((r) => setList({ rows: r.data, meta: r.meta })).catch((e) => setError(e.message));
  }, [page]);
  useEffect(() => { load(); }, [load]);

  const refresh = async (id) => {
    setSyncing(id); setError(null);
    try { await platformAdminApi.withdrawalSync(id); load(); } catch (e) { setError(errorText(e)); } finally { setSyncing(null); }
  };

  const cur = overview?.balance?.currency ?? 'SLE';
  return (
    <>
      <PageHeader
        icon={Banknote} eyebrow="Platform" title="Withdrawals" description="Pay out the platform’s subscription revenue from its Monime account."
        action={<Button disabled={!overview?.configured || !overview?.balance} onClick={() => { setNotice(null); setOpen(true); }}>New withdrawal</Button>}
      />
      {error && <Alert variant="error" className="mt-6">{error}</Alert>}
      {notice && <Alert variant="success" className="mt-6">{notice}</Alert>}
      {overview && !overview.configured && <Alert variant="warning" className="mt-6">Withdrawals aren’t set up. Set MONIME_ACCESS_TOKEN, MONIME_SPACE_ID and MONIME_FINANCIAL_ACCOUNT_ID on the server (see .env.example).</Alert>}
      {overview?.error && <Alert variant="error" className="mt-6">The account balance couldn’t be read: {overview.error}</Alert>}

      {overview?.configured && (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card label="Account balance" value={overview.balance ? money(overview.balance.amount, cur) : '—'} />
          <Card label="Reserved by pending withdrawals" value={money(overview.reserved, cur)} />
          <Card label="Available to withdraw" value={overview.availableToWithdraw === null ? '—' : money(overview.availableToWithdraw, cur)} strong />
          <Card label="Subscription payments recorded" value={money(overview.recordedSubscriptionPayments, cur)} hint="All time, from invoices" />
        </div>
      )}

      <div className="mt-6 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">History</h2>
        <a href="/api/v1/platform-admin/withdrawals/export" className="text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">Export CSV</a>
      </div>
      <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {!list && !error && <div className="p-8"><LoadingState label="Loading…" /></div>}
        {list && list.rows.length === 0 && <p className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">No withdrawals yet.</p>}
        {list && list.rows.length > 0 && (
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400"><tr><th className="px-3 py-2">Requested</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">To</th><th className="px-3 py-2">By</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {list.rows.map((w) => (
                <tr key={w.id}>
                  <td className="px-3 py-2 whitespace-nowrap">{dateFmt(w.createdAt)}</td>
                  <td className="px-3 py-2 whitespace-nowrap font-medium">{money(w.amount, w.currency)}</td>
                  <td className="px-3 py-2">{PROVIDERS[w.destination.type]?.label}<span className="block text-xs text-slate-500">{w.destination.providerId} · {w.destination.account}</span></td>
                  <td className="px-3 py-2">{w.requestedByName}</td>
                  <td className="px-3 py-2"><Badge tone={TONE[w.status]}>{LABEL[w.status]}</Badge>{(w.failureMessage) && <span className="block max-w-xs break-words text-xs text-slate-500">{w.failureMessage}</span>}</td>
                  <td className="px-3 py-2 text-right">{['requested', 'processing', 'needs_review'].includes(w.status) && <Button size="sm" variant="secondary" loading={syncing === w.id} onClick={() => refresh(w.id)}>Refresh</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {list && list.meta.totalPages > 1 && <div className="mt-4"><Pagination page={list.meta.page} totalPages={list.meta.totalPages} total={list.meta.total} pageSize={list.meta.pageSize} onPageChange={setPage} /></div>}

      <WithdrawModal open={open} overview={overview} onClose={() => setOpen(false)} onDone={(w) => { setOpen(false); setNotice(w.status === 'failed' ? `Monime refused the withdrawal: ${w.failureMessage ?? ''}` : 'Withdrawal requested. It is completed once Monime confirms the payout.'); load(); }} />
    </>
  );
}

const Card = ({ label, value, hint, strong }) => (
  <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
    <p className={`break-words ${strong ? 'text-2xl font-bold' : 'text-xl font-semibold'} text-slate-900 dark:text-slate-100`}>{value}</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>{hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
  </div>
);

function WithdrawModal({ open, overview, onClose, onDone }) {
  const [form, setForm] = useState({ amount: '', type: 'momo', providerId: 'm17', account: '', password: '', confirm: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setForm({ amount: '', type: 'momo', providerId: 'm17', account: '', password: '', confirm: false }); setError(null); } }, [open]);
  const p = PROVIDERS[form.type];
  const cur = overview?.balance?.currency ?? 'SLE';
  const setType = (type) => setForm({ ...form, type, providerId: PROVIDERS[type].options[0][0], account: '' });

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const res = await platformAdminApi.withdrawalCreate({ amount: Number(form.amount), currency: cur, destination: { type: form.type, providerId: form.providerId, [p.field]: form.account }, password: form.password, confirm: true });
      onDone(res.data);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="New withdrawal" description={`Available now: ${overview?.availableToWithdraw === null ? '—' : money(overview?.availableToWithdraw, cur)}. Fees, if any, are applied by Monime and shown once the payout is processed.`}>
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Label label={`Amount (${cur})`}><input className={fieldClass} type="number" min="0.01" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Send to"><select className={fieldClass} value={form.type} onChange={(e) => setType(e.target.value)}>{Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Label>
          <Label label="Provider"><select className={fieldClass} value={form.providerId} onChange={(e) => setForm({ ...form, providerId: e.target.value })}>{p.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Label>
        </div>
        <Label label={p.fieldLabel}><input className={fieldClass} required value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value })} autoComplete="off" /></Label>
        <Label label="Your password" hint="Required to confirm that you are the one moving money."><input className={fieldClass} type="password" required autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Label>
        <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300"><input type="checkbox" className="mt-1" checked={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.checked })} /> I confirm I want to send {form.amount ? money(Number(form.amount), cur) : 'this amount'} to this destination. This can’t be undone.</label>
        <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" variant="danger" loading={busy} disabled={!form.confirm || !form.amount || !form.account || !form.password}>Withdraw</Button></div>
      </form>
    </Modal>
  );
}
