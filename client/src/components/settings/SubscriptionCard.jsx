import { useEffect, useState } from 'react';
import { Card, CardHeader, CardBody } from '../ui/Card.jsx';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { LoadingState } from '../ui/Spinner.jsx';
import { apiClient } from '../../api/client.js';
import { BillingInvoices } from './BillingInvoices.jsx';
import { PlanChanger } from './PlanChanger.jsx';
import { hasPermission } from '../../config/capabilities.js';
import { money, dateFmt, SUB_TONE, statusLabel, UsageBar } from '../platformAdmin/planUi.jsx';

// What the company's own administrators can do about their plan (the server checks every call).
const tenantPlanApi = {
  plans: () => apiClient.get('/billing/plans').then((r) => r.data.plans),
  preview: (planId, interval) => apiClient.get('/billing/change-preview', { params: { planId, interval } }).then((r) => r.data),
  request: (planId, interval) => apiClient.post('/billing/change', { planId, interval }).then((r) => r.data),
};

// The company's own view of its plan: what it is on, what it has used and what it can still add.
export function SubscriptionCard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const reload = () => apiClient.get('/organizations/me/subscription').then((r) => setData(r.data)).catch((e) => setError(e.message));
  useEffect(() => { reload(); }, []);

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!data) return <LoadingState label="Loading subscription…" />;
  const sub = data.subscription;

  return (
    <Card>
      <CardHeader>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Subscription</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">Your plan, its limits and how much of them you are using.</p>
      </CardHeader>
      <CardBody className="flex flex-col gap-5">
        {!sub && <p className="text-sm text-slate-600 dark:text-slate-400">Your company isn’t on a plan, so there are no plan limits. Contact the platform administrator for plan options.</p>}
        {sub && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">{sub.plan.name}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">{money(sub.price.amount, sub.price.currency)} / {sub.interval === 'annual' ? 'year' : 'month'}</p>
              </div>
              <Badge tone={SUB_TONE[sub.status]}>{statusLabel(sub.status)}</Badge>
            </div>
            {sub.status === 'trialing' && <Alert variant="info">Your free trial ends on {dateFmt(sub.trialEndsAt)}.</Alert>}
            {sub.status === 'expired' && <Alert variant="warning">Your free trial has ended. Contact the platform administrator to continue.</Alert>}
            <div className="grid gap-4 sm:grid-cols-2">
              <UsageBar label="Properties" used={sub.usage.properties} limit={sub.plan.maxProperties} />
              <UsageBar label="Users" used={sub.usage.users} limit={sub.plan.maxUsers} />
            </div>
            {hasPermission('organizations:update') && <PlanChanger api={tenantPlanApi} onChanged={reload} />}
            <div><h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">Invoices</h3><BillingInvoices /></div>
            {sub.currentPeriodEnd && sub.status !== 'trialing' && <p className="text-sm text-slate-500 dark:text-slate-400">Current period ends {dateFmt(sub.currentPeriodEnd)}.</p>}
          </>
        )}
      </CardBody>
    </Card>
  );
}
