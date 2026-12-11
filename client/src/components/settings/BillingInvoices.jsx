import { useEffect, useState } from 'react';
import { Alert } from '../ui/Alert.jsx';
import { Badge } from '../ui/Badge.jsx';
import { LoadingState } from '../ui/Spinner.jsx';
import { apiClient } from '../../api/client.js';
import { Button } from '../ui/Button.jsx';
import { hasPermission } from '../../config/capabilities.js';
import { money, dateFmt } from '../platformAdmin/planUi.jsx';

const TONE = { open: 'warning', paid: 'success', void: 'neutral' };

// A company's own subscription invoices and what has been paid against them. Read-only: payments are
// recorded by the platform team once they are received.
export function BillingInvoices() {
  const [invoices, setInvoices] = useState(null);
  const [error, setError] = useState(null);
  const [online, setOnline] = useState(false);
  const [paying, setPaying] = useState(null);
  useEffect(() => { apiClient.get('/billing/invoices', { params: { pageSize: 50 } }).then((r) => setInvoices(r.data)).catch((e) => setError(e.message)); }, []);
  useEffect(() => { apiClient.get('/billing/online-payments').then((r) => setOnline(Boolean(r.data.enabled))).catch(() => {}); }, []);

  // Sends the person to Monime's payment page. The invoice only shows as paid once Monime confirms the payment to us.
  const payOnline = async (id) => {
    setPaying(id); setError(null);
    try { const r = await apiClient.post(`/billing/invoices/${id}/pay`); window.location.assign(r.data.redirectUrl); } catch (e) { setError(e.message); setPaying(null); }
  };
  const canPay = online && hasPermission('organizations:update');

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!invoices) return <LoadingState label="Loading invoices…" />;
  if (invoices.length === 0) return <p className="text-sm text-slate-500 dark:text-slate-400">No invoices yet. They are created shortly before each billing period starts.</p>;

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900 dark:text-slate-400">
          <tr><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Period</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Due</th><th className="px-3 py-2">Status</th>{canPay && <th className="px-3 py-2" />}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {invoices.map((i) => (
            <tr key={i.id}>
              <td className="px-3 py-2 font-medium">{i.number}<span className="block text-xs font-normal text-slate-500">{i.planName}</span></td>
              <td className="px-3 py-2 whitespace-nowrap">{dateFmt(i.periodStart)} – {dateFmt(i.periodEnd)}</td>
              <td className="px-3 py-2 whitespace-nowrap">{money(i.amount, i.currency)}</td>
              <td className="px-3 py-2 whitespace-nowrap">{dateFmt(i.dueDate)}</td>
              <td className="px-3 py-2">
                <Badge tone={i.overdue ? 'danger' : TONE[i.status]}>{i.overdue ? 'overdue' : i.status}</Badge>
                {i.status === 'paid' && <span className="block text-xs text-slate-500">paid {dateFmt(i.paidAt)}</span>}
              </td>
              {canPay && <td className="px-3 py-2 text-right">{i.status === 'open' && i.amount > 0 && <Button size="sm" loading={paying === i.id} onClick={() => payOnline(i.id)}>Pay online</Button>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
