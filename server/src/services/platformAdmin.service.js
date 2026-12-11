import { prisma } from '../config/database.js';
import { assignPlan } from './subscription.service.js';
import { notifyCompanyAdmins, messages as subMessages } from './subscriptionNotifications.js';
import { permissionsFor } from '../constants/platformPermissions.js';
import { getAccessState } from './subscription/accessGate.js';
import { canChangeCompanyStatus, statusNeedsReason, companyStatusAction } from './companyStatus.js';
import { AppError } from '../utils/AppError.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { generateDefaultAdminPassword } from '../utils/defaultPassword.js';
import { normalizeSlug, assertValidSlug } from '../utils/slug.js';
import { sendMail } from '../integrations/email/mailer.js';
import { organizationCreatedEmail } from '../integrations/email/templates.js';
import { validateUploadedFile } from '../integrations/cloudinary/fileValidation.js';
import { uploadToCloudinary, generateSignedAccessUrl, destroyCloudinaryAsset } from '../integrations/cloudinary/uploadService.js';
import { createDocument } from '../repositories/document.repository.js';
import {
  findPlatformAdminByEmail, recordPlatformAdminFailedLogin, resetPlatformAdminFailedLogins,
} from '../repositories/platformAdmin.repository.js';
import {
  createOrganization, findOrganizationBySlug, findAllOrganizations, updateOrganization,
  findOrganizationById, findOrganizationDetail, getPlatformOverviewCounts,
} from '../repositories/organization.repository.js';
import { findUserByEmailGlobal, createUser, findUserById } from '../repositories/user.repository.js';
import { generateRawToken } from '../auth/crypto.js';
import { createPasswordResetToken, invalidateOutstandingResetTokens } from '../repositories/passwordResetToken.repository.js';
import { passwordResetEmail } from '../integrations/email/templates.js';
import { assignRoleToUser } from '../repositories/role.repository.js';
import { bootstrapDefaultRoles } from './role.service.js';
import { generateUniqueReferralCode } from '../utils/referralCode.js';
import { logger } from '../config/logger.js';
import { platformAudit } from './platformAudit.service.js';
import { appBaseUrl } from '../utils/appUrl.js';
import { signMfaChallengeToken } from '../auth/jwt.js';
import { verifyGoogleCredential } from '../auth/google.js';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password.';

// ── Platform admin auth (session-based, structurally separate from tenant
// auth — see middleware/platformAdminAuth.js) ──────────────────────────────

export async function loginPlatformAdmin({ email, password }, req) {
  const admin = await findPlatformAdminByEmail(email);

  if (!admin) {
    await verifyPassword('$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', password);
    throw AppError.unauthorized(INVALID_CREDENTIALS_MESSAGE);
  }

  if (admin.lockedUntil && admin.lockedUntil > new Date()) {
    throw AppError.forbidden('This account is temporarily locked due to repeated failed sign-in attempts. Please try again later.');
  }

  const passwordValid = await verifyPassword(admin.passwordHash, password);
  if (!passwordValid) {
    const attempts = admin.failedLoginAttempts + 1;
    const shouldLock = attempts >= MAX_FAILED_LOGIN_ATTEMPTS;
    await recordPlatformAdminFailedLogin(admin.id, { lock: shouldLock, lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_DURATION_MS) : undefined });
    throw AppError.unauthorized(INVALID_CREDENTIALS_MESSAGE);
  }

  // Only someone holding the right password learns the account is deactivated.
  if (!admin.isActive) {
    throw AppError.forbidden('Your account has been deactivated. Please contact the platform administrator.');
  }

  // With two-factor on, a correct password is only the first step: no session
  // exists until the authenticator (or a recovery) code is also accepted.
  if (admin.mfaEnabled && admin.mfaSecretEncrypted) {
    return { mfaRequired: true, mfaToken: signMfaChallengeToken(admin.id, PLATFORM_MFA_PURPOSE) };
  }
  return establishPlatformSession(admin, req);
}

// Sign in with Google for an EXISTING platform admin (there is no sign-up).
// Google proves who owns the address; the account must be active, and two-factor
// (if on) is still required. The first time links the Google account; after
// that only that Google account works for this admin.
export async function loginPlatformAdminWithGoogle({ credential }, req) {
  const google = await verifyGoogleCredential(credential);
  let admin = await findPlatformAdminByEmail(google.email);
  if (!admin) throw AppError.notFound('No platform admin account uses this Google address.');
  if (admin.lockedUntil && admin.lockedUntil > new Date()) {
    throw AppError.forbidden('This account is temporarily locked due to repeated failed sign-in attempts. Please try again later.');
  }
  if (!admin.isActive) throw AppError.forbidden('Your account has been deactivated. Please contact the platform administrator.');
  if (admin.googleSub && admin.googleSub !== google.sub) {
    await platformAudit({ actor: admin, action: 'auth.google_mismatch', req });
    throw AppError.unauthorized('This account is linked to a different Google account.');
  }
  if (!admin.googleSub) {
    try {
      admin = await prisma.platformAdmin.update({ where: { id: admin.id }, data: { googleSub: google.sub } });
    } catch (err) {
      if (err?.code === 'P2002') throw AppError.conflict('That Google account is already linked to another administrator.');
      throw err;
    }
    await platformAudit({ actor: admin, action: 'auth.google_linked', req });
  }
  if (admin.mfaEnabled && admin.mfaSecretEncrypted) {
    return { mfaRequired: true, mfaToken: signMfaChallengeToken(admin.id, PLATFORM_MFA_PURPOSE) };
  }
  const result = await establishPlatformSession(admin, req);
  await platformAudit({ actor: admin, action: 'auth.google_login', req });
  return result;
}

export const PLATFORM_MFA_PURPOSE = 'platform_mfa_challenge';

// Signs the admin in: fresh session, failed-attempt counter cleared, audited.
export async function establishPlatformSession(admin, req) {
  await resetPlatformAdminFailedLogins(admin.id);

  await new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.platformAdminId = admin.id;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });

  logger.info({ platformAdminId: admin.id }, 'platform admin logged in');
  await platformAudit({ actor: admin, action: 'auth.login', req });
  return { admin: { id: admin.id, firstName: admin.firstName, lastName: admin.lastName, email: admin.email, avatarUpdatedAt: admin.avatarUpdatedAt, mfaEnabled: admin.mfaEnabled, role: admin.role, permissions: permissionsFor(admin.role) } };
}

export function logoutPlatformAdmin(req) {
  return new Promise((resolve, reject) => {
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}

// ── Tenant organization management ──────────────────────────────────────

export async function listOrganizationsForPlatformAdmin() {
  const organizations = await findAllOrganizations();
  return organizations.map(serializeOrganizationForPlatformAdmin);
}

function serializeOrganizationForPlatformAdmin(org) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    email: org.email,
    status: org.status,
    statusReason: org.statusReason ?? null,
    statusChangedAt: org.statusChangedAt ?? null,
    statusChangedByName: org.statusChangedByName ?? null,
    deletedAt: org.deletedAt ?? null,
    primaryColor: org.primaryColor,
    secondaryColor: org.secondaryColor,
    phone: org.phone ?? null,
    hasLogo: Boolean(org.logoDocumentId),
    userCount: org._count?.users ?? null,
    propertyCount: org._count?.properties ?? null,
    createdAt: org.createdAt,
  };
}

export async function getOverviewForPlatformAdmin() {
  const counts = await getPlatformOverviewCounts();
  return {
    organizations: { total: counts.total, active: counts.active, suspended: counts.total - counts.active },
    users: counts.users,
    properties: counts.properties,
    recentOrganizations: counts.recent.map(serializeOrganizationForPlatformAdmin),
  };
}

export async function getOrganizationDetailForPlatformAdmin(id) {
  const detail = await findOrganizationDetail(id);
  if (!detail) throw AppError.notFound('Organization not found.');
  const { organization, administrators } = detail;
  return {
    ...serializeOrganizationForPlatformAdmin(organization),
    tenantCount: organization._count.tenants,
    administrators,
  };
}

// The URL name (slug) is deliberately not editable — it's baked into every
// link the organization's users have bookmarked or been emailed.
export async function updateOrganizationByPlatformAdmin(id, body, actor, req) {
  const organization = await findOrganizationById(id);
  if (!organization) throw AppError.notFound('Organization not found.');

  const data = {};
  for (const key of ['name', 'email', 'phone', 'primaryColor', 'secondaryColor']) {
    if (body[key] !== undefined) data[key] = body[key];
  }
  if (Object.keys(data).length === 0) throw AppError.badRequest('Nothing to update.');

  const updated = await updateOrganization(id, data);
  logger.info({ organizationId: id, fields: Object.keys(data) }, 'organization updated by platform admin');
  await platformAudit({ actor, action: 'organization.updated', targetType: 'organization', targetId: id, targetLabel: updated.name, details: { fields: Object.keys(data) }, req });
  return serializeOrganizationForPlatformAdmin(updated);
}

// Emails one of the organization's own administrators a password reset link
// on the organization's own branded, slug-scoped page — for when they're
// locked out and have lost their way in. The platform admin never sees or
// sets the password itself.
export async function sendOrganizationAdminPasswordReset(organizationId, userId, actor, req) {
  const organization = await findOrganizationById(organizationId);
  if (!organization) throw AppError.notFound('Organization not found.');

  const user = await findUserById(userId, organizationId);
  if (!user) throw AppError.notFound('User not found in this organization.');

  await invalidateOutstandingResetTokens(user.id);
  const rawToken = generateRawToken();
  await createPasswordResetToken(user.id, rawToken, new Date(Date.now() + 15 * 60 * 1000));
  const { subject, html, text } = passwordResetEmail(rawToken, organization);
  await sendMail({ to: user.email, subject, html, text });

  logger.info({ organizationId, userId }, 'password reset link sent to organization user by platform admin');
  await platformAudit({ actor, action: 'organization.admin_reset_sent', targetType: 'organization', targetId: organizationId, targetLabel: organization.name, details: { sentTo: user.email }, req });
  return { sentTo: user.email };
}

// Creates a tenant organization end-to-end: the org row, its full default
// role set (see role.service.js#bootstrapDefaultRoles — the same bootstrap
// a self-registering organization would have gotten back when this app was
// last multi-tenant), an administrator user with a system-generated
// password, and (if provided) uploads the logo — then emails the new
// administrator their login details. The logo upload happens after the
// transaction commits (Cloudinary is a network call and doesn't belong
// inside a DB transaction — see document.service.js for the same pattern),
// with the org row updated in a follow-up call once it succeeds.
export async function createOrganizationByPlatformAdmin({
  name, slug: rawSlug, adminFirstName, adminLastName, adminEmail, primaryColor, secondaryColor, logoFile, planId, interval,
}, actor, req) {
  const slug = normalizeSlug(rawSlug);
  const slugError = assertValidSlug(slug);
  if (slugError) throw AppError.badRequest(slugError);

  // Every database round trip is slow on a serverless database, so the checks
  // and the password work run side by side instead of one after another.
  const year = new Date().getFullYear();
  const defaultPassword = generateDefaultAdminPassword(name, year);
  const [existingSlug, existingUser, passwordHash, referralCode] = await Promise.all([
    findOrganizationBySlug(slug),
    findUserByEmailGlobal(adminEmail),
    hashPassword(defaultPassword),
    generateUniqueReferralCode(adminFirstName),
  ]);
  if (existingSlug) throw AppError.conflict('That URL name is already taken by another organization.');
  if (existingUser) throw AppError.conflict('An account with this administrator email already exists.');

  const { organization, adminUser } = await prisma.$transaction(async (tx) => {
    const org = await createOrganization({
      name, slug, email: adminEmail, primaryColor, secondaryColor, status: 'active',
    }, tx);

    const roleIds = await bootstrapDefaultRoles(org.id, tx);
    const adminRole = { id: roleIds.administrator };
    if (!adminRole.id) throw AppError.internal('Failed to set up the default administrator role.');

    const user = await createUser({
      organizationId: org.id, firstName: adminFirstName, lastName: adminLastName, email: adminEmail,
      passwordHash, status: 'active', emailVerified: true, referralCode,
    }, tx);
    await assignRoleToUser(user.id, adminRole.id, tx);

    // A plan is optional; when chosen the company starts on its free trial straight away.
    if (planId) await assignPlan({ organizationId: org.id, planId, interval: interval ?? 'monthly', reason: 'Company created' }, actor, req, tx);

    return { organization: org, adminUser: user };
  }, { timeout: 15_000 });

  if (logoFile) {
    try {
      await storeOrganizationLogo(organization, logoFile, adminUser.id);
    } catch (err) {
      // The organization and its administrator already exist and are usable
      // without a logo — a failed logo upload must never undo that. Logged
      // for follow-up; the logo can be replaced later from the console.
      logger.error({ err, organizationId: organization.id }, 'logo upload failed during organization creation');
    }
  }

  const loginUrl = `${appBaseUrl()}/${slug}/login`;
  // The organization already exists and works: sending the welcome email and
  // writing the audit entry happen in the background so they never hold up the answer.
  const { subject, html, text } = organizationCreatedEmail({
    org: organization, adminFirstName, loginEmail: adminEmail, defaultPassword, loginUrl,
  });
  sendMail({ to: adminEmail, subject, html, text }).catch((err) => logger.error({ err, organizationId: organization.id }, 'failed to send organization-created email'));
  platformAudit({ actor, action: 'organization.created', targetType: 'organization', targetId: organization.id, targetLabel: name, details: { slug, adminEmail }, req });

  logger.info({ organizationId: organization.id, slug }, 'organization created by platform admin');
  return { organization: serializeOrganizationForPlatformAdmin(organization), loginUrl };
}

// Suspends, soft-deletes, reactivates or restores a company. Suspension and deletion need a reason and are
// recorded (who, when, why) in the company's status history; nothing is erased and everything can be reversed.
// Activating a company does not override its subscription: one whose subscription has lapsed stays paused
// by the billing gate until it pays.
export async function setOrganizationStatusByPlatformAdmin(organizationId, status, actor, req, reason) {
  const organization = await findOrganizationById(organizationId);
  if (!organization) throw AppError.notFound('Organization not found.');
  if (organization.status === status) return serializeOrganizationForPlatformAdmin(organization);
  if (!canChangeCompanyStatus(organization.status, status)) throw AppError.conflict(`A ${organization.status} company can’t be set to ${status}.`);
  if (statusNeedsReason(status) && !reason) throw AppError.badRequest('Give a reason.');

  const now = new Date();
  const name = `${actor?.firstName ?? ''} ${actor?.lastName ?? ''}`.trim() || actor?.email || 'Platform admin';
  const [updated] = await prisma.$transaction([
    prisma.organization.update({
      where: { id: organizationId },
      data: {
        status, statusReason: statusNeedsReason(status) ? reason : null, statusChangedAt: now, statusChangedByName: name,
        deletedAt: status === 'deleted' ? now : null,
      },
    }),
    prisma.organizationStatusHistory.create({
      data: { organizationId, fromStatus: organization.status, toStatus: status, reason: reason ?? null, actorId: actor?.id ?? null, actorName: name },
    }),
  ]);
  logger.info({ organizationId, status }, 'organization status changed by platform admin');
  const action = companyStatusAction(organization.status, status);
  const note = { suspended: subMessages.companySuspended, deleted: subMessages.companyDeleted, restored: subMessages.companyRestored, reactivated: subMessages.companyRestored }[action];
  if (note) notifyCompanyAdmins(organizationId, ...note());
  await platformAudit({ actor, action: `organization.${action}`, targetType: 'organization', targetId: organizationId, targetLabel: organization.name, details: { from: organization.status, to: status, reason }, req });
  const billing = status === 'active' ? await getAccessState(organizationId) : { blocked: false };
  return { ...serializeOrganizationForPlatformAdmin(updated), billingPaused: billing.blocked };
}

// Public, unauthenticated lookup — powers a tenant's branded login/register/
// forgot-password pages before anyone is signed in. Deliberately returns
// only branding fields, never anything that would let one organization
// learn about another's existence beyond "this exact slug does or doesn't
// resolve to something." A suspended org still resolves (so its branded
// page can show the "deactivated, contact the platform admin" message)
// — only the login attempt itself is blocked, in auth.service.js.
export async function getOrganizationBrandingBySlug(slug) {
  const organization = await findOrganizationBySlug(normalizeSlug(slug));
  if (!organization) throw AppError.notFound('This organization could not be found.');

  let logoUrl = null;
  if (organization.logoDocumentId) {
    const doc = await prisma.document.findUnique({ where: { id: organization.logoDocumentId } });
    if (doc) logoUrl = generateSignedAccessUrl({ publicId: doc.cloudinaryPublicId, resourceType: doc.cloudinaryResourceType }, 60 * 60).url;
  }

  return {
    name: organization.name,
    slug: organization.slug,
    primaryColor: organization.primaryColor,
    secondaryColor: organization.secondaryColor,
    logoUrl,
    active: organization.status === 'active',
    // 'active' | 'suspended' | 'deleted' — lets the company's own pages show the right unavailable screen.
    status: organization.status,
  };
}

// Uploads `file` as the organization's logo and points the organization at
// it, then removes the previous logo (document row + Cloudinary asset) so
// replacing a logo never leaves orphaned files behind. `uploadedByUserId`
// must be a real user of the organization (documents record their
// uploader).
export async function storeOrganizationLogo(organization, file, uploadedByUserId) {
  const { resourceType, mimeType, safeFilename } = await validateUploadedFile(file.buffer, file.originalname, file.mimetype);
  if (resourceType !== 'image') throw AppError.badRequest('The logo must be an image (PNG, JPG, WebP or SVG).');

  const uploadResult = await uploadToCloudinary(file.buffer, {
    organizationId: organization.id, entityType: 'organization', entityId: organization.id, resourceType, safeFilename,
  });

  let document;
  try {
    document = await createDocument({
      organizationId: organization.id,
      entityType: 'organization',
      entityId: organization.id,
      cloudinaryPublicId: uploadResult.public_id,
      cloudinaryResourceType: uploadResult.resource_type,
      cloudinaryAssetType: 'authenticated',
      originalFilename: safeFilename,
      mimeType,
      fileSize: uploadResult.bytes,
      uploadedBy: uploadedByUserId,
      status: 'active',
    });
  } catch (err) {
    await destroyCloudinaryAsset({ publicId: uploadResult.public_id, resourceType: uploadResult.resource_type });
    throw err;
  }

  const previousDocumentId = organization.logoDocumentId;
  await updateOrganization(organization.id, { logoDocumentId: document.id });

  if (previousDocumentId) {
    const previous = await prisma.document.findUnique({ where: { id: previousDocumentId } });
    if (previous) {
      await destroyCloudinaryAsset({ publicId: previous.cloudinaryPublicId, resourceType: previous.cloudinaryResourceType })
        .catch((err) => logger.error({ err, documentId: previous.id }, 'failed to remove previous logo asset'));
      await prisma.document.delete({ where: { id: previous.id } }).catch(() => {});
    }
  }
  return document;
}

export async function replaceOrganizationLogoByPlatformAdmin(organizationId, file, actor, req) {
  if (!file) throw AppError.badRequest('Choose an image to upload.');
  const organization = await findOrganizationById(organizationId);
  if (!organization) throw AppError.notFound('Organization not found.');

  // Documents record an uploader from the organization's own users; use its
  // first administrator.
  const detail = await findOrganizationDetail(organizationId);
  const uploader = detail?.administrators[0];
  if (!uploader) throw AppError.badRequest('This organization has no administrator to attribute the upload to.');

  await storeOrganizationLogo(organization, file, uploader.id);
  await platformAudit({ actor, action: 'organization.logo_replaced', targetType: 'organization', targetId: organizationId, targetLabel: organization.name, req });
  return serializeOrganizationForPlatformAdmin(await findOrganizationById(organizationId));
}
