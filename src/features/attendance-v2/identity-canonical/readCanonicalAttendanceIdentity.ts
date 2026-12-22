import 'server-only';

import { z } from 'zod';
import { jstCivilDate } from './formerAccess';
import {
  identityScopeSchema,
  sameCanonicalIdentity,
  validateCanonicalIdentityReceipt,
  type CanonicalIdentityReceipt,
  type CanonicalIdentityResult,
  type CanonicalIdentityScope,
} from './model';

type CurrentSession = Readonly<{ actorId: string; sessionVersion: number; channel: 'web' }>;
export type CanonicalIdentityDependencies = Readonly<{
  isEnabled(): boolean;
  // Existing authenticated session read plus current session liveness. Caller
  // parameters, workspace preference and cookie presence are not credentials.
  currentSession(): Promise<CurrentSession | null>;
  // A future internal scope-authorized RPC/transaction, not an auth substitute.
  readScopedIdentity(scope: CanonicalIdentityScope, session: CurrentSession): Promise<unknown>;
  now(): Date;
}>;

const noIdentity = { status: 'unavailable' } as const;
function enabled(deps: CanonicalIdentityDependencies): boolean {
  return deps.isEnabled() === true;
}
function sessionIsUsable(session: CurrentSession | null): session is CurrentSession {
  return session !== null && z.uuid().safeParse(session.actorId).success &&
    Number.isSafeInteger(session.sessionVersion) && session.sessionVersion > 0 && session.channel === 'web';
}

/** Server-only entry point; suppress changed identity before returning to a caller. */
export async function readCanonicalAttendanceIdentity(
  input: unknown,
  deps: CanonicalIdentityDependencies,
): Promise<CanonicalIdentityResult> {
  try {
    if (!enabled(deps)) return noIdentity;
    const parsed = identityScopeSchema.safeParse(input);
    if (!parsed.success) return noIdentity;
    const scope = Object.freeze({ ...parsed.data });
    const sessionResult = await deps.currentSession();
    if (!enabled(deps) || !sessionIsUsable(sessionResult)) return noIdentity;
    const session = Object.freeze({ ...sessionResult });
    const authorizationDate = jstCivilDate(deps.now());
    if (!authorizationDate) return noIdentity;
    const first = validateCanonicalIdentityReceipt(
      await deps.readScopedIdentity(scope, session), scope, session.actorId, authorizationDate,
    );
    if (!enabled(deps) || first.status !== 'available') return noIdentity;
    const freshSession = await deps.currentSession();
    if (!enabled(deps) || !sessionIsUsable(freshSession) ||
      freshSession.actorId !== session.actorId || freshSession.sessionVersion !== session.sessionVersion) return noIdentity;
    const last = validateCanonicalIdentityReceipt(
      await deps.readScopedIdentity(scope, session), scope, session.actorId, authorizationDate,
    );
    if (!enabled(deps) || last.status !== 'available' || !sameCanonicalIdentity(first.receipt, last.receipt)) return noIdentity;
    const finalSession = await deps.currentSession();
    return enabled(deps) && sessionIsUsable(finalSession) &&
      finalSession.actorId === session.actorId && finalSession.sessionVersion === session.sessionVersion &&
      jstCivilDate(deps.now()) === authorizationDate ? last : noIdentity;
  } catch {
    return noIdentity;
  }
}

export type IdentityReassignmentImpact = Readonly<{
  scope: CanonicalIdentityScope;
  affectedFrom: string;
  affectedUntilExclusive: string;
  steps: readonly ['resolve-identity', 'review-approval', 'review-output', 'recalculate-dependencies'];
}>;

/**
 * Plan only, not authority, a job runner, or an adjustment. Old and new proofs
 * are independently supplied by a trusted reader; prior actor/history are untouched.
 */
export function planIdentityReassignmentImpact(
  previous: CanonicalIdentityReceipt,
  proposed: CanonicalIdentityReceipt,
  from: string,
  untilExclusive: string,
): readonly IdentityReassignmentImpact[] {
  if (!z.iso.date().safeParse(from).success || !z.iso.date().safeParse(untilExclusive).success ||
    from >= untilExclusive) return [];
  const impacts: IdentityReassignmentImpact[] = [];
  for (const receipt of [previous, proposed]) {
    if (receipt.scope.date < from || receipt.scope.date >= untilExclusive) return [];
    const alreadyQueued = impacts.some(({ scope }) => scope.organizationId === receipt.scope.organizationId &&
      scope.employerId === receipt.scope.employerId && scope.staffId === receipt.scope.staffId &&
      scope.assignmentId === receipt.scope.assignmentId &&
      scope.employmentContractId === receipt.scope.employmentContractId &&
      scope.payrollContractId === receipt.scope.payrollContractId);
    if (!alreadyQueued) impacts.push({
      scope: { ...receipt.scope }, affectedFrom: from, affectedUntilExclusive: untilExclusive,
      steps: ['resolve-identity', 'review-approval', 'review-output', 'recalculate-dependencies'],
    });
  }
  return impacts;
}
