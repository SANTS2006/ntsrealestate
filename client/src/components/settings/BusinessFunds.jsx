import { useCallback, useEffect, useState } from 'react';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Modal } from '../ui/Modal.jsx';
import { LoadingState } from '../ui/Spinner.jsx';
import { apiClient } from '../../api/client.js';
import { fieldClass, Label, money, dateFmt } from '../platformAdmin/planUi.jsx';

const TONE = { requested: 'warning', processing: 'brand', completed: 'success', failed: 'danger', needs_review: 'danger' };
const LABEL = { requested: 'Sending…', processing: 'Processing', completed: 'Completed', failed: 'Failed', needs_review: 'Needs review' };
const PROVIDERS = {
  momo: { label: 'Mobile money', field: 'phoneNumber', fieldLabel: 'Mobile number', options: [['m17', 'Orange Money (m17)'], ['m18', 'Mobile money (m18)']] },
  bank: { label: 'Bank', field: 'accountNumber', fieldLabel: 'Account number', options: [['slb001', 'Bank slb001'], ['slb004', 'Bank slb004'], ['slb007', 'Bank slb007']] },
  wallet: { label: 'Digital wallet', field: 'walletId', fieldLabel: 'Wallet id', options: [['dw001', 'Wallet dw001']] },
};
const errText = (e) => e.details?.map?.((d) => d.message).filter(Boolean).join(' ') || e.message;
const Card = ({ label, value, strong }) => (
  <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
    <p className={`break-words ${strong ? 'text-2xl font-bold' : 'text-xl font-semibold'} text-slate-900 dark:text-slate-100`}>{value}</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
  </div>
);

// The company's own Monime account: connect it, see the balance, and withdraw the company's own money.
// The access token is sent once and never shown again; only its last four characters are.
export function BusinessFunds() {
  const [overview, setOverview] = useState(null);
  const [list, setList] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [modal, setModal] = useState(null); // 'connect' | 'withdraw'
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    apiClient.get('/funds/overview').then((r) => setOverview(r.data)).catch((e) => setError(errText(e)));
    apiClient.get('/funds/withdrawals', { params: { pageSize: 15 } }).then((r) => setList(r.data)).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (key, fn, ok) => { setBusy(key); setError(null); try { await fn(); if (ok) setNotice(ok); load(); } catch (e) { setError(errText(e)); } finally { setBusy(null); } };
  if (!overview && !error) return <LoadingState label="Loading…" />;
  const conn = overview?.connection; const bal = overview?.balance; const cur = bal?.currency ?? 'SLE';

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Business funds</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Connect your company’s own Monime account to see its balance and pay money out. This is separate from your NTS subscription, and your access token is stored encrypted and never shown again.</p>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}

      {!conn?.connected && overview && (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
          <p className="text-sm text-slate-600 dark:text-slate-300">No Monime account is connected.</p>
          <Button className="mt-3" onClick={() => { setNotice(null); setModal('connect'); }}>Connect Monime account</Button>
        </div>
      )}

      {conn?.connected && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="min-w-0 text-sm">
              <p className="font-medium text-slate-900 dark:text-slate-100">{conn.spaceId} · {conn.financialAccountId} <Badge tone={conn.status === 'connected' ? 'success' : 'danger'}>{conn.status === 'connected' ? 'Connected' : 'Needs attention'}</Badge></p>
              <p className="text-xs text-slate-500">Token {conn.tokenHint} · {conn.hasWebhookSecret ? 'webhook secret set' : 'no webhook secret'}{conn.lastVerifiedAt ? ` · checked ${dateFmt(conn.lastVerifiedAt)}` : ''}</p>
              {conn.lastError && <p className="mt-1 text-xs text-red-600">{conn.lastError}</p>}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" loading={busy === 'verify'} onClick={() => act('verify', () => apiClient.post('/funds/connection/verify'))}>Check</Button>
              <Button size="sm" variant="secondary" onClick={() => { setNotice(null); setModal('connect'); }}>Update</Button>
              <Button size="sm" variant="danger" loading={busy === 'disc'} onClick={() => window.confirm('Disconnect this Monime account? Your stored token will be deleted.') && act('disc', () => apiClient.delete('/funds/connection'), 'Monime account disconnected.')}>Disconnect</Button>
            </div>
          </div>
          {overview.error && <Alert variant="error">{overview.error}</Alert>}
          <div className="grid gap-3 sm:grid-cols-3">
            <Card label="Account balance" value={bal ? money(bal.amount, cur) : '—'} />
            <Card label="Reserved by pending withdrawals" value={money(overview.reserved, cur)} />
            <Card label="Available to withdraw" value={overview.availableToWithdraw === null ? '—' : money(overview.availableToWithdraw, cur)} strong />
          </div>
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Withdrawals</h3><Button disabled={!bal} onClick={() => { setNotice(null); setModal('withdraw'); }}>New withdrawal</Button></div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            {list.length === 0 ? <p className="px-6 py-10 text-center text-sm text-slate-500">No withdrawals yet.</p> : (
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950"><tr><th className="px-3 py-2">Requested</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">To</th><th className="px-3 py-2">By</th><th className="px-3 py-2">Status</th><th /></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.map((w) => (
                  <tr key={w.id}>
                    <td className="whitespace-nowrap px-3 py-2">{dateFmt(w.createdAt)}</td><td className="whitespace-nowrap px-3 py-2 font-medium">{money(w.amount, w.currency)}</td>
                    <td className="px-3 py-2">{PROVIDERS[w.destination.type]?.label}<span className="block text-xs text-slate-500">{w.destination.providerId} · {w.destination.account}</span></td>
                    <td className="px-3 py-2">{w.requestedByName}</td>
                    <td className="px-3 py-2"><Badge tone={TONE[w.status]}>{LABEL[w.status]}</Badge>{w.failureMessage && <span className="block max-w-xs break-words text-xs text-slate-500">{w.failureMessage}</span>}</td>
                    <td className="px-3 py-2 text-right">{['requested', 'processing', 'needs_review'].includes(w.status) && <Button size="sm" variant="secondary" loading={busy === w.id} onClick={() => act(w.id, () => apiClient.post(`/funds/withdrawals/${w.id}/sync`))}>Refresh</Button>}</td>
                  </tr>))}</tbody>
              </table>
            )}
          </div>
        </>
      )}

      <ConnectModal open={modal === 'connect'} existing={conn} onClose={() => setModal(null)} onDone={() => { setModal(null); setNotice('Monime account saved.'); load(); }} />
      <WithdrawModal open={modal === 'withdraw'} overview={overview} cur={cur} onClose={() => setModal(null)} onDone={(w) => { setModal(null); setNotice(w.status === 'failed' ? `Monime refused the withdrawal: ${w.failureMessage ?? ''}` : 'Withdrawal requested. It completes once Monime confirms the payout.'); load(); }} />
    </div>
  );
}

function ConnectModal({ open, existing, onClose, onDone }) {
  const [f, setF] = useState({ spaceId: '', financialAccountId: '', accessToken: '', webhookSecret: '' });
  const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ spaceId: existing?.spaceId ?? '', financialAccountId: existing?.financialAccountId ?? '', accessToken: '', webhookSecret: '' }); setError(null); } }, [open, existing]);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await apiClient.put('/funds/connection', { spaceId: f.spaceId, financialAccountId: f.financialAccountId, ...(f.accessToken ? { accessToken: f.accessToken } : {}), ...(f.webhookSecret ? { webhookSecret: f.webhookSecret } : {}) }); onDone(); }
    catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={existing?.connected ? 'Update Monime account' : 'Connect Monime account'} description="The details are checked with Monime before they are saved.">
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Label label="Space ID"><input className={fieldClass} required placeholder="spc-…" value={f.spaceId} onChange={(e) => setF({ ...f, spaceId: e.target.value })} autoComplete="off" /></Label>
        <Label label="Financial account ID"><input className={fieldClass} required placeholder="fac-…" value={f.financialAccountId} onChange={(e) => setF({ ...f, financialAccountId: e.target.value })} autoComplete="off" /></Label>
        <Label label="Access token" hint={existing?.connected ? 'Leave empty to keep the saved token.' : 'Starts with mon_. Use a mon_test_ token to try it first.'}><input className={fieldClass} type="password" required={!existing?.connected} value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} autoComplete="off" /></Label>
        <Label label="Webhook secret (optional)" hint="Lets Monime tell us when a payout finishes. Point your Monime webhook at this system’s company webhook address."><input className={fieldClass} type="password" value={f.webhookSecret} onChange={(e) => setF({ ...f, webhookSecret: e.target.value })} autoComplete="off" /></Label>
        <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

function WithdrawModal({ open, overview, cur, onClose, onDone }) {
  const blank = { amount: '', type: 'momo', providerId: 'm17', account: '', password: '', confirm: false };
  const [f, setF] = useState(blank); const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF(blank); setError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = PROVIDERS[f.type];
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { const r = await apiClient.post('/funds/withdrawals', { amount: Number(f.amount), currency: cur, destination: { type: f.type, providerId: f.providerId, [p.field]: f.account }, password: f.password, confirm: true }); onDone(r.data); }
    catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="New withdrawal" description={`Available now: ${overview?.availableToWithdraw == null ? '—' : money(overview.availableToWithdraw, cur)}. Monime applies any fees and shows them once processed.`}>
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Label label={`Amount (${cur})`}><input className={fieldClass} type="number" min="0.01" step="0.01" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Send to"><select className={fieldClass} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, providerId: PROVIDERS[e.target.value].options[0][0], account: '' })}>{Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Label>
          <Label label="Provider"><select className={fieldClass} value={f.providerId} onChange={(e) => setF({ ...f, providerId: e.target.value })}>{p.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Label>
        </div>
        <Label label={p.fieldLabel}><input className={fieldClass} required value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })} autoComplete="off" /></Label>
        <Label label="Your password" hint="Confirms it is you moving the company’s money."><input className={fieldClass} type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Label>
        <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300"><input type="checkbox" className="mt-1" checked={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.checked })} /> I confirm I want to send {f.amount ? money(Number(f.amount), cur) : 'this amount'} to this destination. This can’t be undone.</label>
        <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" variant="danger" loading={busy} disabled={!f.confirm || !f.amount || !f.account || !f.password}>Withdraw</Button></div>
      </form>
    </Modal>
  );
}
