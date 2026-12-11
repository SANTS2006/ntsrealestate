import { Router } from 'express';
import { authRateLimiter } from '../../middleware/security.js';
import { csrfProtection } from '../../middleware/csrf.js';
import { authenticatePlatformAdmin } from '../../middleware/platformAdminAuth.js';
import { singleFileUpload, limitedFileUpload } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import * as platformAdminController from '../../controllers/platformAdmin.controller.js';
import { mfaChallengeSchema, mfaConfirmSchema, mfaDisableSchema } from '../../validators/auth.validators.js';
import * as backupController from '../../controllers/backup.controller.js';
import * as platformInquiryController from '../../controllers/platformInquiry.controller.js';
import * as planController from '../../controllers/plan.controller.js';
import * as billingController from '../../controllers/billing.controller.js';
import { analyticsSchema, listInvoicesSchema, listPaymentsSchema, generateInvoiceSchema, recordPaymentSchema, voidInvoiceSchema, reversePaymentSchema } from '../../validators/billing.validators.js';
import {
  listPlansSchema, createPlanSchema, planIdSchema, updatePlanSchema, changePriceSchema, planStatusSchema,
  migrationPreviewSchema, migrateSchema, assignPlanSchema, subscriptionStatusSchema,
} from '../../validators/plan.validators.js';
import { listPlatformInquiriesSchema, updatePlatformInquirySchema, inquiryIdParamSchema } from '../../validators/platformInquiry.validators.js';
import { listBackupsSchema, listRestoresSchema, backupIdSchema, policySchema, prepareRestoreSchema, startRestoreSchema } from '../../validators/backup.validators.js';
import {
  platformAdminLoginSchema, platformGoogleLoginSchema, createOrganizationSchema, organizationStatusSchema, platformForgotPasswordSchema,
  platformResetPasswordSchema, platformChangePasswordSchema, platformProfileSchema, createPlatformAdminSchema,
  platformAdminStatusSchema, organizationIdParamSchema, updateOrganizationSchema, sendAdminResetSchema, maintenanceSchema,
} from '../../validators/platformAdmin.validators.js';

export const platformAdminRouter = Router();

// Subscription plans, pricing and company subscriptions. Static paths first so ":id" never swallows them.
const admin = authenticatePlatformAdmin;
platformAdminRouter.get('/plans/features', admin, planController.features);
platformAdminRouter.get('/plans/analytics', admin, planController.analytics);
platformAdminRouter.get('/plans', admin, validate(listPlansSchema), planController.list);
platformAdminRouter.post('/plans', admin, csrfProtection, validate(createPlanSchema), planController.create);
platformAdminRouter.get('/plans/:id', admin, validate(planIdSchema), planController.get);
platformAdminRouter.patch('/plans/:id', admin, csrfProtection, validate(updatePlanSchema), planController.update);
platformAdminRouter.delete('/plans/:id', admin, csrfProtection, validate(planIdSchema), planController.remove);
platformAdminRouter.post('/plans/:id/prices', admin, csrfProtection, validate(changePriceSchema), planController.changePrice);
platformAdminRouter.post('/plans/:id/status', admin, csrfProtection, validate(planStatusSchema), planController.setStatus);
platformAdminRouter.get('/plans/:id/subscribers', admin, validate(planIdSchema), planController.subscribers);
platformAdminRouter.get('/plans/:id/migration-preview', admin, validate(migrationPreviewSchema), planController.migrationPreview);
platformAdminRouter.post('/plans/:id/migrate', admin, csrfProtection, validate(migrateSchema), planController.migrate);
platformAdminRouter.get('/analytics', admin, validate(analyticsSchema), billingController.analytics);
platformAdminRouter.get('/billing/invoices', admin, validate(listInvoicesSchema), billingController.listInvoices);
platformAdminRouter.post('/billing/invoices', admin, csrfProtection, validate(generateInvoiceSchema), billingController.generateInvoice);
platformAdminRouter.post('/billing/invoices/:id/payments', admin, csrfProtection, validate(recordPaymentSchema), billingController.recordPayment);
platformAdminRouter.post('/billing/invoices/:id/void', admin, csrfProtection, validate(voidInvoiceSchema), billingController.voidInvoice);
platformAdminRouter.get('/billing/payments', admin, validate(listPaymentsSchema), billingController.listPayments);
platformAdminRouter.post('/billing/payments/:id/reverse', admin, csrfProtection, validate(reversePaymentSchema), billingController.reversePayment);
platformAdminRouter.get('/organizations/:id/subscription', admin, validate(planIdSchema), planController.getSubscription);
platformAdminRouter.put('/organizations/:id/subscription', admin, csrfProtection, validate(assignPlanSchema), planController.assignPlan);
platformAdminRouter.patch('/organizations/:id/subscription/status', admin, csrfProtection, validate(subscriptionStatusSchema), planController.setSubscriptionStatus);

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
platformAdminRouter.post('/admins/:id/mfa/reset', authenticatePlatformAdmin, csrfProtection, validate(organizationIdParamSchema), platformAdminController.mfaReset);
platformAdminRouter.post('/auth/avatar', authenticatePlatformAdmin, csrfProtection, limitedFileUpload('avatar', 2 * 1024 * 1024), platformAdminController.uploadAvatar);
platformAdminRouter.delete('/auth/avatar', authenticatePlatformAdmin, csrfProtection, platformAdminController.removeAvatar);
platformAdminRouter.get('/admins/:id/avatar', authenticatePlatformAdmin, validate(organizationIdParamSchema), platformAdminController.getAvatar);

platformAdminRouter.get('/maintenance', authenticatePlatformAdmin, platformAdminController.getMaintenance);
platformAdminRouter.put('/maintenance', authenticatePlatformAdmin, csrfProtection, validate(maintenanceSchema), platformAdminController.setMaintenance);

platformAdminRouter.get('/overview', authenticatePlatformAdmin, platformAdminController.overview);

// Contact messages and demo requests from the public website.
platformAdminRouter.get('/inquiries', authenticatePlatformAdmin, validate(listPlatformInquiriesSchema), platformInquiryController.list);
platformAdminRouter.patch('/inquiries/:id', authenticatePlatformAdmin, csrfProtection, validate(updatePlatformInquirySchema), platformInquiryController.setStatus);
platformAdminRouter.delete('/inquiries/:id', authenticatePlatformAdmin, csrfProtection, validate(inquiryIdParamSchema), platformInquiryController.remove);

platformAdminRouter.get('/admins', authenticatePlatformAdmin, platformAdminController.listAdmins);
platformAdminRouter.post('/admins', authenticatePlatformAdmin, csrfProtection, validate(createPlatformAdminSchema), platformAdminController.createAdmin);
platformAdminRouter.delete('/admins/:id', authenticatePlatformAdmin, csrfProtection, validate(organizationIdParamSchema), platformAdminController.deleteAdmin);
platformAdminRouter.get('/audit-logs', authenticatePlatformAdmin, platformAdminController.listAuditLogs);
platformAdminRouter.patch('/admins/:id/status', authenticatePlatformAdmin, csrfProtection, validate(platformAdminStatusSchema), platformAdminController.setAdminStatus);

platformAdminRouter.get('/organizations', authenticatePlatformAdmin, platformAdminController.listOrganizations);
platformAdminRouter.post(
  '/organizations',
  authenticatePlatformAdmin,
  csrfProtection,
  singleFileUpload('logo'),
  validate(createOrganizationSchema),
  platformAdminController.createOrganization
);
platformAdminRouter.get('/organizations/:id', authenticatePlatformAdmin, validate(organizationIdParamSchema), platformAdminController.getOrganization);
platformAdminRouter.patch('/organizations/:id', authenticatePlatformAdmin, csrfProtection, validate(updateOrganizationSchema), platformAdminController.updateOrganization);
platformAdminRouter.post('/organizations/:id/logo', authenticatePlatformAdmin, csrfProtection, singleFileUpload('logo'), validate(organizationIdParamSchema), platformAdminController.replaceOrganizationLogo);
platformAdminRouter.post('/organizations/:id/send-admin-reset', authenticatePlatformAdmin, csrfProtection, validate(sendAdminResetSchema), platformAdminController.sendOrganizationAdminReset);
platformAdminRouter.patch(
  '/organizations/:id/status',
  authenticatePlatformAdmin,
  csrfProtection,
  validate(organizationStatusSchema),
  platformAdminController.setOrganizationStatus
);

// ── Backup & Recovery ────────────────────────────────────────────────────
// Static paths first so ":id" never swallows them. Every route needs a
// signed-in platform admin; a restore additionally needs the password again.
const backupLimiter = authRateLimiter(30);
platformAdminRouter.get('/backups/status', authenticatePlatformAdmin, backupController.status);
platformAdminRouter.get('/backups/policy', authenticatePlatformAdmin, backupController.getPolicy);
platformAdminRouter.put('/backups/policy', authenticatePlatformAdmin, csrfProtection, validate(policySchema), backupController.setPolicy);
platformAdminRouter.get('/backups/restores', authenticatePlatformAdmin, validate(listRestoresSchema), backupController.listRestores);
platformAdminRouter.post('/backups/restores/prepare', authenticatePlatformAdmin, csrfProtection, backupLimiter, validate(prepareRestoreSchema), backupController.prepareRestore);
platformAdminRouter.post('/backups/restores', authenticatePlatformAdmin, csrfProtection, backupLimiter, validate(startRestoreSchema), backupController.startRestore);
platformAdminRouter.get('/backups/restores/:id', authenticatePlatformAdmin, validate(backupIdSchema), backupController.getRestore);
platformAdminRouter.get('/backups', authenticatePlatformAdmin, validate(listBackupsSchema), backupController.list);
platformAdminRouter.post('/backups', authenticatePlatformAdmin, csrfProtection, backupLimiter, backupController.create);
platformAdminRouter.get('/backups/:id', authenticatePlatformAdmin, validate(backupIdSchema), backupController.get);
platformAdminRouter.post('/backups/:id/verify', authenticatePlatformAdmin, csrfProtection, backupLimiter, validate(backupIdSchema), backupController.verify);
platformAdminRouter.get('/backups/:id/download', authenticatePlatformAdmin, backupLimiter, validate(backupIdSchema), backupController.download);
platformAdminRouter.delete('/backups/:id', authenticatePlatformAdmin, csrfProtection, validate(backupIdSchema), backupController.remove);
