import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';

const uuid = z.uuid();
const day = z.string().refine(isPrivilegeJstDate);
const text = (max: number) => z.string().min(1).max(max).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
export const officeSettingsPermission = z.enum(['read-office-settings', 'configure-office-settings']);
export const officeGrantCase = z.strictObject({ organizationId: uuid, caseId: uuid });
export const officeGrantConfirmation = officeGrantCase.extend({ reviewId: uuid, password: z.string().min(1).max(1024) });
export const officeGrantUsage = z.strictObject({ organizationId: uuid, officeId: uuid, permission: officeSettingsPermission });
const proposedEffect = officeGrantUsage.extend({ targetActorId: uuid, targetStaffId: uuid, reason: text(200) });
export const officeGrantProposal = z.discriminatedUnion('action', [
  proposedEffect.extend({
    action: z.literal('issue'), validFrom: day, validUntil: day,
  }).refine(input => input.validFrom < input.validUntil),
  proposedEffect.extend({ action: z.literal('revoke-grant'), replaceVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
]);

const denied = z.strictObject({ status: z.literal('denied') });
const held = z.strictObject({ status: z.literal('held') });
const ready = z.strictObject({
  status: z.literal('ready'),
  caseId: uuid, reviewId: uuid, officeId: uuid,
  action: z.enum(['issue', 'revoke-grant']),
  permission: officeSettingsPermission,
  stage: z.enum(['review', 'apply']),
  recipientLabel: text(120),
  scopeFrom: day, scopeUntil: day, validFrom: day, validUntil: day,
  expiresAt: z.iso.datetime({ offset: true }),
  canReauthenticateWithPassword: z.boolean(),
}).refine(input => input.scopeFrom < input.scopeUntil && input.validFrom < input.validUntil);
export const officeGrantReviewReply = z.discriminatedUnion('status', [denied, held, ready]);
export const officeGrantPrepareReply = z.discriminatedUnion('status', [
  denied, held, z.strictObject({ status: z.literal('prepared'), caseId: uuid }),
]);
export const officeGrantEffectReply = z.discriminatedUnion('status', [
  denied, held, z.strictObject({ status: z.literal('confirmed') }), z.strictObject({ status: z.literal('applied') }),
]);
export const officeGrantProof = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
