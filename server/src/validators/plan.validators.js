import { z } from 'zod';
import { uuidParam } from './common.validators.js';
import { PLAN_FEATURE_KEYS } from '../constants/planFeatures.js';

const money = z.coerce.number().min(0, 'Price can’t be negative.').max(1_000_000_000).transform((n) => Math.round(n * 100) / 100);
const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, for example SLE.');
const limit = z.coerce.number().int().min(1, 'A limit must be at least 1 (leave it empty for unlimited).').max(1_000_000).nullable();
const code = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, 'Use 2–40 lowercase letters, numbers or hyphens.');
const features = z.array(z.enum(PLAN_FEATURE_KEYS)).max(PLAN_FEATURE_KEYS.length).transform((f) => [...new Set(f)]);
const interval = z.enum(['monthly', 'annual']);
const when = z.coerce.date().optional();
const id = z.object(uuidParam('id'));

export const createPlanSchema = z.object({
  body: z.object({
    code, name: z.string().trim().min(2).max(80), description: z.string().trim().max(500).optional().nullable(),
    currency: currency.default('SLE'),
    status: z.enum(['active', 'inactive']).optional(),
    maxProperties: limit.optional(), maxUsers: limit.optional(),
    trialEnabled: z.boolean().default(true), trialDays: z.coerce.number().int().min(1).max(90).default(14),
    features: features.default([]), isPublic: z.boolean().default(true),
    prices: z.object({ monthly: money.optional(), annual: money.optional() }).refine((p) => p.monthly !== undefined || p.annual !== undefined, 'Set at least one price (monthly or annual).'),
    effectiveFrom: when,
  }).strict(),
});

export const updatePlanSchema = z.object({
  params: id,
  body: z.object({
    code: code.optional(), name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(500).nullable().optional(),
    maxProperties: limit.optional(), maxUsers: limit.optional(),
    trialEnabled: z.boolean().optional(), trialDays: z.coerce.number().int().min(1).max(90).optional(),
    features: features.optional(), isPublic: z.boolean().optional(),
    confirmAffectsSubscribers: z.boolean().optional(),
  }).strict(),
});

export const planIdSchema = z.object({ params: id });

export const planStatusSchema = z.object({
  params: id,
  body: z.object({ action: z.enum(['activate', 'deactivate', 'archive', 'restore']) }).strict(),
});

export const changePriceSchema = z.object({
  params: id,
  body: z.object({ interval, amount: money, currency, effectiveFrom: when, reason: z.string().trim().min(3, 'Give a reason for the price change.').max(300) }).strict(),
});

export const listPlansSchema = z.object({ query: z.object({ status: z.enum(['active', 'inactive', 'archived']).optional() }) });

export const migrationPreviewSchema = z.object({
  params: id,
  query: z.object({ toPlanId: z.string().uuid() }),
});

export const migrateSchema = z.object({
  params: id,
  body: z.object({
    toPlanId: z.string().uuid(), reprice: z.boolean().default(false), allowOverLimit: z.boolean().default(false),
    reason: z.string().trim().min(3, 'Give a reason for the migration.').max(300),
  }).strict(),
});

export const assignPlanSchema = z.object({
  params: z.object(uuidParam('id')),
  body: z.object({
    planId: z.string().uuid(), interval: interval.default('monthly'), startTrial: z.boolean().default(true),
    allowOverLimit: z.boolean().default(false), reason: z.string().trim().max(300).optional(),
  }).strict(),
});

export const subscriptionStatusSchema = z.object({
  params: z.object(uuidParam('id')),
  body: z.object({
    status: z.enum(['active', 'past_due', 'suspended', 'expired', 'cancelled']),
    reason: z.string().trim().min(3, 'Give a reason.').max(300),
  }).strict(),
});
