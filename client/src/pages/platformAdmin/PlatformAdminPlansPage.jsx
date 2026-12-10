import { useCallback, useEffect, useState } from 'react';
import { Layers, Plus, Users, Building2, Pencil, Tag, ArrowRightLeft, Archive, ArchiveRestore, Power, Trash2, Clock } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { LoadingState } from '../../components/ui/Spinner.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { platformAdminApi } from '../../api/platformAdmin.js';
import { PlanFormModal, PriceModal, SubscribersModal, MigrateModal } from '../../components/platformAdmin/PlanModals.jsx';
import { money, limitText, PLAN_TONE } from '../../components/platformAdmin/planUi.jsx';

function PlanCard({ plan, featureLabels, on }) {
  const subs = plan.subscribers.total;
  return (
    <article className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold text-slate-900 dark:text-slate-100">{plan.name}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">{plan.code}{!plan.isPublic && ' · hidden'}</p>
        </div>
        <Badge tone={PLAN_TONE[plan.status]}>{plan.status}</Badge>
      </div>
      {plan.description && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{plan.description}</p>}

      <div className="mt-4 grid grid-cols-2 gap-3">
        {['monthly', 'annual'].map((i) => (
          <div key={i} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <p className="text-xs capitalize text-slate-500 dark:text-slate-400">{i}</p>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{plan.prices[i] ? money(plan.prices[i].amount, plan.prices[i].currency) : 'Not offered'}</p>
          </div>
        ))}
      </div>
      {plan.scheduledPrices.length > 0 && <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400"><Clock size={13} aria-hidden="true" /> {plan.scheduledPrices.length} price change{plan.scheduledPrices.length > 1 ? 's' : ''} scheduled</p>}

      <ul className="mt-4 grid gap-1.5 text-sm text-slate-700 dark:text-slate-300">
        <li className="flex items-center gap-2"><Building2 size={15} className="text-slate-400" aria-hidden="true" /> {limitText(plan.maxProperties)} properties</li>
        <li className="flex items-center gap-2"><Users size={15} className="text-slate-400" aria-hidden="true" /> {limitText(plan.maxUsers)} users</li>
        <li className="flex items-center gap-2"><Clock size={15} className="text-slate-400" aria-hidden="true" /> {plan.trialEnabled ? `${plan.trialDays}-day free trial` : 'No free trial'}</li>
      </ul>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {plan.features.length === 0 && <span className="text-xs text-slate-500">Core features only</span>}
        {plan.features.map((f) => <Badge key={f}>{featureLabels[f] ?? f}</Badge>)}
      </div>

      <button type="button" onClick={() => on.subscribers(plan)} className="mt-4 text-left text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">
        {subs} subscriber{subs === 1 ? '' : 's'}{plan.subscribers.byStatus.trialing ? ` · ${plan.subscribers.byStatus.trialing} on trial` : ''}
      </button>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        {plan.status !== 'archived' && <Button size="sm" variant="secondary" onClick={() => on.edit(plan)}><Pencil size={14} aria-hidden="true" /> Edit</Button>}
        <Button size="sm" variant="secondary" onClick={() => on.price(plan)}><Tag size={14} aria-hidden="true" /> Pricing</Button>
        {plan.status === 'active' && <Button size="sm" variant="secondary" onClick={() => on.status(plan, 'deactivate')}><Power size={14} aria-hidden="true" /> Deactivate</Button>}
        {plan.status === 'inactive' && <Button size="sm" variant="secondary" onClick={() => on.status(plan, 'activate')}><Power size={14} aria-hidden="true" /> Activate</Button>}
        {plan.status === 'archived' && <Button size="sm" variant="secondary" onClick={() => on.status(plan, 'restore')}><ArchiveRestore size={14} aria-hidden="true" /> Restore</Button>}
        {plan.status !== 'archived' && <Button size="sm" variant="secondary" onClick={() => on.archive(plan)}><Archive size={14} aria-hidden="true" /> Archive</Button>}
        {subs > 0 && plan.status !== 'archived' && <Button size="sm" variant="secondary" onClick={() => on.migrate(plan)}><ArrowRightLeft size={14} aria-hidden="true" /> Migrate</Button>}
        <Button size="sm" variant="ghost" onClick={() => on.remove(plan)}><Trash2 size={14} aria-hidden="true" /> Delete</Button>
      </div>
    </article>
  );
}

// Subscription plans: what each costs, what it allows and who is on it. Every action here does what it says;
// anything that could affect a company already subscribed asks first, and nothing a subscriber relies on is deleted.
export default function PlatformAdminPlansPage() {
  useDocumentTitle('Plans — Platform Admin');
  const [plans, setPlans] = useState(null);
  const [features, setFeatures] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [form, setForm] = useState({ open: false, plan: null });
  const [priceFor, setPriceFor] = useState(null);
  const [subsFor, setSubsFor] = useState(null);
  const [migrateFor, setMigrateFor] = useState(null);
  const [confirm, setConfirm] = useState(null); // { title, description, label, variant, run }

  const load = useCallback(() => {
    platformAdminApi.listPlans().then((r) => setPlans(r.data)).catch((e) => setError(e.message));
    platformAdminApi.planAnalytics().then((r) => setAnalytics(r.data)).catch(() => {});
  }, []);
  useEffect(() => { load(); platformAdminApi.planFeatures().then((r) => setFeatures(r.data)).catch(() => {}); }, [load]);

  const featureLabels = Object.fromEntries(features.map((f) => [f.key, f.label]));
  const done = (msg) => { setNotice(msg); setError(null); load(); };

  const changeStatus = (plan, action) => platformAdminApi.setPlanStatus(plan.id, action).then(() => done(`${plan.name} ${action}d.`));
  const askArchive = (plan) => setConfirm({
    title: `Archive ${plan.name}?`, label: 'Archive plan', variant: 'primary',
    description: `Archiving hides ${plan.name} (${plan.code}) and stops new companies choosing it. ${plan.subscribers.total} existing subscriber(s), their invoices and every historical price are kept, and you can restore the plan later.`,
    run: () => changeStatus(plan, 'archive'),
  });
  const askDelete = async (plan) => {
    try {
      const { data } = await platformAdminApi.getPlan(plan.id);
      if (data.subscribers.total > 0 || data.historicalEvents > 0) {
        setConfirm({
          title: `${plan.name} can’t be deleted`, label: plan.status === 'archived' ? 'OK' : 'Archive instead', variant: 'primary',
          description: `${plan.name} (${plan.code}) has ${data.subscribers.total} current subscriber(s), ${data.historicalEvents} subscription event(s) and ${data.priceHistory.length} price version(s). Deleting it would break that history, so it can only be archived. Archiving stops new sign-ups and keeps everything else.`,
          run: async () => { if (plan.status !== 'archived') await changeStatus(plan, 'archive'); },
        });
      } else {
        setConfirm({
          title: `Delete ${plan.name}?`, label: 'Delete permanently', variant: 'danger',
          description: `${plan.name} (${plan.code}) has never been used: no subscribers and no subscription history. It will be permanently deleted along with its ${data.priceHistory.length} price version(s). This can’t be undone.`,
          run: () => platformAdminApi.deletePlan(plan.id).then(() => done(`${plan.name} deleted.`)),
        });
      }
    } catch (e) { setError(e.message); }
  };

  const on = {
    edit: (plan) => setForm({ open: true, plan }), price: (p) => setPriceFor(p.id), subscribers: setSubsFor, migrate: setMigrateFor,
    status: (plan, action) => changeStatus(plan, action).catch((e) => setError(e.message)), archive: askArchive, remove: askDelete,
  };
  const shown = plans?.filter((p) => (filter ? p.status === filter : p.status !== 'archived' || filter === 'archived'));

  return (
    <>
      <PageHeader
        icon={Layers} eyebrow="Platform" title="Plans" description="Subscription plans, pricing and what each one allows."
        action={<Button onClick={() => setForm({ open: true, plan: null })}><Plus size={16} aria-hidden="true" /> New plan</Button>}
      />

      {error && <Alert variant="error" className="mt-6">{error}</Alert>}
      {notice && <Alert variant="success" className="mt-6">{notice}</Alert>}

      {analytics && analytics.plans.length > 0 && (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Plans" value={analytics.plans.length} />
          <Stat label="Subscribed companies" value={analytics.plans.reduce((n, p) => n + p.subscribers, 0)} />
          <Stat label="On trial" value={analytics.plans.reduce((n, p) => n + p.trialing, 0)} />
          <Stat label="Paying" value={analytics.plans.reduce((n, p) => n + p.active, 0)} hint={Object.entries(analytics.plans.reduce((m, p) => { for (const [c, v] of Object.entries(p.mrr)) m[c] = (m[c] ?? 0) + v; return m; }, {})).map(([c, v]) => `${money(v, c)}/mo`).join(' · ') || undefined} />
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {[['', 'Current'], ['active', 'Active'], ['inactive', 'Inactive'], ['archived', 'Archived']].map(([v, l]) => (
          <button key={v} type="button" onClick={() => setFilter(v)} className={`rounded-full border px-3 py-1 text-sm ${filter === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{l}</button>
        ))}
      </div>

      <div className="mt-4">
        {!plans && !error && <LoadingState label="Loading plans…" />}
        {shown && shown.length === 0 && <p className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">No plans here yet. Create one to start offering subscriptions.</p>}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown?.map((p) => <PlanCard key={p.id} plan={p} featureLabels={featureLabels} on={on} />)}
        </div>
      </div>

      <PlanFormModal open={form.open} plan={form.plan} features={features} onClose={() => setForm({ open: false, plan: null })} onSaved={() => { setForm({ open: false, plan: null }); done('Plan saved.'); }} />
      <PriceModal open={Boolean(priceFor)} planId={priceFor} onClose={() => setPriceFor(null)} onSaved={load} />
      <SubscribersModal open={Boolean(subsFor)} plan={subsFor} onClose={() => setSubsFor(null)} />
      <MigrateModal open={Boolean(migrateFor)} plan={migrateFor} plans={plans ?? []} onClose={() => setMigrateFor(null)} onDone={load} />
      <ConfirmDialog
        open={Boolean(confirm)} onClose={() => setConfirm(null)} title={confirm?.title} description={confirm?.description}
        confirmLabel={confirm?.label} variant={confirm?.variant} onConfirm={async () => { await confirm.run(); }}
      />
    </>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      {hint && <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}
