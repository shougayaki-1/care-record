import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import type { CorrectionReviewCommand, CorrectionReviewResult } from './CorrectionReviewPanel';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const decimalVersion = z.string().regex(/^[1-9]\d{0,15}$/).refine(value => Number.isSafeInteger(Number(value)));
const reason = z.string().trim().min(1).refine(value => [...value].length <= 500 && new TextEncoder().encode(value).length <= 2_000);
const identity = {
  reviewKey: uuid, expectedRevision: decimalVersion, modeVersion: version, controlVersion: version, assignmentVersion: version,
};
const reviewBindingSchema = z.strictObject({
  ...identity, viewGrantVersion: version, approveGrantVersion: version.nullable(), remandGrantVersion: version.nullable(),
});
const ownerBindingSchema = z.strictObject({ ...identity, kind: z.literal('own'), grantVersion: version });
const ownerApplicationState = z.enum(['not-submitted', 'pending', 'approved', 'returned']);
const ownerSchema = z.strictObject({
  ...ownerBindingSchema.shape, workDate: z.iso.date(), applicationState: ownerApplicationState,
  candidates: z.array(z.strictObject({
    key: uuid, proposedSeconds: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })).max(20).refine(items => new Set(items.map(item => item.key)).size === items.length
    && new Set(items.map(item => item.proposedSeconds)).size === items.length),
}).refine(view => view.applicationState !== 'pending' || view.candidates.length === 0);
const reviewSchema = z.strictObject({
  ...reviewBindingSchema.shape, kind: z.literal('review'),
  state: z.enum(['pending', 'approved', 'returned']), evidence: z.enum(['complete', 'incomplete', 'source-changed']),
  subjectLabel: z.string().trim().min(1).max(400), workDate: z.iso.date(), reason,
  previousApprovedSeconds: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
  proposedSeconds: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).refine(view => view.evidence !== 'source-changed'
  || (view.approveGrantVersion === null && view.remandGrantVersion === null));
const commandBase = { reviewKey: uuid, expectedRevision: decimalVersion, requestId: uuid };
const decisionSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...commandBase, action: z.literal('approve') }),
  z.strictObject({ ...commandBase, action: z.literal('remand'), reason }),
]);
const ownCommand = z.strictObject({
  ...commandBase, action: z.literal('request-own-correction'), candidateKey: uuid, reason,
});
const receipt = z.strictObject({
  ...commandBase, status: z.literal('confirmed'), assignmentVersion: version, action: z.enum(['request-own-correction', 'approve', 'remand']),
});
const changed = z.strictObject({ status: z.literal('changed') });

type ReviewBinding = Readonly<z.infer<typeof reviewBindingSchema>>;
type OwnBinding = Readonly<z.infer<typeof ownerBindingSchema>>;
type OwnView = Readonly<z.infer<typeof ownerSchema>>;
type ReviewView = Readonly<z.infer<typeof reviewSchema>>;
export type OwnCorrectionCommand = Readonly<z.infer<typeof ownCommand>>;
export type OwnCorrectionApplicationState = z.infer<typeof ownerApplicationState>;
type Receipt = Readonly<z.infer<typeof receipt>>;
type OwnReceipt = Readonly<Omit<Receipt, 'assignmentVersion'> & { action: 'request-own-correction' }>;
export type OwnCorrectionResult = OwnReceipt | Readonly<{ status: 'unavailable' | 'unknown' | 'changed' }>;
type AnyResult = Receipt | Readonly<{ status: 'unavailable' | 'unknown' | 'changed' }>;
type WriteArgs = Readonly<{
  p_review_key: string; p_operation: 'request-own-correction' | 'approve' | 'remand';
  p_expected_version: number; p_mode_version: number; p_control_version: number; p_assignment_version: number;
  p_grant_version: number; p_view_grant_version: number | null;
  p_request_id: string; p_candidate_key: string | null; p_reason: string | null;
}>;

// This migration's exact small contract is local until the shared generated
// database schema is refreshed by the integration owner. Responses are unknown
// and must still pass the strict schemas above. Never route arbitrary RPC names.
type CorrectionRpc = {
  rpc(name: 'read_attendance_v2_correction', args: Readonly<{ p_review_key: string; p_kind: 'own' | 'review' }>):
    PromiseLike<{ data: unknown; error: unknown }>;
  rpc(name: 'write_attendance_v2_correction', args: WriteArgs): PromiseLike<{ data: unknown; error: unknown }>;
};

export function isAttendanceV2CorrectionPermitted(): boolean {
  return isAttendanceV2RuntimePermitted() && process.env.CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED === 'true';
}

async function readCorrection(reviewKey: string, kind: 'own' | 'review'): Promise<unknown> {
  if (!isAttendanceV2CorrectionPermitted() || !uuid.safeParse(reviewKey).success) return null;
  try {
    await getAuthedUser();
    if (!isAttendanceV2CorrectionPermitted()) return null;
    const db = await createSessionClient() as unknown as CorrectionRpc;
    if (!isAttendanceV2CorrectionPermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_correction', { p_review_key: reviewKey, p_kind: kind });
    return error || !isAttendanceV2CorrectionPermitted() ? null : data;
  } catch {
    return null;
  }
}

export async function readAttendanceV2CorrectionReview(reviewKey: string): Promise<ReviewView | null> {
  const result = reviewSchema.safeParse(await readCorrection(reviewKey, 'review'));
  return result.success && result.data.reviewKey === reviewKey ? result.data : null;
}

export async function readOwnAttendanceV2Correction(reviewKey: string): Promise<OwnView | null> {
  const result = ownerSchema.safeParse(await readCorrection(reviewKey, 'own'));
  return result.success && result.data.reviewKey === reviewKey ? result.data : null;
}

const unavailable = { status: 'unavailable' } as const;
const unknown = { status: 'unknown' } as const;

async function sendCorrection(args: WriteArgs): Promise<AnyResult> {
  if (!isAttendanceV2CorrectionPermitted()) return unavailable;
  try {
    await getAuthedUser();
    if (!isAttendanceV2CorrectionPermitted()) return unavailable;
    const db = await createSessionClient() as unknown as CorrectionRpc;
    if (!isAttendanceV2CorrectionPermitted()) return unavailable;
    const { data, error } = await db.rpc('write_attendance_v2_correction', args);
    // Stopping the app does not cancel a dispatched transaction. Do not
    // return a possibly stale receipt or invite a retry at the same version.
    if (error || !isAttendanceV2CorrectionPermitted()) return unknown;
    if (data === null) return unavailable;
    const knownChange = changed.safeParse(data);
    if (knownChange.success) return knownChange.data;
    const parsed = receipt.safeParse(data);
    if (!parsed.success || parsed.data.action !== args.p_operation || parsed.data.reviewKey !== args.p_review_key
      || parsed.data.requestId !== args.p_request_id || parsed.data.expectedRevision !== String(args.p_expected_version)
      || parsed.data.assignmentVersion !== args.p_assignment_version) return unknown;
    return parsed.data;
  } catch {
    return unknown;
  }
}

export async function submitAttendanceV2CorrectionDecision(
  binding: ReviewBinding, command: CorrectionReviewCommand,
): Promise<CorrectionReviewResult> {
  const bound = reviewBindingSchema.safeParse(binding);
  const input = decisionSchema.safeParse(command);
  if (!bound.success || !input.success
    || bound.data.reviewKey !== input.data.reviewKey || bound.data.expectedRevision !== input.data.expectedRevision) return unavailable;
  const data = bound.data;
  const cmd = input.data;
  const grantVersion = cmd.action === 'approve' ? data.approveGrantVersion : data.remandGrantVersion;
  if (grantVersion === null) return unavailable;
  const result = await sendCorrection({
    p_review_key: data.reviewKey, p_operation: cmd.action, p_expected_version: Number(data.expectedRevision),
    p_mode_version: data.modeVersion, p_control_version: data.controlVersion, p_assignment_version: data.assignmentVersion,
    p_grant_version: grantVersion,
    p_view_grant_version: data.viewGrantVersion, p_request_id: cmd.requestId, p_candidate_key: null,
    p_reason: cmd.action === 'remand' ? cmd.reason : null,
  });
  if (result.status === 'confirmed') {
    if (result.action === 'request-own-correction') return unknown;
    return { status: 'confirmed', action: result.action, requestId: result.requestId,
      reviewKey: result.reviewKey, expectedRevision: result.expectedRevision };
  }
  return result;
}

/** The caller must only supply a binding and candidate list from the exact owner read. The RPC independently rechecks every pin. */
export async function submitOwnAttendanceV2Correction(
  binding: OwnBinding, command: OwnCorrectionCommand,
): Promise<OwnCorrectionResult> {
  const bound = ownerBindingSchema.safeParse(binding);
  const input = ownCommand.safeParse(command);
  if (!bound.success || !input.success
    || bound.data.reviewKey !== input.data.reviewKey || bound.data.expectedRevision !== input.data.expectedRevision) return unavailable;
  const data = bound.data;
  const cmd = input.data;
  const result = await sendCorrection({
    p_review_key: data.reviewKey, p_operation: cmd.action, p_expected_version: Number(data.expectedRevision),
    p_mode_version: data.modeVersion, p_control_version: data.controlVersion, p_assignment_version: data.assignmentVersion,
    p_grant_version: data.grantVersion,
    p_view_grant_version: null, p_request_id: cmd.requestId, p_candidate_key: cmd.candidateKey, p_reason: cmd.reason,
  });
  if (result.status === 'confirmed') {
    if (result.action !== 'request-own-correction') return unknown;
    return { status: 'confirmed', action: result.action, requestId: result.requestId,
      reviewKey: result.reviewKey, expectedRevision: result.expectedRevision };
  }
  return result;
}
