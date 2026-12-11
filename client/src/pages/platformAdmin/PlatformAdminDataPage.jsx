import { useCallback, useEffect, useState } from 'react';
import { Database, Search } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { LoadingState } from '../../components/ui/Spinner.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { usePlatformAdmin } from '../../contexts/PlatformAdminContext.jsx';
import { platformAdminApi } from '../../api/platformAdmin.js';
import { fieldClass, Label, dateFmt } from '../../components/platformAdmin/planUi.jsx';

const errorText = (e) => e.details?.map?.((d) => d.message).filter(Boolean).join(' ') || e.message;
const pretty = (k) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const show = (v) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

// Records inside every company. Editing and removing always ask for a reason and are recorded with before/after values;
// "remove" archives or deactivates (never erases) and can be reversed; financial records are read-only.
export default function PlatformAdminDataPage() {
  useDocumentTitle('Data — Platform Admin');
  const { admin } = usePlatformAdmin();
  const can = (p) => admin?.permissions?.includes(p);
  const [modules, setModules] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [mod, setMod] = useState('properties');
  const [orgId, setOrgId] = useState('');
  const [archived, setArchived] = useState('false');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [open, setOpen] = useState(null); // { module, id }

  useEffect(() => { platformAdminApi.dataModules().then((r) => setModules(r.data)).catch((e) => setError(e.message)); platformAdminApi.listOrganizations().then((r) => setOrgs(r.data)).catch(() => {}); }, []);
  useEffect(() => { const t = setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const removalsTab = mod === '_removals';
  const current = modules.find((m) => m.key === mod);
  const load = useCallback(() => {
    setError(null);
    const req = removalsTab
      ? platformAdminApi.dataRemovals({ page, pageSize: 15 })
      : platformAdminApi.dataList(mod, { page, pageSize: 15, organizationId: orgId || undefined, search: debounced || undefined, archived: archived || undefined });
    req.then((r) => setData({ rows: r.data, meta: r.meta })).catch((e) => setError(e.message));
  }, [mod, removalsTab, orgId, archived, debounced, page]);
  useEffect(() => { setData(null); load(); }, [load]);

  return (
    <>
      <PageHeader icon={Database} eyebrow="Platform" title="Data" description="View, correct and remove records inside any company. Every change is recorded." />
      {error && <Alert variant="error" className="mt-6">{error}</Alert>}
      {notice && <Alert variant="success" className="mt-6">{notice}</Alert>}

      <div className="mt-6 flex flex-wrap gap-2">
        {modules.map((m) => <Chip key={m.key} on={mod === m.key} onClick={() => { setMod(m.key); setPage(1); setNotice(null); }}>{m.label}</Chip>)}
        <Chip on={removalsTab} onClick={() => { setMod('_removals'); setPage(1); }}>Removed records</Chip>
      </div>

      {!removalsTab && (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${current?.label?.toLowerCase() ?? 'records'}`} aria-label="Search" className={`${fieldClass} pl-9`} />
          </div>
          <select value={orgId} onChange={(e) => { setOrgId(e.target.value); setPage(1); }} aria-label="Company" className={`${fieldClass} sm:w-56`}><option value="">All companies</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
          {current?.canArchive && <select value={archived} onChange={(e) => { setArchived(e.target.value); setPage(1); }} aria-label="Removed records" className={`${fieldClass} sm:w-44`}><option value="false">Current</option><option value="true">Removed</option><option value="">All</option></select>}
        </div>
      )}
      {current?.readOnly && <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">{current.readOnly}</p>}

      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {!data && !error && <div className="p-8"><LoadingState label="Loading…" /></div>}
        {data && data.rows.length === 0 && <p className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">{removalsTab ? 'Nothing has been removed.' : 'No records found.'}</p>}
        {data && data.rows.length > 0 && !removalsTab && (
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400"><tr><th className="px-3 py-2">Record</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Created</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-medium">{r.title}<span className="block text-xs font-normal text-slate-500">{r.subtitle}</span></td>
                  <td className="px-3 py-2">{r.organization?.name ?? '—'}</td>
                  <td className="px-3 py-2">{r.archived ? <Badge tone="danger">Removed</Badge> : <Badge tone="neutral">{(r.status ?? '—').replace('_', ' ')}</Badge>}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{dateFmt(r.createdAt)}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" onClick={() => setOpen({ module: mod, id: r.id })}>Open</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.rows.length > 0 && removalsTab && (
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950 dark:text-slate-400"><tr><th className="px-3 py-2">Record</th><th className="px-3 py-2">Module</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Removed by</th><th className="px-3 py-2">Reason</th><th className="px-3 py-2">When</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.rows.map((r) => (
                <tr key={r.id}><td className="px-3 py-2 font-medium">{r.label}</td><td className="px-3 py-2 capitalize">{r.module}</td><td className="px-3 py-2">{r.organization ?? '—'}</td><td className="px-3 py-2">{r.actorName}</td><td className="px-3 py-2 text-slate-500">{r.reason ?? '—'}</td><td className="px-3 py-2 whitespace-nowrap">{dateFmt(r.createdAt)}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" onClick={() => setOpen({ module: r.module, id: r.recordId })}>Open</Button></td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.meta.totalPages > 1 && <div className="mt-4"><Pagination page={data.meta.page} totalPages={data.meta.totalPages} total={data.meta.total} pageSize={data.meta.pageSize} onPageChange={setPage} /></div>}

      <RecordModal target={open} can={can} onClose={() => setOpen(null)} onChanged={(msg) => { setNotice(msg); load(); }} />
    </>
  );
}

const Chip = ({ on, onClick, children }) => (
  <button type="button" onClick={onClick} className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{children}</button>
);

function RecordModal({ target, can, onClose, onChanged }) {
  const [rec, setRec] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => platformAdminApi.dataGet(target.module, target.id).then((r) => { setRec(r.data); setForm(Object.fromEntries(r.data.editable.map((f) => [f.name, r.data.values[f.name] ?? '']))); }).catch((e) => setError(e.message)), [target]);
  useEffect(() => { if (target) { setRec(null); setError(null); setReason(''); load(); } }, [target, load]);

  const run = async (fn, msg) => {
    setBusy(true); setError(null);
    try { await fn(); setReason(''); await load(); onChanged(msg); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const changed = rec ? Object.fromEntries(rec.editable.filter((f) => (form[f.name] ?? '') !== (rec.values[f.name] ?? '')).map((f) => [f.name, form[f.name]])) : {};
  const hasReason = reason.trim().length >= 3;

  return (
    <Modal open={Boolean(target)} onClose={onClose} title={rec ? rec.title : 'Record'} description={rec ? `${rec.module.label} · ${rec.organization?.name ?? ''}` : ''} size="xl">
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {!rec && !error && <LoadingState label="Loading…" />}
      {rec && (
        <div className="flex flex-col gap-5">
          {rec.module.readOnly && <Alert variant="info">{rec.module.readOnly}</Alert>}
          <dl className="grid gap-3 sm:grid-cols-2">
            {Object.entries(rec.values).filter(([k]) => !rec.editable.some((f) => f.name === k)).map(([k, v]) => <div key={k}><dt className="text-xs uppercase text-slate-500">{pretty(k)}</dt><dd className="break-words text-sm">{show(v)}</dd></div>)}
          </dl>
          {rec.editable.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {rec.editable.map((f) => (
                <Label key={f.name} label={`${pretty(f.name)}${f.required ? ' *' : ''}`}><input className={fieldClass} value={form[f.name] ?? ''} maxLength={f.max} disabled={!can('data:write')} onChange={(e) => setForm({ ...form, [f.name]: e.target.value })} /></Label>
              ))}
            </div>
          )}
          {(rec.editable.length > 0 || rec.module.canArchive) && !rec.module.readOnly && (
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <Label label="Reason (kept in the record’s history)"><input className={fieldClass} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Corrected a typo reported by the company" /></Label>
              <div className="flex flex-wrap gap-2">
                {can('data:write') && rec.editable.length > 0 && <Button disabled={!hasReason || Object.keys(changed).length === 0} loading={busy} onClick={() => run(() => platformAdminApi.dataUpdate(target.module, target.id, { changes: changed, reason: reason.trim() }), 'Record updated.')}>Save changes</Button>}
                {can('data:delete') && rec.module.canArchive && !rec.archived && <Button variant="danger" disabled={!hasReason} loading={busy} onClick={() => run(() => platformAdminApi.dataArchive(target.module, target.id, reason.trim()), 'Record removed. It can be restored.')}>Remove</Button>}
                {can('data:delete') && rec.module.canArchive && rec.archived && <Button variant="secondary" disabled={!hasReason} loading={busy} onClick={() => run(() => platformAdminApi.dataRestore(target.module, target.id, reason.trim()), 'Record restored.')}>Restore</Button>}
              </div>
              {rec.archived && <p className="text-xs text-slate-500">This record is removed: its data is kept and nothing linked to it was erased.</p>}
            </div>
          )}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">History</h3>
            {rec.history.length === 0 ? <p className="text-sm text-slate-500">No platform changes yet.</p> : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-800">
                {rec.history.map((h) => (
                  <li key={h.id} className="px-3 py-2">
                    <span className="font-medium">{h.action.split('.').pop()}</span> · {h.actorName} · {dateFmt(h.createdAt)}{h.details?.reason && <span className="text-slate-500"> — {h.details.reason}</span>}
                    {h.details?.before && <span className="block break-words text-xs text-slate-500">{Object.keys(h.details.before).map((k) => `${pretty(k)}: ${show(h.details.before[k])} → ${show(h.details.after?.[k])}`).join(' · ')}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
