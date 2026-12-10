import clsx from 'clsx';

export const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export const money = (amount, currency) => (amount === null || amount === undefined ? '—' : `${currency ?? ''} ${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`.trim());
export const dateFmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—');
export const limitText = (n) => (n === null || n === undefined ? 'Unlimited' : n.toLocaleString());

export const PLAN_TONE = { active: 'success', inactive: 'warning', archived: 'neutral' };
export const SUB_TONE = { trialing: 'brand', active: 'success', past_due: 'warning', suspended: 'danger', expired: 'danger', cancelled: 'neutral' };
export const statusLabel = (s) => (s ?? '').replace('_', ' ');

export function Label({ label, hint, children, className }) {
  return (
    <label className={clsx('flex flex-col gap-1.5', className)}>
      <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

// Usage "3 of 5" with a bar that turns amber near the limit and red at it.
export function UsageBar({ label, used, limit }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const tone = !limit ? 'bg-brand-500' : pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-500';
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-600 dark:text-slate-300">{label}</span>
        <span className="font-medium text-slate-900 dark:text-slate-100">{used.toLocaleString()} / {limitText(limit)}</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-valuemin={0} aria-valuemax={limit ?? undefined} aria-valuenow={used} aria-label={`${label} used`}>
        <div className={clsx('h-full rounded-full transition-all', tone)} style={{ width: limit ? `${Math.max(pct, 2)}%` : '8%' }} />
      </div>
    </div>
  );
}
