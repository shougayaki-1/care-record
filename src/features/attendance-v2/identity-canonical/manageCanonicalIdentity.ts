import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';

const safeVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const selection = z.strictObject({ organizationId: z.uuid(), decisionId: z.uuid() });
const applySelection = selection.extend({
  expectedModeVersion: safeVersion,
  reauthToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const ready = z.strictObject({
  state: z.literal('ready'),
  operation: z.enum(['register', 'rebind']),
  effectiveFrom: z.iso.date(),
  effectiveUntil: z.iso.date().nullable(),
  legacyStaffDisplay: z.string().trim().min(1).max(100),
  modeVersion: safeVersion,
});
const dbReview = ready.extend({ organizationId: z.uuid(), actorId: z.uuid(), decisionId: z.uuid() });

const unavailable = { state: 'unavailable' } as const;
const unknown = { state: 'unknown' } as const;
export type CanonicalIdentityDecisionView = Readonly<z.infer<typeof ready> & {
  canReauthenticateWithPassword: boolean;
}> | typeof unavailable;
export type CanonicalIdentityDecisionResult = Readonly<{ state: 'applied' | 'unknown' | 'unavailable' }>;

/** The decision ID is a selector, not identity or permission. The browser supplies no evidence. */
export async function readCanonicalIdentityDecision(input: unknown): Promise<CanonicalIdentityDecisionView> {
  if (!isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    const parsed = selection.safeParse(input);
    if (!parsed.success) return unavailable;
    const actor = await getAuthedUser();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    // This existing Boolean only describes the requesting account. A missing
    // or unavailable password path never falls back to unscoped SSO.
    const password = await db.rpc('current_user_has_password').then(
      result => !result.error && result.data === true,
      () => false,
    );
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const { data, error } = await db.rpc('get_attendance_v2_identity_setup_decision', {
      p_organization_id: parsed.data.organizationId,
      p_decision_id: parsed.data.decisionId,
    });
    if (error || !isAttendanceV2RuntimePermitted()) return unavailable;
    const reviewed = dbReview.safeParse(data);
    if (!reviewed.success) return unavailable;
    const { organizationId, actorId, decisionId, ...view } = reviewed.data;
    if (organizationId !== parsed.data.organizationId || actorId !== actor.id
        || decisionId !== parsed.data.decisionId || (view.effectiveUntil !== null && view.effectiveUntil <= view.effectiveFrom)) {
      return unavailable;
    }
    return { ...view, canReauthenticateWithPassword: password };
  } catch {
    return unavailable;
  }
}

/** An unknown response is not a rejection or permission to resend. */
export async function applyCanonicalIdentityDecision(input: unknown): Promise<CanonicalIdentityDecisionResult> {
  if (!isAttendanceV2RuntimePermitted()) return unavailable;
  let dispatched = false;
  try {
    const parsed = applySelection.safeParse(input);
    if (!parsed.success) return unavailable;
    await getAuthedUser();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;

    dispatched = true;
    const { data, error } = await db.rpc('apply_attendance_v2_identity_setup_decision', {
      p_organization_id: parsed.data.organizationId,
      p_decision_id: parsed.data.decisionId,
      p_expected_mode_version: parsed.data.expectedModeVersion,
      p_reauth_token: parsed.data.reauthToken,
    });
    if (error || !isAttendanceV2RuntimePermitted()) return unknown;
    if (data === true) return { state: 'applied' };
    return data === false ? unavailable : unknown;
  } catch {
    return dispatched ? unknown : unavailable;
  }
}
