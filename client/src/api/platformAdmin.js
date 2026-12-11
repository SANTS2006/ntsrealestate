import { apiClient } from './client.js';

export const platformAdminApi = {
  login: (body) => apiClient.post('/platform-admin/auth/login', body),
  logout: () => apiClient.post('/platform-admin/auth/logout'),
  me: () => apiClient.get('/platform-admin/auth/me'),
  forgotPassword: (email) => apiClient.post('/platform-admin/auth/forgot-password', { email }),
  resetPassword: (body) => apiClient.post('/platform-admin/auth/reset-password', body),
  changePassword: (body) => apiClient.post('/platform-admin/auth/change-password', body),
  authConfig: () => apiClient.get('/platform-admin/auth/config'),
  google: (credential) => apiClient.post('/platform-admin/auth/google', { credential }),
  mfaChallenge: (body) => apiClient.post('/platform-admin/auth/mfa/challenge', body),
  mfaEnroll: () => apiClient.post('/platform-admin/auth/mfa/enroll'),
  mfaConfirm: (code) => apiClient.post('/platform-admin/auth/mfa/confirm', { code }),
  mfaDisable: (body) => apiClient.post('/platform-admin/auth/mfa/disable', body),
  resetAdminMfa: (id) => apiClient.post(`/platform-admin/admins/${id}/mfa/reset`),
  uploadAvatar: (file) => {
    const formData = new FormData();
    formData.append('avatar', file);
    return apiClient.post('/platform-admin/auth/avatar', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  removeAvatar: () => apiClient.delete('/platform-admin/auth/avatar'),
  updateProfile: (body) => apiClient.patch('/platform-admin/auth/profile', body),

  overview: () => apiClient.get('/platform-admin/overview'),
  getMaintenance: () => apiClient.get('/platform-admin/maintenance'),
  setMaintenance: (body) => apiClient.put('/platform-admin/maintenance', body),

  backupStatus: () => apiClient.get('/platform-admin/backups/status'),
  listBackups: (params) => apiClient.get('/platform-admin/backups', { params }),
  createBackup: () => apiClient.post('/platform-admin/backups'),
  verifyBackup: (id) => apiClient.post(`/platform-admin/backups/${id}/verify`),
  deleteBackup: (id) => apiClient.delete(`/platform-admin/backups/${id}`),
  prepareRestore: (backupId) => apiClient.post('/platform-admin/backups/restores/prepare', { backupId }),
  startRestore: (body) => apiClient.post('/platform-admin/backups/restores', body),
  listRestores: (params) => apiClient.get('/platform-admin/backups/restores', { params }),
  getRestore: (id) => apiClient.get(`/platform-admin/backups/restores/${id}`),

  listOrganizations: () => apiClient.get('/platform-admin/organizations'),
  getOrganization: (id) => apiClient.get(`/platform-admin/organizations/${id}`),
  createOrganization: (formData) =>
    apiClient.post('/platform-admin/organizations', formData, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000 }),
  updateOrganization: (id, body) => apiClient.patch(`/platform-admin/organizations/${id}`, body),
  setOrganizationStatus: (id, status, reason) => apiClient.patch(`/platform-admin/organizations/${id}/status`, { status, ...(reason ? { reason } : {}) }),
  sendOrganizationAdminReset: (id, userId) => apiClient.post(`/platform-admin/organizations/${id}/send-admin-reset`, { userId }),

  listAdmins: () => apiClient.get('/platform-admin/admins'),
  setAdminRole: (id, role) => apiClient.patch(`/platform-admin/admins/${id}/role`, { role }),
  createAdmin: (body) => apiClient.post('/platform-admin/admins', body),
  deleteAdmin: (id) => apiClient.delete(`/platform-admin/admins/${id}`),
  planFeatures: () => apiClient.get('/platform-admin/plans/features'),
  listPlans: (params) => apiClient.get('/platform-admin/plans', { params }),
  planAnalytics: () => apiClient.get('/platform-admin/plans/analytics'),
  getPlan: (id) => apiClient.get(`/platform-admin/plans/${id}`),
  createPlan: (body) => apiClient.post('/platform-admin/plans', body),
  updatePlan: (id, body) => apiClient.patch(`/platform-admin/plans/${id}`, body),
  deletePlan: (id) => apiClient.delete(`/platform-admin/plans/${id}`),
  changePlanPrice: (id, body) => apiClient.post(`/platform-admin/plans/${id}/prices`, body),
  setPlanStatus: (id, action) => apiClient.post(`/platform-admin/plans/${id}/status`, { action }),
  planSubscribers: (id) => apiClient.get(`/platform-admin/plans/${id}/subscribers`),
  migrationPreview: (id, toPlanId) => apiClient.get(`/platform-admin/plans/${id}/migration-preview`, { params: { toPlanId } }),
  migratePlan: (id, body) => apiClient.post(`/platform-admin/plans/${id}/migrate`, body),
  getOrganizationSubscription: (orgId) => apiClient.get(`/platform-admin/organizations/${orgId}/subscription`),
  assignPlan: (orgId, body) => apiClient.put(`/platform-admin/organizations/${orgId}/subscription`, body),
  setSubscriptionStatus: (orgId, body) => apiClient.patch(`/platform-admin/organizations/${orgId}/subscription/status`, body),
  analytics: (params) => apiClient.get('/platform-admin/analytics', { params }),
  billingInvoices: (params) => apiClient.get('/platform-admin/billing/invoices', { params }),
  billingPayments: (params) => apiClient.get('/platform-admin/billing/payments', { params }),
  generateInvoice: (organizationId) => apiClient.post('/platform-admin/billing/invoices', { organizationId }),
  recordPayment: (invoiceId, body) => apiClient.post(`/platform-admin/billing/invoices/${invoiceId}/payments`, body),
  voidInvoice: (invoiceId, reason) => apiClient.post(`/platform-admin/billing/invoices/${invoiceId}/void`, { reason }),
  reversePayment: (paymentId, reason) => apiClient.post(`/platform-admin/billing/payments/${paymentId}/reverse`, { reason }),
  inquiries: (params) => apiClient.get('/platform-admin/inquiries', { params }),
  updateInquiry: (id, body) => apiClient.patch(`/platform-admin/inquiries/${id}`, body),
  deleteInquiry: (id) => apiClient.delete(`/platform-admin/inquiries/${id}`),
  auditLogs: (params) => apiClient.get('/platform-admin/audit-logs', { params }),
  replaceOrganizationLogo: (id, file) => {
    const formData = new FormData();
    formData.append('logo', file);
    return apiClient.post(`/platform-admin/organizations/${id}/logo`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  setAdminActive: (id, isActive) => apiClient.patch(`/platform-admin/admins/${id}/status`, { isActive }),
};
