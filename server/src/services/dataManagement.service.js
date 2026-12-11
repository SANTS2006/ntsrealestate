import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { AppError } from '../utils/AppError.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import { platformAudit } from './platformAudit.service.js';
import { assertWithinLimit } from './subscription.service.js';

// Platform-wide view of the records inside every company. Each module declares exactly what may be changed:
// which fields can be edited, how it is "deleted" (always reversible: archived or deactivated, never erased)
// and what stops that. Financial records are shown but never edited or removed here, so history stays intact.
const ACTIVE_LEASES = ['active', 'expiring_soon'];
const text = (max = 200, { required = true, email = false } = {}) => ({ max, required, email });

const MODULES = {
  properties: {
    label: 'Properties', model: 'property', search: ['name', 'propertyCode', 'city', 'address'],
    title: (r) => r.name, subtitle: (r) => [r.propertyCode, r.city].filter(Boolean).join(' · '),
    list: ['name', 'propertyCode', 'city', 'status'], detail: ['description', 'address', 'region', 'country', 'propertyType'],
    fields: { name: text(150), description: text(2000, { required: false }), address: text(300), city: text(100, { required: false }), region: text(100, { required: false }), country: text(100, { required: false }), propertyType: text(60) },
    archive: { field: 'status', archived: 'archived', restored: 'active' },
    blockArchive: async (r) => ((await prisma.lease.count({ where: { organizationId: r.organizationId, status: { in: ACTIVE_LEASES }, unit: { building: { propertyId: r.id } } } })) ? 'It has active leases. End or move them first.' : null),
    onRestore: (r) => assertWithinLimit(r.organizationId, 'properties'),
  },
  owners: {
    label: 'Owners', model: 'owner', search: ['name', 'email', 'phone'], title: (r) => r.name, subtitle: (r) => r.email ?? r.phone ?? '',
    list: ['name', 'email', 'phone', 'status'], detail: ['address'],
    fields: { name: text(150), email: text(200, { required: false, email: true }), phone: text(40, { required: false }), address: text(300, { required: false }) },
    archive: { field: 'status', archived: 'inactive', restored: 'active' },
    blockArchive: async (r) => ((await prisma.property.count({ where: { organizationId: r.organizationId, ownerId: r.id, status: 'active' } })) ? 'They still own active properties.' : null),
  },
  tenants: {
    label: 'Tenants', model: 'tenant', search: ['firstName', 'lastName', 'email', 'phone'], title: (r) => `${r.firstName} ${r.lastName}`, subtitle: (r) => r.email ?? r.phone ?? '',
    list: ['firstName', 'lastName', 'email', 'phone', 'status'], detail: [],
    fields: { firstName: text(100), lastName: text(100), email: text(200, { required: false, email: true }), phone: text(40, { required: false }) },
    archive: { field: 'status', archived: 'inactive', restored: 'active' },
    blockArchive: async (r) => ((await prisma.lease.count({ where: { organizationId: r.organizationId, tenantId: r.id, status: { in: ACTIVE_LEASES } } })) ? 'They have an active lease.' : null),
  },
  vendors: {
    label: 'Vendors', model: 'vendor', search: ['name', 'email', 'phone'], title: (r) => r.name, subtitle: (r) => r.email ?? r.phone ?? '',
    list: ['name', 'email', 'phone', 'status'], detail: ['address'],
    fields: { name: text(150), email: text(200, { required: false, email: true }), phone: text(40, { required: false }), address: text(300, { required: false }) },
    archive: { field: 'status', archived: 'inactive', restored: 'active' },
  },
  lands: {
    label: 'Land', model: 'land', search: ['title', 'city', 'address'], title: (r) => r.title, subtitle: (r) => r.city ?? '',
    list: ['title', 'city', 'status'], detail: ['description', 'address'],
    fields: { title: text(200), description: text(2000, { required: false }), address: text(300, { required: false }), city: text(100, { required: false }) },
    archive: { field: 'status', archived: 'unavailable', restored: 'available' },
    blockArchive: async (r) => (r.status === 'sold' ? 'Sold land can’t be withdrawn.' : null),
  },
  users: {
    label: 'Users', model: 'user', search: ['firstName', 'lastName', 'email'], title: (r) => `${r.firstName} ${r.lastName}`, subtitle: (r) => r.email,
    list: ['firstName', 'lastName', 'email', 'status'], detail: [],
    fields: { firstName: text(100), lastName: text(100) },
    archive: { field: 'status', archived: 'inactive', restored: 'active' },
    blockArchive: async (r) => {
      const isAdmin = await prisma.userRole.count({ where: { userId: r.id, role: { name: 'administrator' } } });
      if (!isAdmin) return null;
      const others = await prisma.user.count({ where: { organizationId: r.organizationId, id: { not: r.id }, status: 'active', userRoles: { some: { role: { name: 'administrator' } } } } });
      return others === 0 ? 'They are the company’s only active administrator.' : null;
    },
    onRestore: async (r) => {
      const staff = await prisma.userRole.count({ where: { userId: r.id, role: { name: { not: 'tenant' } } } });
      if (staff) await assertWithinLimit(r.organizationId, 'users');
    },
  },
  // Financial and legal records: visible for support and reconciliation, never edited or removed from here.
  leases: { label: 'Leases', model: 'lease', readOnly: 'Leases are legal records and can only be changed by the company.', search: [], title: (r) => `Lease ${r.id.slice(0, 8)}`, subtitle: (r) => `${r.startDate?.toISOString().slice(0, 10)} → ${r.endDate?.toISOString().slice(0, 10)}`, list: ['status', 'startDate', 'endDate', 'monthlyRent'], detail: [], fields: {} },
  invoices: { label: 'Rent invoices', model: 'invoice', readOnly: 'Financial records are kept intact. Corrections are made by the company with a void or reversal.', search: ['invoiceNumber'], title: (r) => r.invoiceNumber, subtitle: (r) => `Total ${r.total}`, list: ['invoiceNumber', 'total', 'amountPaid', 'dueDate', 'status'], detail: [], fields: {} },
  payments: { label: 'Rent payments', model: 'payment', readOnly: 'Financial records are kept intact. Corrections are made by the company with a reversal.', search: ['reference'], title: (r) => `Payment ${r.id.slice(0, 8)}`, subtitle: (r) => `${r.amount}${r.reference ? ` · ${r.reference}` : ''}`, list: ['amount', 'reference', 'paymentDate', 'status'], detail: [], fields: {} },
  expenses: { label: 'Expenses', model: 'expense', readOnly: 'Financial records are kept intact. Corrections are made by the company.', search: [], title: (r) => `Expense ${r.id.slice(0, 8)}`, subtitle: (r) => `${r.amount}`, list: ['amount', 'expenseDate', 'status'], detail: [], fields: {} },
};

const moduleOf = (key) => {
  const m = MODULES[key];
  if (!m) throw AppError.notFound('Unknown module.');
  return m;
};
// Not every table has every column (an owner has no created-at), so ask the schema instead of assuming.
const hasColumn = (model, name) => Prisma.dmmf.datamodel.models.find((x) => x.name.toLowerCase() === model.toLowerCase())?.fields.some((f) => f.name === name);
const selectOf = (model, fields) => Object.fromEntries(['id', 'organizationId', 'createdAt', ...fields].filter((f) => f !== 'createdAt' || hasColumn(model, 'createdAt')).map((f) => [f, true]));
const orderOf = (model) => (hasColumn(model, 'createdAt') ? { createdAt: 'desc' } : { id: 'desc' });
const isArchived = (m, row) => Boolean(m.archive) && row[m.archive.field] === m.archive.archived;
const label = (m, row) => ({ title: m.title(row), subtitle: m.subtitle(row) });

export function listModules() {
  return Object.entries(MODULES).map(([key, m]) => ({ key, label: m.label, readOnly: m.readOnly ?? null, editable: Object.keys(m.fields), canArchive: Boolean(m.archive) }));
}

export async function listRecords(key, { organizationId, search, archived, page, pageSize, skip, take }) {
  const m = moduleOf(key);
  const where = {
    ...(organizationId ? { organizationId } : {}),
    ...(search && m.search.length ? { OR: m.search.map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) } : {}),
    ...(m.archive && archived === 'true' ? { [m.archive.field]: m.archive.archived } : {}),
    ...(m.archive && archived === 'false' ? { [m.archive.field]: { not: m.archive.archived } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma[m.model].findMany({ where, orderBy: orderOf(m.model), skip, take, select: selectOf(m.model, m.list) }),
    prisma[m.model].count({ where }),
  ]);
  const orgs = await prisma.organization.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.organizationId))] } }, select: { id: true, name: true, slug: true } });
  const byId = Object.fromEntries(orgs.map((o) => [o.id, o]));
  return {
    records: rows.map((r) => ({ id: r.id, ...label(m, r), status: r.status ?? null, archived: isArchived(m, r), createdAt: r.createdAt, organization: byId[r.organizationId] ?? null })),
    meta: buildPaginationMeta({ page, pageSize, total }),
  };
}

export async function getRecord(key, id) {
  const m = moduleOf(key);
  const row = await prisma[m.model].findUnique({ where: { id }, select: selectOf(m.model, [...m.list, ...m.detail]) });
  if (!row) throw AppError.notFound('Record not found.');
  const [org, history] = await Promise.all([
    prisma.organization.findUnique({ where: { id: row.organizationId }, select: { id: true, name: true, slug: true } }),
    prisma.platformAuditLog.findMany({ where: { targetType: `data:${key}`, targetId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, action: true, actorName: true, details: true, createdAt: true } }),
  ]);
  const { id: _id, organizationId, createdAt, ...rest } = row;
  return {
    module: { key, label: m.label, readOnly: m.readOnly ?? null, canArchive: Boolean(m.archive) },
    id, ...label(m, row), organization: org, createdAt, archived: isArchived(m, row),
    values: rest, editable: Object.entries(m.fields).map(([name, spec]) => ({ name, required: spec.required, max: spec.max, email: spec.email })),
    history, _org: organizationId,
  };
}

function cleanChanges(m, changes) {
  const out = {};
  for (const [name, value] of Object.entries(changes)) {
    const spec = m.fields[name];
    if (!spec) throw AppError.badRequest(`“${name}” can’t be changed here.`);
    const v = typeof value === 'string' ? value.trim() : value;
    if (v === '' || v === null || v === undefined) {
      if (spec.required) throw AppError.badRequest(`“${name}” is required.`);
      out[name] = null;
    } else {
      if (typeof v !== 'string' || v.length > spec.max) throw AppError.badRequest(`“${name}” must be text up to ${spec.max} characters.`);
      if (spec.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw AppError.badRequest('Enter a valid email address.');
      out[name] = v;
    }
  }
  return out;
}

const record = (action, key, row, org, m, extra, actor, req) => platformAudit({
  actor, action: `data.${key}.${action}`, targetType: `data:${key}`, targetId: row.id, targetLabel: `${m.title(row)} · ${org?.name ?? ''}`,
  details: { organizationId: row.organizationId, organization: org?.name, ...extra }, req,
});

export async function updateRecord(key, id, { changes, reason }, actor, req) {
  const m = moduleOf(key);
  if (m.readOnly) throw AppError.conflict(m.readOnly);
  const clean = cleanChanges(m, changes);
  const before = await prisma[m.model].findUnique({ where: { id }, select: selectOf(m.model, Object.keys(m.fields)) });
  if (!before) throw AppError.notFound('Record not found.');
  const diff = Object.keys(clean).filter((k) => (before[k] ?? null) !== clean[k]);
  if (diff.length === 0) throw AppError.badRequest('Nothing was changed.');
  try {
    await prisma[m.model].update({ where: { id }, data: Object.fromEntries(diff.map((k) => [k, clean[k]])) });
  } catch (err) {
    if (err.code === 'P2002') throw AppError.conflict('Another record already uses that value.');
    throw err;
  }
  const org = await prisma.organization.findUnique({ where: { id: before.organizationId }, select: { name: true } });
  await record('updated', key, { ...before, ...clean }, org, m, { reason, before: Object.fromEntries(diff.map((k) => [k, before[k] ?? null])), after: Object.fromEntries(diff.map((k) => [k, clean[k]])) }, actor, req);
  return getRecord(key, id);
}

// "Deleting" archives (or deactivates) — the record and everything linked to it stay in the database,
// and Restore reverses it. Anything that would leave live data pointing at a removed record is refused.
export async function setArchived(key, id, archive, reason, actor, req) {
  const m = moduleOf(key);
  if (m.readOnly) throw AppError.conflict(m.readOnly);
  if (!m.archive) throw AppError.conflict('This kind of record can’t be removed.');
  const row = await prisma[m.model].findUnique({ where: { id }, select: selectOf(m.model, [m.archive.field, ...m.list, ...m.detail]) });
  if (!row) throw AppError.notFound('Record not found.');
  if (archive === isArchived(m, row)) throw AppError.conflict(archive ? 'It is already removed.' : 'It isn’t removed.');
  if (archive) {
    const blocked = await m.blockArchive?.(row);
    if (blocked) throw AppError.conflict(blocked);
  } else {
    await m.onRestore?.(row);
  }
  await prisma[m.model].update({ where: { id }, data: { [m.archive.field]: archive ? m.archive.archived : m.archive.restored } });
  const org = await prisma.organization.findUnique({ where: { id: row.organizationId }, select: { name: true } });
  await record(archive ? 'archived' : 'restored', key, row, org, m, { reason, from: row[m.archive.field], to: archive ? m.archive.archived : m.archive.restored }, actor, req);
  return getRecord(key, id);
}

// Everything removed through this module, newest first — what was removed, from which company, by whom and why.
export async function listRemovals({ page, pageSize, skip, take }) {
  const where = { action: { startsWith: 'data.' }, AND: [{ action: { endsWith: '.archived' } }] };
  const [rows, total] = await Promise.all([
    prisma.platformAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
    prisma.platformAuditLog.count({ where }),
  ]);
  return {
    removals: rows.map((r) => ({ id: r.id, module: r.targetType.replace('data:', ''), recordId: r.targetId, label: r.targetLabel, organization: r.details?.organization ?? null, reason: r.details?.reason ?? null, actorName: r.actorName, createdAt: r.createdAt })),
    meta: buildPaginationMeta({ page, pageSize, total }),
  };
}
