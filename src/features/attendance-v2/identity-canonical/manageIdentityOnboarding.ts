import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { issueAttendanceV2OnboardingDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';

const id = z.uuid();
const date = z.iso.date();
const purpose = z.enum(['review', 'register']);
const safeVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const caseCode = z.string().regex(/^[A-Z0-9][A-Z0-9-]{5,31}$/);
const request = z.strictObject({ organizationId: id, intentId: id, reviewId: id });
const start = z.strictObject({ organizationId: id, sourceId: id, sourceVersion: safeVersion });
const listRequest = z.strictObject({ organizationId: id, purpose });
const confirmation = request.extend({ password: z.string().min(1).max(1024) });
const expiresAt = z.iso.datetime({ offset: true });
const fromSource = z.strictObject({ caseCode, expiresAt, state: z.literal('start'), sourceId: id, sourceVersion: safeVersion });
const fromIntent = z.strictObject({ caseCode, expiresAt, state: z.enum(['awaiting-review', 'review', 'register']), intentId: id, reviewId: id });
const caseList = listRequest.extend({ cases: z.discriminatedUnion('state', [fromSource, fromIntent]).array().min(1).max(20) });
const receipt = z.strictObject({ intentId: id, reviewId: id });
const preview = request.extend({
  purpose, caseCode, verifiedReviewBasis: id.nullable(), employerBasisId: id, issuerBasisId: id, issuerValidUntil: date, expiresAt,
  operatorIdentityBasisId: id, reviewerIdentityBasisId: id,
  operatorEmploymentBasisId: id, reviewerEmploymentBasisId: id,
  operatorEffectiveFrom: date, operatorEffectiveUntil: date.nullable(),
  reviewerEffectiveFrom: date, reviewerEffectiveUntil: date.nullable(),
  signerIdentityBasisId: id, signerEmploymentBasisId: id, signerEffectiveFrom: date, signerEffectiveUntil: date.nullable(),
});

const unavailable = { state: 'unavailable' } as const;

/** Administrative enrollment is separate from the V2 runtime ON flag. The
 * DB entry permits it only before business activation and within the exact
 * backend-managed operation attestation, never based on a session role. */
export async function prepareIdentityOnboarding(input: unknown) {
  if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
  const parsed = start.safeParse(input);
  if (!parsed.success) return unavailable;
  try {
    await getAuthedUser();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const { data, error } = await db.rpc('prepare_attendance_v2_identity_onboarding', {
      p_organization_id: parsed.data.organizationId, p_source_id: parsed.data.sourceId, p_source_version: parsed.data.sourceVersion,
    });
    const value = receipt.safeParse(data);
    return !error && isAttendanceV2SetupRuntimePermitted() && value.success ? { state: 'prepared' as const, ...value.data } : unavailable;
  } catch {
    return unavailable;
  }
}

export async function listIdentityOnboarding(input: unknown) {
  if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
  const parsed = listRequest.safeParse(input);
  if (!parsed.success) return unavailable;
  try {
    await getAuthedUser();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const { data, error } = await db.rpc('list_attendance_v2_identity_onboarding', {
      p_organization_id: parsed.data.organizationId, p_purpose: parsed.data.purpose,
    });
    const listed = caseList.safeParse(data);
    if (error || !isAttendanceV2SetupRuntimePermitted() || !listed.success ||
        listed.data.organizationId !== parsed.data.organizationId || listed.data.purpose !== parsed.data.purpose ||
        new Set(listed.data.cases.map(entry => entry.caseCode)).size !== listed.data.cases.length ||
        listed.data.cases.some(entry => (entry.state === 'review') !== (parsed.data.purpose === 'review'))) {
      return unavailable;
    }
    return { state: 'available' as const, cases: listed.data.cases };
  } catch {
    return unavailable;
  }
}

async function readScopedIdentityOnboarding(input: unknown) {
  if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
  const parsed = request.extend({ purpose }).safeParse(input);
  if (!parsed.success) return unavailable;
  try {
    const chosen = parsed.data;
    await getAuthedUser();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const password = await db.rpc('current_user_has_password').then(
      result => !result.error && result.data === true,
      () => false,
    );
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const { data, error } = await db.rpc('get_attendance_v2_identity_onboarding', {
      p_organization_id: chosen.organizationId, p_intent_id: chosen.intentId, p_review_id: chosen.reviewId, p_purpose: chosen.purpose,
    });
    const value = preview.safeParse(data);
    return !error && isAttendanceV2SetupRuntimePermitted() && value.success && value.data.organizationId === chosen.organizationId &&
      value.data.intentId === chosen.intentId && value.data.reviewId === chosen.reviewId && value.data.purpose === chosen.purpose
      ? { state: 'ready' as const, ...value.data, canReauthenticateWithPassword: password } : unavailable;
  } catch {
    return unavailable;
  }
}

export async function readIdentityOnboarding(input: unknown) {
  const value = await readScopedIdentityOnboarding(input);
  if (value.state !== 'ready') return value;
  const { verifiedReviewBasis, ...view } = value;
  void verifiedReviewBasis;
  return view;
}

async function finishIdentityOnboarding(input: unknown, operation: 'review' | 'register') {
  if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
  let dispatched = false;
  try {
    const parsed = confirmation.safeParse(input);
    if (!parsed.success) return unavailable;
    const { organizationId, intentId, reviewId, password } = parsed.data;
    const current = await readScopedIdentityOnboarding({ organizationId, intentId, reviewId, purpose: operation });
    if (current.state !== 'ready' || !current.canReauthenticateWithPassword ||
      (operation === 'review' && current.verifiedReviewBasis === null)) return unavailable;
    const proof = await issueAttendanceV2OnboardingDecisionReauth(
      operation === 'review' ? 'attendance_v2_identity_onboarding_review' : 'attendance_v2_identity_onboarding_register',
      password, { organizationId, decisionId: intentId, reviewId },
    );
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2SetupRuntimePermitted()) return unavailable;
    const args = { p_organization_id: organizationId, p_intent_id: intentId, p_review_id: reviewId, p_reauth_token: proof.token };
    let result;
    if (operation === 'review') {
      if (current.verifiedReviewBasis === null) return unavailable;
      dispatched = true;
      result = await db.rpc('review_attendance_v2_identity_onboarding', { ...args, p_independent_basis_id: current.verifiedReviewBasis });
    } else {
      dispatched = true;
      result = await db.rpc('register_attendance_v2_identity_onboarding', args);
    }
    if (result.error || !isAttendanceV2SetupRuntimePermitted()) return { state: 'unknown' } as const;
    if (result.data === true) return { state: 'applied' } as const;
    return result.data === false ? unavailable : { state: 'unknown' } as const;
  } catch {
    return dispatched ? { state: 'unknown' } as const : unavailable;
  }
}

/** Reauth proof remains server-only. Transport uncertainty must not be retried automatically. */
export const reviewIdentityOnboarding = (input: unknown) => finishIdentityOnboarding(input, 'review');
export const registerIdentityOnboarding = (input: unknown) => finishIdentityOnboarding(input, 'register');
