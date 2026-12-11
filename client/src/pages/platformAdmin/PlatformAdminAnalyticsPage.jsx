import { useCallback, useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { LoadingState } from '../../components/ui/Spinner.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { platformAdminApi } from '../../api/platformAdmin.js';
import { fieldClass, money, dateFmt, statusLabel, SUB_TONE } from '../../components/platformAdmin/planUi.jsx';

const RANGES = [['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'This year'], ['custom', 'Custom range']];
const COLORS = ['#2563eb', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];
const moneyMap = (m) => Object.entries(m ?? {}).map(([c, v]) => money(v, c)).join(' · ') || '—';

function Kpi({ label, value, hint }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
      <p className="break-words text-xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      {hint && <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

function Panel({ title, children, className = '' }) {
  return (
    <section className={`min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 ${className}`}>
      <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      {children}
    </section>
  );
}

const Empty = ({ children }) => <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">{children}</p>;

// Platform-wide numbers, straight from the database. What companies pay the platform for their subscriptions is
// shown separately from the day-to-day activity inside each company.
export default function PlatformAdminAnalyticsPage() {
  useDocumentTitle('Analytics — Platform Admin');
  const [range, setRange] = useState('30');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    const params = range === 'custom' ? { from: custom.from, to: custom.to && `${custom.to}T23:59:59` } : { days: range };
    if (range === 'custom' && (!custom.from || !custom.to)) return;
    setError(null);
    platformAdminApi.analytics(params).then((r) => setData(r.data)).catch((e) => setError(e.message));
  }, [range, custom]);
  useEffect(() => { load(); }, [load]);

  const currencies = data ? [...new Set(data.revenue.series.flatMap((d) => Object.keys(d).filter((k) => k !== 'day')))] : [];
  const statusData = data ? Object.entries(data.subscriptions.byStatus).map(([name, value]) => ({ name: statusLabel(name), value })) : [];
  const planData = data?.subscriptions.byPlan.filter((p) => p.subscribers > 0).map((p) => ({ name: p.name, subscribers: p.subscribers })) ?? [];
  const c = data?.companies.byStatus ?? {};
  const s = data?.subscriptions.byStatus ?? {};
  const tc = data?.subscriptions.trialConversion;

  return (
    <>
      <PageHeader
        icon={TrendingUp} eyebrow="Platform" title="Analytics" description="Companies, subscriptions and subscription revenue."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Date range" className={`${fieldClass} w-auto`}>{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            {range === 'custom' && (
              <>
                <input type="date" aria-label="From" className={`${fieldClass} w-auto`} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
                <input type="date" aria-label="To" className={`${fieldClass} w-auto`} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
              </>
            )}
          </div>
        }
      />
      {error && <Alert variant="error" className="mt-6">{error}</Alert>}
      {!data && !error && <div className="mt-6"><LoadingState label="Loading analytics…" /></div>}

      {data && (
        <div className="mt-6 flex flex-col gap-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Companies" value={data.companies.total} hint={`${c.active ?? 0} active · ${c.suspended ?? 0} suspended · ${c.deleted ?? 0} deleted`} />
            <Kpi label="On trial" value={s.trialing ?? 0} hint={`${s.active ?? 0} active · ${s.past_due ?? 0} past due · ${s.expired ?? 0} expired`} />
            <Kpi label="Monthly recurring revenue" value={moneyMap(data.subscriptions.mrr)} hint={`Annual run rate ${moneyMap(data.subscriptions.arr)}`} />
            <Kpi label="Subscription revenue (range)" value={moneyMap(data.revenue.totalByCurrency)} hint={`${data.revenue.payments.confirmed} payments${data.revenue.payments.successRate !== null ? ` · ${data.revenue.payments.successRate}% not reversed` : ''}`} />
            <Kpi label="Users (all companies)" value={data.activity.users.toLocaleString()} />
            <Kpi label="Properties" value={data.activity.properties.toLocaleString()} hint={`${data.activity.units} units · ${data.activity.leases} leases`} />
            <Kpi label="Trial conversion" value={tc.rate === null ? '—' : `${tc.rate}%`} hint={`${tc.converted} of ${tc.ended} finished trials paid`} />
            <Kpi label="New companies (range)" value={data.companies.newInRange} hint={`${data.subscriptions.changesInRange.trialsStarted} trials started`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Subscription revenue" className="lg:col-span-2">
              {data.revenue.series.length === 0 ? <Empty>No payments recorded in this range.</Empty> : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.revenue.series} margin={{ left: 0, right: 8, top: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                      <XAxis dataKey="day" tickFormatter={(d) => d.slice(5)} fontSize={12} /><YAxis fontSize={12} width={56} />
                      <Tooltip />
                      {currencies.map((cur, i) => <Area key={cur} type="monotone" dataKey={cur} stroke={COLORS[i % COLORS.length]} fill={COLORS[i % COLORS.length]} fillOpacity={0.2} />)}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>
            <Panel title="Subscriptions by status">
              {statusData.length === 0 ? <Empty>No subscriptions yet.</Empty> : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={statusData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={2}>{statusData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                  <ul className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">{statusData.map((d, i) => <li key={d.name} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{d.name} ({d.value})</li>)}</ul>
                </div>
              )}
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Subscribers by plan">
              {planData.length === 0 ? <Empty>No subscribers yet.</Empty> : (
                <div className="h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={planData}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" fontSize={12} /><YAxis allowDecimals={false} fontSize={12} width={32} /><Tooltip /><Bar dataKey="subscribers" fill="#2563eb" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
              )}
              {data.subscriptions.byPlan.length > 0 && <ul className="mt-3 divide-y divide-slate-100 text-sm dark:divide-slate-800">{data.subscriptions.byPlan.map((p) => <li key={p.planId} className="flex justify-between gap-3 py-1.5"><span>{p.name}</span><span className="text-slate-500">{p.subscribers} · {moneyMap(p.mrr)}/mo</span></li>)}</ul>}
            </Panel>
            <Panel title="Invoices and payments">
              <dl className="grid grid-cols-3 gap-3 text-sm">
                {['open', 'paid', 'void'].map((k) => <div key={k} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60"><dt className="text-xs capitalize text-slate-500">{k}</dt><dd className="font-semibold">{data.revenue.invoices[k].count}</dd><dd className="break-words text-xs text-slate-500">{moneyMap(data.revenue.invoices[k].amount)}</dd></div>)}
              </dl>
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">In this range: {data.subscriptions.changesInRange.planChanges} plan change(s), {data.subscriptions.changesInRange.migrations} migration(s), {data.subscriptions.changesInRange.trialsExpired} trial(s) expired.</p>
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Upcoming renewals and trial ends (14 days)">
              {data.subscriptions.upcomingRenewals.length === 0 ? <Empty>Nothing due soon.</Empty> : <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">{data.subscriptions.upcomingRenewals.map((r) => <li key={r.organization.slug} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-medium">{r.organization.name}</span><span className="text-slate-500">{r.status === 'trialing' ? 'trial ends' : 'renews'} {dateFmt(r.date)} · {money(r.price.amount, r.price.currency)}</span></li>)}</ul>}
            </Panel>
            <Panel title="Needs attention">
              {data.subscriptions.attention.length === 0 && data.subscriptions.nearLimit.length === 0 ? <Empty>All companies are in good standing.</Empty> : (
                <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
                  {data.subscriptions.attention.map((r) => <li key={`a-${r.organization.slug}`} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="font-medium">{r.organization.name}</span><Badge tone={SUB_TONE[r.status]}>{statusLabel(r.status)}</Badge></li>)}
                  {data.subscriptions.nearLimit.map((r) => <li key={`n-${r.organization.slug}`} className="py-2"><span className="font-medium">{r.organization.name}</span><span className="block text-xs text-slate-500">near plan limit ({r.plan}): {r.hits.map((h) => `${h.resource} ${h.used}/${h.limit}`).join(', ')}</span></li>)}
                </ul>
              )}
            </Panel>
          </div>

          <Panel title="Recently registered companies">
            <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">{data.companies.recent.map((o) => <li key={o.id} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-medium">{o.name} <span className="font-normal text-slate-500">/{o.slug}</span></span><span className="text-slate-500">{dateFmt(o.createdAt)} · {o.status}</span></li>)}</ul>
          </Panel>
        </div>
      )}
    </>
  );
}
