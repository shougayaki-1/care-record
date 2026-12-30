import { z } from 'zod';
import {
  evaluateAttendanceAccess,
  isAttendanceReadCapability,
  isAttendanceReadProjection,
  isAttendanceUserChannel,
  type AttendanceAccessChannel,
  type AttendanceReadCapability,
  type AttendanceReadProjection,
  type ResolvedAttendanceAccess,
} from './accessPolicy';

const workerDay = z.strictObject({
  organizationId: z.uuid(), employerId: z.uuid(), staffId: z.uuid(), date: z.iso.date(),
});
const grantVersion = z.number().int().positive();
const workerReceipt = z.strictObject({
  actorId: z.uuid(), scope: workerDay, grantVersion, resultVersion: grantVersion,
});

export type AttendanceReadSelection = Readonly<{
  // Internal, authenticated actor and exact read scope (tenant/office/subject or
  // aggregate scope). The resolver must not treat either key as a credential.
  actorKey: string;
  scopeKey: string;
  channel: Exclude<AttendanceAccessChannel, 'job'>;
  capability: AttendanceReadCapability;
  projection: AttendanceReadProjection;
}>;

type ReadEvidence = Pick<
  ResolvedAttendanceAccess,
  'mode' | 'modeVersion' | 'resultVersion' | 'actor' | 'target'
> & Readonly<{ selection: AttendanceReadSelection; workerTotal?: unknown; grantVersion?: number }>;

// This is an injected server-side dependency contract, not a DB or HTTP adapter.
// Resolve mode and effective grants from a current, consistent read in the exact
// selection scope. No role-name inference, caller facts, or cached admission.
export type ResolveAttendanceReadEvidence = (
  selection: AttendanceReadSelection,
) => Promise<ReadEvidence | null>;

export type AttendanceReadAccess =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'policy-passes'; projection: 'existing-scope' | 'minimum-totals' }>;

function isPresentKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function sameSelection(left: AttendanceReadSelection | undefined, right: AttendanceReadSelection): boolean {
  return left?.actorKey === right.actorKey && left.scopeKey === right.scopeKey &&
    left.channel === right.channel && left.capability === right.capability && left.projection === right.projection;
}

/**
 * Read-only shared gate for future server callers. Without a wired authority it
 * defaults OFF. A pass permits only the indicated projection through this gate;
 * actual reads still need the existing authenticated scoping/RLS and, for MCP,
 * its own disclosure checks. This helper never returns business data.
 */
export async function checkAttendanceReadAccess(
  requested: AttendanceReadSelection,
  resolveCurrentEvidence?: ResolveAttendanceReadEvidence,
): Promise<AttendanceReadAccess> {
  if (!resolveCurrentEvidence) return { status: 'unavailable' };

  try {
    const { actorKey, scopeKey, channel, capability, projection } = requested;
    if (!isPresentKey(actorKey) || !isPresentKey(scopeKey) || !isAttendanceUserChannel(channel) ||
        !isAttendanceReadCapability(capability) || !isAttendanceReadProjection(projection)) {
      return { status: 'unavailable' };
    }

    // Snapshot requested selectors before awaiting; resolver facts cannot widen
    // the original channel, operation or projection.
    const selection = Object.freeze({ actorKey, scopeKey, channel, capability, projection });
    const resolved = await resolveCurrentEvidence(selection);
    if (!resolved || !sameSelection(resolved.selection, selection)) return { status: 'unavailable' };

    const individual = resolved.workerTotal !== undefined;
    if (individual) {
      const proof = workerReceipt.safeParse(resolved.workerTotal);
      if (!proof.success || capability !== 'view-employer-total' || proof.data.actorId !== actorKey
        || JSON.stringify(proof.data.scope) !== scopeKey || proof.data.grantVersion !== resolved.grantVersion
        || proof.data.resultVersion !== resolved.resultVersion) return { status: 'unavailable' };
    }
    const decision = evaluateAttendanceAccess({
      exactWorkerTotal: individual,
      channel,
      capability,
      projection,
      stage: { phase: 'admit' },
      mode: resolved.mode,
      modeVersion: resolved.modeVersion,
      resultVersion: resolved.resultVersion,
      actor: resolved.actor,
      target: resolved.target,
    });
    return decision.sharedGate === 'passes'
      ? { status: 'policy-passes', projection: decision.projection }
      : { status: 'unavailable' };
  } catch {
    // No internal resolver error, membership state, or source data leaves here.
    return { status: 'unavailable' };
  }
}
