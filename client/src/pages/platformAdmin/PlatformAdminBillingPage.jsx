import { useCallback, useEffect, useState } from 'react';
import { Receipt, Search } from 'lucide-react';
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

const TONE = { open: 'warning', paid: 'success', void: 'neutral', confirmed: 'success', reversed: 'danger' };
const METHODS = [['bank_transfer', 'Bank transfer'], ['mobile_money', 'Mobile money'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['card', 'Card'], ['other', 'Other']];
const errorText = (e) => e.details?.map?.((d) => d.message).filter(Boolean).join(' ') || e.message;

// Subscription invoices and the payments recorded against them. Payments are entered by hand once the money has
// actually arrived; nothing is ever deleted — invoices are voided and payments reversed, with a reason.
export default function PlatformAdminBillingPage() {
  useDocumentTitle('Billing — Platform Admin');
  const [tab, setTab] = useState('invoices');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pay, setPay] = useState(null);
  const [reason, setReason] = useState(null); // { kind: 'void'|'reverse', id, label }

  useEffect(() => { const t = setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    setError(null);
    const req = tab === 'invoices'
      ? platformAdminApi.billingInvoices({ page, pageSize: 15, status: status || undefined, search: debounced || undefined })
      : platformAdminApi.billingPayments({ page, pageSize: 15 });
    req.then((r) => setData({ rows: r.data, meta: r.meta })).catch((e) => setError(e.message));
  }, [tab, page, status, debounced]);
  useEffect(() => { setData(null); load(); }, [load]);

  const done = (msg) => { setNotice(msg); load(); };

  return (
    <>
      <PageHeader icon={Receipt} eyebrow="Platform" title="Billing" description="Subscription invoices and the payments recorded against them." />
      {error && <Alert variant="error" className="mt-6">{error}</Alert>}
      {notice && <Alert variant="success" className="mt-6">{notice}</Alert>}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {[['invoices', 'Invoices'], ['payments', 'Payments']].map(([k, l]) => (
          <button key={k} type="button" onClick={() => { setTab(k); setPage(1); setNotice(null); }} className={`rounded-full border px-3 py-1 text-sm ${tab === k ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{l}</button>
        ))}
        {tab === 'invoices' && (
          <>
            <div className="relative ml-auto min-w-[12rem] flex-1 sm:max-w-xs">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Invoice number or plan" aria-label="Search invoices" className={`${fieldClass} pl-9`} />
            </div>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status" className={`${fieldClass} w-auto`}>
              <option value="">All statuses</option><option value="open">Open</option><option value="paid">Paid</option><option value="void">Void</option>
            </select>
          </>
        )}
      </div>

      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {!data && !error && <div className="p-8"><LoadingState label="Loading…" /></div>}
        {data && data.rows.length === 0 && <p className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">{tab === 'invoices' ? 'No invoices yet. Create one from a company’s subscription, or wait for the scheduled run before each period.' : 'No payments recorded yet.'}</p>}
        {data && data.rows.length > 0 && tab === 'invoices' && (
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400"><tr><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Period</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.rows.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2 font-medium">{i.number}<span className="block text-xs font-normal text-slate-500">{i.planName} · {i.interval}</span></td>
                  <td className="px-3 py-2">{i.organization?.name ?? '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{dateFmt(i.periodStart)} – {dateFmt(i.periodEnd)}<span className="block text-xs text-slate-500">due {dateFmt(i.dueDate)}</span></td>
                  <td className="px-3 py-2 whitespace-nowrap">{money(i.amount, i.currency)}</td>
                  <td className="px-3 py-2"><Badge tone={i.overdue ? 'danger' : TONE[i.status]}>{i.overdue ? 'overdue' : i.status}</Badge>{i.voidReason && <span className="block text-xs text-slate-500">{i.voidReason}</span>}</td>
                  <td className="px-3 py-2"><div className="flex justify-end gap-2">
                    {i.status === 'open' && <Button size="sm" onClick={() => setPay(i)}>Record payment</Button>}
                    {i.status === 'open' && <Button size="sm" variant="secondary" onClick={() => setReason({ kind: 'void', id: i.id, label: i.number })}>Void</Button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.rows.length > 0 && tab === 'payments' && (
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400"><tr><th className="px-3 py-2">Received</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Method / reference</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.rows.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 whitespace-nowrap">{dateFmt(p.receivedAt)}<span className="block text-xs text-slate-500">by {p.recordedByName}</span></td>
                  <td className="px-3 py-2">{p.organization?.name ?? '—'}</td><td className="px-3 py-2">{p.invoiceNumber}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{money(p.amount, p.currency)}</td>
                  <td className="px-3 py-2 capitalize">{p.method.replace('_', ' ')}<span className="block text-xs normal-case text-slate-500">{p.reference ?? '—'}</span></td>
                  <td className="px-3 py-2"><Badge tone={TONE[p.status]}>{p.status}</Badge>{p.reversalReason && <span className="block text-xs text-slate-500">{p.reversalReason}</span>}</td>
                  <td className="px-3 py-2 text-right">{p.status === 'confirmed' && <Button size="sm" variant="secondary" onClick={() => setReason({ kind: 'reverse', id: p.id, label: `${p.invoiceNumber} payment` })}>Reverse</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.meta.totalPages > 1 && <div className="mt-4"><Pagination page={data.meta.page} totalPages={data.meta.totalPages} total={data.meta.total} pageSize={data.meta.pageSize} onPageChange={setPage} /></div>}

      <RecordPaymentModal invoice={pay} onClose={() => setPay(null)} onDone={(m) => { setPay(null); done(m); }} />
      <ReasonModal state={reason} onClose={() => setReason(null)} onDone={(m) => { setReason(null); done(m); }} />
    </>
  );
}

function RecordPaymentModal({ invoice, onClose, onDone }) {
  const [form, setForm] = useState({ method: 'bank_transfer', reference: '', receivedAt: '', note: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (invoice) { setForm({ method: 'bank_transfer', reference: '', receivedAt: new Date().toISOString().slice(0, 10), note: '' }); setError(null); } }, [invoice]);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const res = await platformAdminApi.recordPayment(invoice.id, {
        amount: invoice.amount, currency: invoice.currency, method: form.method,
        ...(form.reference.trim() ? { reference: form.reference.trim() } : {}), ...(form.note.trim() ? { note: form.note.trim() } : {}),
        ...(form.receivedAt ? { receivedAt: new Date(form.receivedAt).toISOString() } : {}),
      });
      onDone(res.data.reactivated ? 'Payment recorded and the company’s access has been restored.' : 'Payment recorded.');
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(invoice)} onClose={onClose} title={`Record payment — ${invoice?.number ?? ''}`} description="Only record money that has actually been received. The full invoice amount is paid in one go.">
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {invoice && (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60"><span className="text-slate-500">Amount due</span> <strong className="ml-2 text-slate-900 dark:text-slate-100">{money(invoice.amount, invoice.currency)}</strong> <span className="text-slate-500">· {invoice.organization?.name}</span></div>
          <Label label="Payment method"><select className={fieldClass} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Label>
          <Label label="Transaction reference" hint={form.method === 'cash' ? 'Optional for cash.' : 'The bank or mobile-money reference. The same reference can’t be recorded twice.'}><input className={fieldClass} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} required={form.method !== 'cash'} maxLength={120} /></Label>
          <Label label="Date received"><input className={fieldClass} type="date" value={form.receivedAt} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setForm({ ...form, receivedAt: e.target.value })} required /></Label>
          <Label label="Note (optional)"><input className={fieldClass} value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Label>
          <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Record payment</Button></div>
        </form>
      )}
    </Modal>
  );
}

function ReasonModal({ state, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (state) { setReason(''); setError(null); } }, [state]);
  const isVoid = state?.kind === 'void';
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (isVoid) await platformAdminApi.voidInvoice(state.id, reason.trim()); else await platformAdminApi.reversePayment(state.id, reason.trim());
      onDone(isVoid ? 'Invoice voided.' : 'Payment reversed and the invoice reopened.');
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(state)} onClose={onClose} title={`${isVoid ? 'Void invoice' : 'Reverse payment'} — ${state?.label ?? ''}`} description={isVoid ? 'A voided invoice is kept for the record but can no longer be paid.' : 'The payment stays on record as reversed, the invoice reopens and the paid period is wound back.'}>
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Label label="Reason"><input className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} autoFocus /></Label>
        <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" variant="danger" loading={busy}>{isVoid ? 'Void invoice' : 'Reverse payment'}</Button></div>
      </form>
    </Modal>
  );
}
