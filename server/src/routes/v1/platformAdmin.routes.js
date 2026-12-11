import { Router } from 'express';
import { authRateLimiter } from '../../middleware/security.js';
import { csrfProtection } from '../../middleware/csrf.js';
import { authenticatePlatformAdmin, requirePlatformPermission } from '../../middleware/platformAdminAuth.js';
import { singleFileUpload, limitedFileUpload } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import * as platformAdminController from '../../controllers/platformAdmin.controller.js';
import { mfaChallengeSchema, mfaConfirmSchema, mfaDisableSchema } from '../../validators/auth.validators.js';
import * as backupController from '../../controllers/backup.controller.js';
import * as platformInquiryController from '../../controllers/platformInquiry.controller.js';
import * as planController from '../../controllers/plan.controller.js';
import * as billingController from '../../controllers/billing.controller.js';
import * as dataController from '../../controllers/dataManagement.controller.js';
import * as withdrawalController from '../../controllers/withdrawal.controller.js';
import { requestWithdrawalSchema, listWithdrawalsSchema, withdrawalIdSchema } from '../../validators/withdrawal.validators.js';
import { listRecordsSchema, recordIdSchema, updateRecordSchema, archiveRecordSchema, listRemovalsSchema } from '../../validators/dataManagement.validators.js';
import { orgChangePreviewSchema, orgChangePlanSchema, orgIdSchema, analyticsSchema, listInvoicesSchema, listPaymentsSchema, generateInvoiceSchema, recordPaymentSchema, voidInvoiceSchema, reversePaymentSchema } from '../../validators/billing.validators.js';
import {
  listPlansSchema, createPlanSchema, planIdSchema, updatePlanSchema, changePriceSchema, planStatusSchema,
  migrationPreviewSchema, migrateSchema, assignPlanSchema, subscriptionStatusSchema,
} from '../../validators/plan.validators.js';
import { listPlatformInquiriesSchema, updatePlatformInquirySchema, inquiryIdParamSchema } from '../../validators/platformInquiry.validators.js';
import { listBackupsSchema, listRestoresSchema, backupIdSchema, policySchema, prepareRestoreSchema, startRestoreSchema } from '../../validators/backup.validators.js';
import {
  platformAdminLoginSchema, platformGoogleLoginSchema, createOrganizationSchema, organizationStatusSchema, platformForgotPasswordSchema,
  platformResetPasswordSchema, platformChangePasswordSchema, platformProfileSchema, createPlatformAdminSchema,
  platformAdminStatusSchema, platformAdminRoleSchema, organizationIdParamSchema, updateOrganizationSchema, sendAdminResetSchema, maintenanceSchema,
} from '../../validators/platformAdmin.validators.js';

export const platformAdminRouter = Router();

// Subscription plans, pricing and company subscriptions. Static paths first so ":id" never swallows them.
const admin = authenticatePlatformAdmin;
// authenticate, then require the permission (the role check is the real boundary — see constants/platformPermissions.js).
const can = (permission) => [authenticatePlatformAdmin, requirePlatformPermission(permission)];
platformAdminRouter.get('/plans/features', can('plans:read'), planController.features);
platformAdminRouter.get('/plans/analytics', can('plans:read'), planController.analytics);
platformAdminRouter.get('/plans', can('plans:read'), validate(listPlansSchema), planController.list);
platformAdminRouter.post('/plans', can('plans:write'), csrfProtection, validate(createPlanSchema), planController.create);
platformAdminRouter.get('/plans/:id', can('plans:read'), validate(planIdSchema), planController.get);
platformAdminRouter.patch('/plans/:id', can('plans:write'), csrfProtection, validate(updatePlanSchema), planController.update);
platformAdminRouter.delete('/plans/:id', can('plans:write'), csrfProtection, validate(planIdSchema), planController.remove);
platformAdminRouter.post('/plans/:id/prices', can('plans:write'), csrfProtection, validate(changePriceSchema), planController.changePrice);
platformAdminRouter.post('/plans/:id/status', can('plans:write'), csrfProtection, validate(planStatusSchema), planController.setStatus);
platformAdminRouter.get('/plans/:id/subscribers', can('plans:read'), validate(planIdSchema), planController.subscribers);
platformAdminRouter.get('/plans/:id/migration-preview', can('plans:read'), validate(migrationPreviewSchema), planController.migrationPreview);
platformAdminRouter.post('/plans/:id/migrate', can('plans:write'), csrfProtection, validate(migrateSchema), planController.migrate);
// Records inside the companies. Reading, editing and removing are separate permissions.
platformAdminRouter.get('/data/modules', can('data:read'), dataController.modules);
platformAdminRouter.get('/data/removals', can('data:read'), validate(listRemovalsSchema), dataController.removals);
platformAdminRouter.get('/data/:module', can('data:read'), validate(listRecordsSchema), dataController.list);
platformAdminRouter.get('/data/:module/:id', can('data:read'), validate(recordIdSchema), dataController.get);
platformAdminRouter.patch('/data/:module/:id', can('data:write'), csrfProtection, validate(updateRecordSchema), dataController.update);
platformAdminRouter.post('/data/:module/:id/archive', can('data:delete'), csrfProtection, validate(archiveRecordSchema), dataController.archive);
platformAdminRouter.post('/data/:module/:id/restore', can('data:delete'), csrfProtection, validate(archiveRecordSchema), dataController.restore);
// Paying out the platform's own revenue. Needs the withdrawals permission (super administrator and finance only).
platformAdminRouter.get('/withdrawals/overview', can('withdrawals:manage'), withdrawalController.overview);
platformAdminRouter.get('/withdrawals/export', can('withdrawals:manage'), withdrawalController.exportCsv);
platformAdminRouter.get('/withdrawals', can('withdrawals:manage'), validate(listWithdrawalsSchema), withdrawalController.list);
platformAdminRouter.post('/withdrawals', can('withdrawals:manage'), csrfProtection, authRateLimiter(10), validate(requestWithdrawalSchema), withdrawalController.create);
platformAdminRouter.post('/withdrawals/:id/sync', can('withdrawals:manage'), csrfProtection, validate(withdrawalIdSchema), withdrawalController.sync);
platformAdminRouter.get('/analytics', can('analytics:read'), validate(analyticsSchema), billingController.analytics);
platformAdminRouter.get('/billing/invoices', can('billing:read'), validate(listInvoicesSchema), billingController.listInvoices);
platformAdminRouter.post('/billing/invoices', can('billing:write'), csrfProtection, validate(generateInvoiceSchema), billingController.generateInvoice);
platformAdminRouter.post('/billing/invoices/:id/payments', can('billing:write'), csrfProtection, validate(recordPaymentSchema), billingController.recordPayment);
platformAdminRouter.post('/billing/invoices/:id/void', can('billing:write'), csrfProtection, validate(voidInvoiceSchema), billingController.voidInvoice);
platformAdminRouter.get('/billing/payments', can('billing:read'), validate(listPaymentsSchema), billingController.listPayments);
platformAdminRouter.post('/billing/payments/:id/reverse', can('billing:write'), csrfProtection, validate(reversePaymentSchema), billingController.reversePayment);
platformAdminRouter.get('/organizations/:id/subscription/change-preview', can('companies:read'), validate(orgChangePreviewSchema), billingController.orgChangePreview);
platformAdminRouter.post('/organizations/:id/subscription/change', can('companies:write'), csrfProtection, validate(orgChangePlanSchema), billingController.orgChangePlan);
platformAdminRouter.delete('/organizations/:id/subscription/pending', can('companies:write'), csrfProtection, validate(orgIdSchema), billingController.orgCancelPending);
platformAdminRouter.get('/organizations/:id/subscription', can('companies:read'), validate(planIdSchema), planController.getSubscription);
platformAdminRouter.put('/organizations/:id/subscription', can('companies:write'), csrfProtection, validate(assignPlanSchema), planController.assignPlan);
platformAdminRouter.patch('/organizations/:id/subscription/status', can('companies:write'), csrfProtection, validate(subscriptionStatusSchema), planController.setSubscriptionStatus);

platformAdminRouter.post('/auth/login', authRateLimiter(), csrfProtection, validate(platformAdminLoginSchema), platformAdminController.login);
platformAdminRouter.get('/auth/config', platformAdminController.authConfig);
platformAdminRouter.post('/auth/google', authRateLimiter(), csrfProtection, validate(platformGoogleLoginSchema), platformAdminController.googleLogin);
platformAdminRouter.post('/auth/logout', csrfProtection, authenticatePlatformAdmin, platformAdminController.logout);
platformAdminRouter.get('/auth/me', authenticatePlatformAdmin, platformAdminController.me);
platformAdminRouter.post('/auth/forgot-password', authRateLimiter(), csrfProtection, validate(platformForgotPasswordSchema), platformAdminController.forgotPassword);
platformAdminRouter.post('/auth/reset-password', authRateLimiter(), csrfProtection, validate(platformResetPasswordSchema), platformAdminController.resetPassword);
platformAdminRouter.post('/auth/change-password', authRateLimiter(), authenticatePlatformAdmin, csrfProtection, validate(platformChangePasswordSchema), platformAdminController.changePassword);
platformAdminRouter.patch('/auth/profile', authenticatePlatformAdmin, csrfProtection, validate(platformProfileSchema), platformAdminController.updateProfile);

platformAdminRouter.post('/auth/mfa/challenge', authRateLimiter(), csrfProtection, validate(mfaChallengeSchema), platformAdminController.mfaChallenge);
platformAdminRouter.post('/auth/mfa/enroll', authenticatePlatformAdmin, csrfProtection, platformAdminController.mfaEnroll);
platformAdminRouter.post('/auth/mfa/confirm', authRateLimiter(), authenticatePlatformAdmin, csrfProtection, validate(mfaConfirmSchema), platformAdminController.mfaConfirm);
platformAdminRouter.post('/auth/mfa/disable', authRateLimiter(), authenticatePlatformAdmin, csrfProtection, validate(mfaDisableSchema), platformAdminController.mfaDisable);
platformAdminRouter.post('/admins/:id/mfa/reset', can('admins:manage'), csrfProtection, validate(organizationIdParamSchema), platformAdminController.mfaReset);
platformAdminRouter.post('/auth/avatar', authenticatePlatformAdmin, csrfProtection, limitedFileUpload('avatar', 2 * 1024 * 1024), platformAdminController.uploadAvatar);
platformAdminRouter.delete('/auth/avatar', authenticatePlatformAdmin, csrfProtection, platformAdminController.removeAvatar);
platformAdminRouter.get('/admins/:id/avatar', authenticatePlatformAdmin, validate(organizationIdParamSchema), platformAdminController.getAvatar);

platformAdminRouter.get('/maintenance', can('system:manage'), platformAdminController.getMaintenance);
platformAdminRouter.put('/maintenance', can('system:manage'), csrfProtection, validate(maintenanceSchema), platformAdminController.setMaintenance);

platformAdminRouter.get('/overview', authenticatePlatformAdmin, platformAdminController.overview);

// Contact messages and demo requests from the public website.
platformAdminRouter.get('/inquiries', can('inquiries:manage'), validate(listPlatformInquiriesSchema), platformInquiryController.list);
platformAdminRouter.patch('/inquiries/:id', can('inquiries:manage'), csrfProtection, validate(updatePlatformInquirySchema), platformInquiryController.setStatus);
platformAdminRouter.delete('/inquiries/:id', can('inquiries:manage'), csrfProtection, validate(inquiryIdParamSchema), platformInquiryController.remove);

platformAdminRouter.get('/admins', can('admins:manage'), platformAdminController.listAdmins);
platformAdminRouter.post('/admins', can('admins:manage'), csrfProtection, validate(createPlatformAdminSchema), platformAdminController.createAdmin);
platformAdminRouter.delete('/admins/:id', can('admins:manage'), csrfProtection, validate(organizationIdParamSchema), platformAdminController.deleteAdmin);
platformAdminRouter.get('/audit-logs', can('audit:read'), platformAdminController.listAuditLogs);
platformAdminRouter.patch('/admins/:id/role', can('admins:manage'), csrfProtection, validate(platformAdminRoleSchema), platformAdminController.setAdminRole);
platformAdminRouter.patch('/admins/:id/status', can('admins:manage'), csrfProtection, validate(platformAdminStatusSchema), platformAdminController.setAdminStatus);

platformAdminRouter.get('/organizations', can('companies:read'), platformAdminController.listOrganizations);
platformAdminRouter.post(
  '/organizations',
  can('companies:write'),
  csrfProtection,
  singleFileUpload('logo'),
  validate(createOrganizationSchema),
  platformAdminController.createOrganization
);
platformAdminRouter.get('/organizations/:id', can('companies:read'), validate(organizationIdParamSchema), platformAdminController.getOrganization);
platformAdminRouter.patch('/organizations/:id', can('companies:write'), csrfProtection, validate(updateOrganizationSchema), platformAdminController.updateOrganization);
platformAdminRouter.post('/organizations/:id/logo', can('companies:write'), csrfProtection, singleFileUpload('logo'), validate(organizationIdParamSchema), platformAdminController.replaceOrganizationLogo);
platformAdminRouter.post('/organizations/:id/send-admin-reset', can('companies:write'), csrfProtection, validate(sendAdminResetSchema), platformAdminController.sendOrganizationAdminReset);
platformAdminRouter.patch(
  '/organizations/:id/status',
  can('companies:write'),
  csrfProtection,
  validate(organizationStatusSchema),
  platformAdminController.setOrganizationStatus
);

// ── Backup & Recovery ────────────────────────────────────────────────────
// Static paths first so ":id" never swallows them. Every route needs a
// signed-in platform admin; a restore additionally needs the password again.
const backupLimiter = authRateLimiter(30);
platformAdminRouter.get('/backups/status', can('system:manage'), backupController.status);
platformAdminRouter.get('/backups/policy', can('system:manage'), backupController.getPolicy);
platformAdminRouter.put('/backups/policy', can('system:manage'), csrfProtection, validate(policySchema), backupController.setPolicy);
platformAdminRouter.get('/backups/restores', can('system:manage'), validate(listRestoresSchema), backupController.listRestores);
platformAdminRouter.post('/backups/restores/prepare', can('system:manage'), csrfProtection, backupLimiter, validate(prepareRestoreSchema), backupController.prepareRestore);
platformAdminRouter.post('/backups/restores', can('system:manage'), csrfProtection, backupLimiter, validate(startRestoreSchema), backupController.startRestore);
platformAdminRouter.get('/backups/restores/:id', can('system:manage'), validate(backupIdSchema), backupController.getRestore);
platformAdminRouter.get('/backups', can('system:manage'), validate(listBackupsSchema), backupController.list);
platformAdminRouter.post('/backups', can('system:manage'), csrfProtection, backupLimiter, backupController.create);
platformAdminRouter.get('/backups/:id', can('system:manage'), validate(backupIdSchema), backupController.get);
platformAdminRouter.post('/backups/:id/verify', can('system:manage'), csrfProtection, backupLimiter, validate(backupIdSchema), backupController.verify);
platformAdminRouter.get('/backups/:id/download', can('system:manage'), backupLimiter, validate(backupIdSchema), backupController.download);
platformAdminRouter.delete('/backups/:id', can('system:manage'), csrfProtection, validate(backupIdSchema), backupController.remove);
