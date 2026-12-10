import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LogOut, ArrowLeft } from 'lucide-react';
import { Logo } from '../components/ui/Logo.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Alert } from '../components/ui/Alert.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { LoadingState } from '../components/ui/Spinner.jsx';
import { ThemeToggle } from '../components/ui/ThemeToggle.jsx';
import { BillingInvoices } from '../components/settings/BillingInvoices.jsx';
import { UsageBar, money, dateFmt, SUB_TONE, statusLabel } from '../components/platformAdmin/planUi.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useBranding } from '../contexts/BrandingContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { apiClient } from '../api/client.js';

const PAUSED = ['expired', 'suspended', 'cancelled', 'past_due'];

// Billing for the signed-in company. When the subscription has lapsed this is the only page that still works,
// so it explains what is wrong and what is owed. Payments are recorded by the platform team once received.
export default function BillingPage() {
  useDocumentTitle('Billing');
  const { logout } = useAuth();
  const { branding } = useBranding();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { apiClient.get('/organizations/me/subscription').then((r) => setData(r.data)).catch((e) => setError(e.message)); }, []);
  const sub = data?.subscription;
  const paused = sub && PAUSED.includes(sub.status);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-brand-50/40 to-accent-50/30 dark:from-slate-950 dark:via-brand-950/40 dark:to-slate-900">
      <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3"><Logo size={40} /><p className="truncate font-semibold text-slate-900 dark:text-slate-100">{branding.name}</p></div>
        <div className="flex items-center gap-2"><ThemeToggle /><Button variant="secondary" size="sm" onClick={logout}><LogOut size={14} aria-hidden="true" /> Sign out</Button></div>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-12 pt-4 sm:px-6">
        {!paused && <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline dark:text-brand-400"><ArrowLeft size={15} aria-hidden="true" /> Back to the dashboard</Link>}
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Billing</h1>
        {error && <Alert variant="error">{error}</Alert>}
        {!data && !error && <LoadingState label="Loading billing…" />}
        {paused && (
          <Alert variant="warning" title="Your system is paused">
            {sub.status === 'suspended'
              ? 'This company’s subscription has been suspended. Please contact the platform administrator.'
              : 'Your subscription is not active, so the system is paused for everyone in your company. Your data is safe. Settle the outstanding invoice below, or contact the platform administrator, and access returns as soon as the payment is recorded.'}
          </Alert>
        )}
        {data && !sub && <p className="text-sm text-slate-600 dark:text-slate-400">Your company isn’t on a plan, so there is nothing to pay.</p>}
        {sub && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="text-lg font-semibold text-slate-900 dark:text-slate-100">{sub.plan.name}</p><p className="text-sm text-slate-500 dark:text-slate-400">{money(sub.price.amount, sub.price.currency)} / {sub.interval === 'annual' ? 'year' : 'month'}</p></div>
              <Badge tone={SUB_TONE[sub.status]}>{statusLabel(sub.status)}</Badge>
            </div>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              {sub.status === 'trialing' ? `Free trial ends ${dateFmt(sub.trialEndsAt)}.` : sub.currentPeriodEnd ? `Paid until ${dateFmt(sub.currentPeriodEnd)}.` : null}
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2"><UsageBar label="Properties" used={sub.usage.properties} limit={sub.plan.maxProperties} /><UsageBar label="Users" used={sub.usage.users} limit={sub.plan.maxUsers} /></div>
          </section>
        )}
        {sub && (
          <section>
            <h2 className="mb-2 text-base font-semibold text-slate-900 dark:text-slate-100">Invoices</h2>
            <BillingInvoices />
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">To pay an invoice, contact the platform administrator with the invoice number. Your payment is confirmed once they record it.</p>
          </section>
        )}
      </main>
    </div>
  );
}
