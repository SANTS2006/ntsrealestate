import { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { LoadingState } from '../ui/Spinner.jsx';
import { platformAdminApi } from '../../api/platformAdmin.js';
import { fieldClass, Label, money, dateFmt, limitText, SUB_TONE, statusLabel } from './planUi.jsx';

const errorText = (err) => err.details?.map?.((d) => d.message).filter(Boolean).join(' ') || err.message;
const toLimit = (v) => (String(v).trim() === '' ? null : Number(v));

// ───────────────────────── Create / edit a plan ─────────────────────────
export function PlanFormModal({ open, plan, features, onClose, onSaved }) {
  const editing = Boolean(plan);
  const blank = { code: '', name: '', description: '', currency: 'SLE', maxProperties: '', maxUsers: '', trialEnabled: true, trialDays: 14, isPublic: true, features: [], monthly: '', annual: '' };
  const [form, setForm] = useState(blank);
  const [error, setError] = useState(null);
  const [confirmNeeded, setConfirmNeeded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null); setConfirmNeeded(false);
    setForm(plan ? {
      code: plan.code, name: plan.name, description: plan.description ?? '', currency: plan.currency, maxProperties: plan.maxProperties ?? '', maxUsers: plan.maxUsers ?? '',
      trialEnabled: plan.trialEnabled, trialDays: plan.trialDays, isPublic: plan.isPublic, features: plan.features, monthly: '', annual: '',
    } : blank);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plan]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggleFeature = (key) => set('features', form.features.includes(key) ? form.features.filter((x) => x !== key) : [...form.features, key]);

  const submit = async (confirmAffectsSubscribers = false) => {
    setSaving(true); setError(null);
    try {
      const common = {
        code: form.code.trim(), name: form.name.trim(), description: form.description.trim() || null,
        maxProperties: toLimit(form.maxProperties), maxUsers: toLimit(form.maxUsers),
        trialEnabled: form.trialEnabled, trialDays: Number(form.trialDays), isPublic: form.isPublic, features: form.features,
      };
      if (editing) await platformAdminApi.updatePlan(plan.id, { ...common, ...(confirmAffectsSubscribers ? { confirmAffectsSubscribers: true } : {}) });
      else {
        const prices = {};
        if (String(form.monthly).trim() !== '') prices.monthly = Number(form.monthly);
        if (String(form.annual).trim() !== '') prices.annual = Number(form.annual);
        await platformAdminApi.createPlan({ ...common, currency: form.currency.trim().toUpperCase(), prices });
      }
      onSaved();
    } catch (err) {
      if (err.code === 'CONFIRMATION_REQUIRED') setConfirmNeeded(true);
      setError(errorText(err));
    } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit ${plan.name}` : 'Create plan'} description={editing ? 'Prices are changed separately so every change is recorded.' : 'Set the limits, features and starting prices.'} size="lg">
      {error && <Alert variant={confirmNeeded ? 'warning' : 'error'} className="mb-4">{error}</Alert>}
      <form onSubmit={(e) => { e.preventDefault(); submit(false); }} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Plan name"><input className={fieldClass} value={form.name} onChange={(e) => set('name', e.target.value)} required minLength={2} maxLength={80} /></Label>
          <Label label="Plan code" hint="Lowercase, unique. Locked once the plan has subscribers."><input className={fieldClass} value={form.code} onChange={(e) => set('code', e.target.value)} required placeholder="e.g. starter" /></Label>
        </div>
        <Label label="Description"><textarea className={fieldClass} rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={500} /></Label>
        {!editing && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Label label="Currency"><input className={fieldClass} value={form.currency} onChange={(e) => set('currency', e.target.value)} maxLength={3} required /></Label>
            <Label label="Monthly price"><input className={fieldClass} type="number" min="0" step="0.01" value={form.monthly} onChange={(e) => set('monthly', e.target.value)} /></Label>
            <Label label="Annual price"><input className={fieldClass} type="number" min="0" step="0.01" value={form.annual} onChange={(e) => set('annual', e.target.value)} /></Label>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Maximum properties" hint="Leave empty for unlimited."><input className={fieldClass} type="number" min="1" value={form.maxProperties} onChange={(e) => set('maxProperties', e.target.value)} /></Label>
          <Label label="Maximum users" hint="Staff, agents and owners — renters don’t count. Empty = unlimited."><input className={fieldClass} type="number" min="1" value={form.maxUsers} onChange={(e) => set('maxUsers', e.target.value)} /></Label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"><input type="checkbox" checked={form.trialEnabled} onChange={(e) => set('trialEnabled', e.target.checked)} /> Offer a free trial</label>
          <Label label="Trial length (days)"><input className={fieldClass} type="number" min="1" max="90" value={form.trialDays} onChange={(e) => set('trialDays', e.target.value)} disabled={!form.trialEnabled} /></Label>
        </div>
        <fieldset className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <legend className="px-1 text-sm font-medium text-slate-700 dark:text-slate-300">Included features</legend>
          <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">Properties, units, owners, tenants, leases, invoices, payments, documents and chat are on every plan.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {features.map((f) => (
              <label key={f.key} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                <input type="checkbox" className="mt-0.5" checked={form.features.includes(f.key)} onChange={() => toggleFeature(f.key)} />
                <span><span className="font-medium">{f.label}</span><span className="block text-xs text-slate-500 dark:text-slate-400">{f.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"><input type="checkbox" checked={form.isPublic} onChange={(e) => set('isPublic', e.target.checked)} /> Visible to companies choosing a plan</label>
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {confirmNeeded && <Button variant="danger" loading={saving} onClick={() => submit(true)}>Confirm and apply</Button>}
          {!confirmNeeded && <Button type="submit" loading={saving}>{editing ? 'Save changes' : 'Create plan'}</Button>}
        </div>
      </form>
    </Modal>
  );
}

// ───────────────────────── Change a price (and see its history) ─────────────────────────
export function PriceModal({ open, planId, onClose, onSaved }) {
  const [plan, setPlan] = useState(null);
  const [form, setForm] = useState({ interval: 'monthly', amount: '', currency: 'SLE', effectiveFrom: '', reason: '' });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = () => platformAdminApi.getPlan(planId).then((r) => { setPlan(r.data); setForm((f) => ({ ...f, currency: r.data.currency })); }).catch((e) => setError(e.message));
  useEffect(() => { if (open && planId) { setPlan(null); setError(null); setNotice(null); load(); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, planId]);

  const submit = async (e) => {
    e.preventDefault(); setSaving(true); setError(null); setNotice(null);
    try {
      const res = await platformAdminApi.changePlanPrice(planId, {
        interval: form.interval, amount: Number(form.amount), currency: form.currency.trim().toUpperCase(), reason: form.reason.trim(),
        ...(form.effectiveFrom ? { effectiveFrom: new Date(form.effectiveFrom).toISOString() } : {}),
      });
      setNotice(`Price saved. ${res.data.existingSubscribersKeepAgreedPrice} existing subscriber(s) keep the price they agreed to.`);
      setForm((f) => ({ ...f, amount: '', reason: '', effectiveFrom: '' }));
      await load(); onSaved();
    } catch (err) { setError(errorText(err)); } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Plan pricing" description="Every change is kept. Companies already subscribed keep the price they agreed to; the new price applies to new subscribers from its effective date." size="xl">
      {!plan && !error && <LoadingState label="Loading pricing…" />}
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {notice && <Alert variant="success" className="mb-4">{notice}</Alert>}
      {plan && (
        <div className="flex flex-col gap-6">
          <div className="grid gap-3 sm:grid-cols-2">
            {['monthly', 'annual'].map((i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <p className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">{i} price now</p>
                <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100">{plan.prices[i] ? money(plan.prices[i].amount, plan.prices[i].currency) : 'Not set'}</p>
              </div>
            ))}
          </div>
          {plan.status !== 'archived' && (
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
              <Label label="Billing interval"><select className={fieldClass} value={form.interval} onChange={(e) => setForm({ ...form, interval: e.target.value })}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></Label>
              <Label label="New price"><input className={fieldClass} type="number" min="0" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Label>
              <Label label="Currency" hint={plan.subscribers.total ? 'Locked while the plan has subscribers.' : undefined}><input className={fieldClass} value={form.currency} maxLength={3} disabled={plan.subscribers.total > 0} onChange={(e) => setForm({ ...form, currency: e.target.value })} /></Label>
              <Label label="Effective from" hint="Leave empty for immediately."><input className={fieldClass} type="datetime-local" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></Label>
              <Label label="Reason for the change" className="sm:col-span-2"><input className={fieldClass} required minLength={3} maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Annual price review" /></Label>
              <div className="sm:col-span-2"><Button type="submit" loading={saving}>Save new price</Button></div>
            </form>
          )}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">Price history</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900 dark:text-slate-400"><tr><th className="px-3 py-2">Interval</th><th className="px-3 py-2">Price</th><th className="px-3 py-2">Was</th><th className="px-3 py-2">Effective</th><th className="px-3 py-2">Changed by</th><th className="px-3 py-2">Reason</th></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {plan.priceHistory.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2 capitalize">{p.interval}</td><td className="px-3 py-2 font-medium">{money(p.amount, p.currency)}</td>
                      <td className="px-3 py-2 text-slate-500">{p.previousAmount === null ? '—' : money(p.previousAmount, p.previousCurrency)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{dateFmt(p.effectiveFrom)}{new Date(p.effectiveFrom) > new Date() && <Badge tone="warning" className="ml-2">Scheduled</Badge>}</td>
                      <td className="px-3 py-2">{p.changedByName}</td><td className="px-3 py-2 text-slate-500">{p.reason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ───────────────────────── Subscribers ─────────────────────────
export function SubscribersModal({ open, plan, onClose }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open || !plan) return;
    setRows(null); setError(null);
    platformAdminApi.planSubscribers(plan.id).then((r) => setRows(r.data)).catch((e) => setError(e.message));
  }, [open, plan]);
  return (
    <Modal open={open} onClose={onClose} title={`${plan?.name ?? ''} subscribers`} size="xl">
      {error && <Alert variant="error">{error}</Alert>}
      {!rows && !error && <LoadingState label="Loading subscribers…" />}
      {rows && rows.length === 0 && <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">No company is on this plan.</p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900 dark:text-slate-400"><tr><th className="px-3 py-2">Company</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Billing</th><th className="px-3 py-2">Agreed price</th><th className="px-3 py-2">Trial ends / renews</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r) => (
                <tr key={r.organization.id}>
                  <td className="px-3 py-2 font-medium">{r.organization.name}<span className="block text-xs font-normal text-slate-500">/{r.organization.slug}</span></td>
                  <td className="px-3 py-2"><Badge tone={SUB_TONE[r.status]}>{statusLabel(r.status)}</Badge></td>
                  <td className="px-3 py-2 capitalize">{r.interval}</td><td className="px-3 py-2">{money(r.price.amount, r.price.currency)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{dateFmt(r.status === 'trialing' ? r.trialEndsAt : r.currentPeriodEnd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

// ───────────────────────── Migrate subscribers to another plan ─────────────────────────
export function MigrateModal({ open, plan, plans, onClose, onDone }) {
  const [toPlanId, setToPlanId] = useState('');
  const [preview, setPreview] = useState(null);
  const [opts, setOpts] = useState({ reprice: false, allowOverLimit: false, reason: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const targets = plans.filter((p) => p.id !== plan?.id && p.status === 'active');

  useEffect(() => { if (open) { setToPlanId(''); setPreview(null); setResult(null); setError(null); setOpts({ reprice: false, allowOverLimit: false, reason: '' }); } }, [open]);

  const runPreview = async () => {
    setBusy(true); setError(null); setPreview(null);
    try { setPreview((await platformAdminApi.migrationPreview(plan.id, toPlanId)).data); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true); setError(null);
    try { setResult((await platformAdminApi.migratePlan(plan.id, { toPlanId, ...opts })).data); onDone(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Migrate subscribers from ${plan?.name ?? ''}`} description="Nothing is deleted: companies over the new plan’s limits are skipped unless you approve the transition." size="xl">
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {result ? (
        <div className="flex flex-col gap-3">
          <Alert variant="success">{result.migrated.length} compan{result.migrated.length === 1 ? 'y' : 'ies'} migrated{result.skipped.length ? `, ${result.skipped.length} skipped` : ''}.</Alert>
          {result.skipped.map((s) => <p key={s.organization.id} className="text-sm text-slate-600 dark:text-slate-300"><strong>{s.organization.name}</strong> skipped: {s.reason}.</p>)}
          <div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Label label="Replacement plan" className="flex-1"><select className={fieldClass} value={toPlanId} onChange={(e) => { setToPlanId(e.target.value); setPreview(null); }}><option value="">Choose a plan…</option>{targets.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</select></Label>
            <Button variant="secondary" disabled={!toPlanId} loading={busy && !preview} onClick={runPreview}>Preview impact</Button>
          </div>
          {preview && (
            <>
              <div className="grid gap-3 text-sm sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"><p className="text-xs text-slate-500">Property limit</p><p className="font-medium">{limitText(preview.limits.from.maxProperties)} → {limitText(preview.limits.to.maxProperties)}</p></div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"><p className="text-xs text-slate-500">User limit</p><p className="font-medium">{limitText(preview.limits.from.maxUsers)} → {limitText(preview.limits.to.maxUsers)}</p></div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"><p className="text-xs text-slate-500">Features</p><p className="font-medium">{preview.features.added.length} added, {preview.features.removed.length} removed</p></div>
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900 dark:text-slate-400"><tr><th className="px-3 py-2">Company</th><th className="px-3 py-2">Agreed price</th><th className="px-3 py-2">New plan price</th><th className="px-3 py-2">Usage</th><th className="px-3 py-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {preview.affected.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">No companies are on this plan.</td></tr>}
                    {preview.affected.map((r) => (
                      <tr key={r.organization.id}>
                        <td className="px-3 py-2 font-medium">{r.organization.name}</td><td className="px-3 py-2">{money(r.currentPrice.amount, r.currentPrice.currency)}</td>
                        <td className="px-3 py-2">{r.newPrice ? money(r.newPrice.amount, r.newPrice.currency) : <span className="text-amber-600">none set</span>}</td>
                        <td className="px-3 py-2">{r.usage.properties} props · {r.usage.users} users</td>
                        <td className="px-3 py-2">{r.violations.length ? <Badge tone="danger">Over {r.violations.map((v) => `${v.resource} limit (${v.used}/${v.limit})`).join(', ')}</Badge> : <Badge tone="success">Fits</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-col gap-2 text-sm text-slate-700 dark:text-slate-300">
                <label className="flex items-center gap-2"><input type="checkbox" checked={opts.reprice} onChange={(e) => setOpts({ ...opts, reprice: e.target.checked })} /> Move companies to the new plan’s current price (otherwise they keep their agreed price)</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={opts.allowOverLimit} onChange={(e) => setOpts({ ...opts, allowOverLimit: e.target.checked })} /> Also migrate companies over the new limits (they keep their data but can’t add more)</label>
              </div>
              <Label label="Reason"><input className={fieldClass} value={opts.reason} minLength={3} maxLength={300} onChange={(e) => setOpts({ ...opts, reason: e.target.value })} placeholder="e.g. Retiring the legacy plan" /></Label>
              <div className="flex justify-end gap-3"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={preview.affected.length === 0 || opts.reason.trim().length < 3} onClick={run}>Migrate {preview.affected.length} compan{preview.affected.length === 1 ? 'y' : 'ies'}</Button></div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
