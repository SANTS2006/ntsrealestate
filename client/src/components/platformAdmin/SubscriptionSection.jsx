import { useCallback, useEffect, useState } from 'react';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { LoadingState } from '../ui/Spinner.jsx';
import { platformAdminApi } from '../../api/platformAdmin.js';
import { PlanChanger } from '../settings/PlanChanger.jsx';
import { fieldClass, Label, money, dateFmt, SUB_TONE, statusLabel, UsageBar } from './planUi.jsx';

const NEXT_STATUS = {
  trialing: ['active', 'suspended', 'cancelled'], active: ['past_due', 'suspended', 'cancelled'], past_due: ['active', 'suspended', 'cancelled'],
  suspended: ['active', 'cancelled'], expired: ['active', 'cancelled'], cancelled: ['active'],
};
const errorText = (err) => err.details?.over ? `${err.message} ${err.details.over.map((o) => `${o.resource}: ${o.used}/${o.limit}`).join(', ')}` : err.message;

// The platform console's side of the shared plan-change screen, for one company.
const changerApi = (orgId) => ({
  plans: () => platformAdminApi.listPlans({ status: 'active' }).then((r) => r.data),
  preview: (planId, interval) => platformAdminApi.orgChangePreview(orgId, planId, interval).then((r) => r.data),
  request: (planId, interval, allowOverLimit) => platformAdminApi.orgChangePlan(orgId, { planId, interval, allowOverLimit }).then((r) => r.data),
});

// A company's subscription inside its detail dialog: plan, status, usage — and the controls to change them.
export function SubscriptionSection({ orgId }) {
  const [data, setData] = useState(null);
  const [plans, setPlans] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pick, setPick] = useState({ planId: '', interval: 'monthly', allowOverLimit: false });
  const [statusForm, setStatusForm] = useState({ status: '', reason: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => platformAdminApi.getOrganizationSubscription(orgId).then((r) => setData(r.data)).catch((e) => setError(e.message)), [orgId]);
  useEffect(() => { load(); platformAdminApi.listPlans({ status: 'active' }).then((r) => setPlans(r.data)).catch(() => {}); }, [load]);

  const run = async (fn, msg) => {
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); setNotice(msg); setStatusForm({ status: '', reason: '' }); await load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (!data && !error) return <LoadingState label="Loading subscription…" />;
  const sub = data?.subscription;

  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">Subscription</h3>
      {error && <Alert variant="error" className="mb-3">{error}</Alert>}
      {notice && <Alert variant="success" className="mb-3">{notice}</Alert>}

      {data && !sub && <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">No plan assigned. This company is unrestricted. Assigning a plan starts its free trial and applies the plan’s limits.</p>}
      {sub && (
        <div className="mb-4 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-slate-900 dark:text-slate-100">{sub.plan.name}</p>
            <Badge tone={SUB_TONE[sub.status]}>{statusLabel(sub.status)}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {money(sub.price.amount, sub.price.currency)} / {sub.interval === 'annual' ? 'year' : 'month'} (agreed)
            {sub.status === 'trialing' && ` · trial ends ${dateFmt(sub.trialEndsAt)}`}
            {sub.status !== 'trialing' && sub.currentPeriodEnd && ` · period ends ${dateFmt(sub.currentPeriodEnd)}`}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <UsageBar label="Properties" used={sub.usage.properties} limit={sub.plan.maxProperties} />
            <UsageBar label="Users" used={sub.usage.users} limit={sub.plan.maxUsers} />
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <Label label={sub ? 'Change plan' : 'Assign plan'}><select className={fieldClass} value={pick.planId} onChange={(e) => setPick({ ...pick, planId: e.target.value })}><option value="">Choose a plan…</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Label>
        <Label label="Billing"><select className={fieldClass} value={pick.interval} onChange={(e) => setPick({ ...pick, interval: e.target.value })}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></Label>
        <Button disabled={!pick.planId} loading={busy} onClick={() => run(() => platformAdminApi.assignPlan(orgId, { planId: pick.planId, interval: pick.interval, allowOverLimit: pick.allowOverLimit }), 'Subscription updated.')}>{sub ? 'Change' : 'Assign'}</Button>
      </div>
      {sub && <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400"><input type="checkbox" checked={pick.allowOverLimit} onChange={(e) => setPick({ ...pick, allowOverLimit: e.target.checked })} /> Allow even if the company is over the new plan’s limits</label>}

      {sub && ['trialing', 'active', 'past_due'].includes(sub.status) && (
        <div className="mt-5"><PlanChanger canOverride api={changerApi(orgId)} onChanged={load} /></div>
      )}

      {sub && !['cancelled', 'suspended'].includes(sub.status) && (
        <div className="mt-4">
          <Button variant="secondary" loading={busy} onClick={() => run(() => platformAdminApi.generateInvoice(orgId), 'Invoice ready — see the Billing page to record its payment.')}>Create next invoice</Button>
        </div>
      )}

      {sub && NEXT_STATUS[sub.status]?.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
          <Label label="Set status"><select className={fieldClass} value={statusForm.status} onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}><option value="">Choose…</option>{NEXT_STATUS[sub.status].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></Label>
          <Label label="Reason"><input className={fieldClass} value={statusForm.reason} maxLength={300} onChange={(e) => setStatusForm({ ...statusForm, reason: e.target.value })} placeholder="e.g. Payment confirmed offline" /></Label>
          <Button variant="secondary" disabled={!statusForm.status || statusForm.reason.trim().length < 3} loading={busy} onClick={() => run(() => platformAdminApi.setSubscriptionStatus(orgId, statusForm), 'Status updated.')}>Apply</Button>
        </div>
      )}

      {data?.events?.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-300">History ({data.events.length})</summary>
          <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {data.events.map((e) => (
              <li key={e.id} className="px-3 py-2 text-slate-600 dark:text-slate-400">
                <span className="font-medium text-slate-800 dark:text-slate-200">{e.type.replace(/_/g, ' ')}</span>{e.toStatus && ` → ${statusLabel(e.toStatus)}`} · {dateFmt(e.createdAt)} · {e.actorName}{e.reason && ` — ${e.reason}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
