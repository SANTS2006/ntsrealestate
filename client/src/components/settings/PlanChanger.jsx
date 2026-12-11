import { useEffect, useState } from 'react';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { fieldClass, Label, money, limitText } from '../platformAdmin/planUi.jsx';

const errorText = (e) => (e.details?.violations ? `${e.message} ${e.details.violations.map((v) => `${v.resource}: using ${v.used}, plan allows ${v.limit}`).join('; ')}` : e.details?.map?.((d) => d.message).join(' ') || e.message);

// Switching plan. Preview first (what it costs, when it applies, what changes), then confirm.
// `api` supplies the calls, so the company and the platform console share this one screen.
export function PlanChanger({ api, canOverride = false, onChanged }) {
  const [plans, setPlans] = useState([]);
  const [pick, setPick] = useState({ planId: '', interval: 'monthly', allowOverLimit: false });
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.plans().then(setPlans).catch((e) => setError(errorText(e))); }, [api]);

  const doPreview = async () => {
    setBusy(true); setError(null); setNotice(null); setPreview(null);
    try { setPreview(await api.preview(pick.planId, pick.interval)); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const confirm = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.request(pick.planId, pick.interval, pick.allowOverLimit);
      setNotice(r.outcome === 'invoice' ? `Invoice ${r.number} created for ${money(r.amount, r.currency)}. Your plan changes as soon as it is paid.` : r.outcome === 'scheduled' ? 'Scheduled. The change takes effect at your next renewal.' : 'Your plan has been changed.');
      setPreview(null); setPick({ ...pick, planId: '' }); onChanged?.();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">Change plan</h3>
      {error && <Alert variant="error" className="mb-3">{error}</Alert>}
      {notice && <Alert variant="success" className="mb-3">{notice}</Alert>}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <Label label="Plan"><select className={fieldClass} value={pick.planId} onChange={(e) => { setPick({ ...pick, planId: e.target.value }); setPreview(null); }}><option value="">Choose a plan…</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Label>
        <Label label="Billing"><select className={fieldClass} value={pick.interval} onChange={(e) => { setPick({ ...pick, interval: e.target.value }); setPreview(null); }}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></Label>
        <Button variant="secondary" disabled={!pick.planId} loading={busy && !preview} onClick={doPreview}>Preview</Button>
      </div>

      {preview && (
        <div className="mt-4 flex flex-col gap-3 rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-slate-900 dark:text-slate-100">{preview.current.plan} → {preview.next.plan}</p>
            <Badge tone={preview.kind === 'upgrade' ? 'brand' : preview.kind === 'none' ? 'neutral' : 'warning'}>{preview.kind === 'upgrade' ? 'Upgrade' : preview.kind === 'scheduled' ? 'Scheduled change' : preview.kind === 'trial' ? 'During trial' : 'No change'}</Badge>
          </div>
          <p className="text-slate-600 dark:text-slate-400">{money(preview.current.amount, preview.current.currency)} → {money(preview.next.amount, preview.next.currency)} per {preview.next.interval === 'annual' ? 'year' : 'month'}. {preview.effective && `Takes effect ${preview.effective}.`}</p>
          {preview.proration && (
            <dl className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 text-center dark:bg-slate-800/60">
              <div><dt className="text-xs text-slate-500">Credit for unused time</dt><dd className="font-medium">−{money(preview.proration.credit, preview.proration.currency)}</dd></div>
              <div><dt className="text-xs text-slate-500">New plan, rest of period</dt><dd className="font-medium">{money(preview.proration.charge, preview.proration.currency)}</dd></div>
              <div><dt className="text-xs text-slate-500">Due now</dt><dd className="font-semibold">{money(preview.amountDueNow, preview.proration.currency)}</dd></div>
            </dl>
          )}
          {(preview.features.added.length > 0 || preview.features.removed.length > 0) && <p className="text-slate-600 dark:text-slate-400">{preview.features.added.length > 0 && <>Adds: <strong>{preview.features.added.join(', ')}</strong>. </>}{preview.features.removed.length > 0 && <>Removes: <strong>{preview.features.removed.join(', ')}</strong>.</>}</p>}
          {preview.violations.length > 0 && <Alert variant="warning">You are using more than the new plan allows ({preview.violations.map((v) => `${v.resource}: ${v.used} of ${limitText(v.limit)}`).join(', ')}).{canOverride ? ' You can approve the move anyway; nothing is deleted, but nothing more can be added.' : ' Reduce your usage first, or choose a larger plan.'}</Alert>}
          {canOverride && preview.violations.length > 0 && <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400"><input type="checkbox" checked={pick.allowOverLimit} onChange={(e) => setPick({ ...pick, allowOverLimit: e.target.checked })} /> Approve even though the company is over the new limits</label>}
          <div className="flex justify-end"><Button loading={busy} disabled={preview.kind === 'none' || (preview.blocked && !(canOverride && pick.allowOverLimit))} onClick={confirm}>{preview.kind === 'upgrade' ? 'Create upgrade invoice' : preview.kind === 'scheduled' ? 'Schedule change' : 'Confirm change'}</Button></div>
        </div>
      )}
    </section>
  );
}
