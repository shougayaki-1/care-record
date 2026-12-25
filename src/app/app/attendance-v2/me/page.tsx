import { notFound } from 'next/navigation';
import { readAttendanceV2SelfContext, type AttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfMonthHeads, readAttendanceV2SelfMonthSnapshot } from '@/features/attendance-v2/actual-source/selfMonthRead';
import { createSelfAttendanceRoute } from './createSelfAttendanceRoute';
import { readAttendanceV2SelfActualSourceDay } from '@/features/attendance-v2/actual-source/selfActualSourceDay';
import { readSelfAttendanceActiveWorkspace } from './readSelfAttendanceWorkspace';
import type { CurrentSelfAttendanceScope, SelfAttendancePageReads } from './readSelfAttendancePage';

export const dynamic = 'force-dynamic';

type AvailableContext = Extract<Awaited<ReturnType<typeof readAttendanceV2SelfContext>>, { status: 'available-context' }>;
type MonthFacts = Extract<Awaited<ReturnType<typeof readAttendanceV2SelfMonthHeads>>, { status: 'available' }>['facts'];

function bindingForContext(context: AvailableContext): CurrentSelfAttendanceScope | null {
  if (context.mode !== 'formal' || context.projection !== 'current') return null;
  return {
    scope: { tenantId: context.organizationId, organizationId: context.organizationId, staffId: context.staffId },
    actorId: context.actorId, mode: 'formal', projection: 'current',
    modeVersion: context.modeVersion, grantVersion: context.grantVersion,
  };
}

function bindingForFacts(facts: MonthFacts): CurrentSelfAttendanceScope {
  return {
    scope: facts.scope,
    actorId: facts.actorId, mode: facts.mode, projection: facts.projection,
    modeVersion: facts.modeVersion, grantVersion: facts.grantVersion,
  };
}

function fixedJstMonth(facts: MonthFacts, period: MonthFacts['period']): boolean {
  return facts.period.startDate === period.startDate && facts.period.endDate === period.endDate;
}

/** This gateway is scoped to one server render; no authorization is retained between requests. */
function createSessionReads(): SelfAttendancePageReads {
  let admitted: AttendanceV2SelfContext | null = null;
  let sessionId: string | null = null;
  let workspaceInvalidated = false;

  async function sameWorkspaceSelection(binding: CurrentSelfAttendanceScope) {
    if (workspaceInvalidated) return null;
    const current = await readSelfAttendanceActiveWorkspace().catch(() => null);
    if (!current || current.sessionId !== sessionId || current.actorId !== binding.actorId ||
        current.organizationId !== binding.scope.organizationId || !isAttendanceV2RuntimePermitted()) {
      // A separately admitted navigation probe must not consume a transient
      // workspace change and let an earlier private snapshot become visible.
      workspaceInvalidated = true;
      return null;
    }
    return current;
  }
  return {
    async resolveCurrentSelfScope() {
      admitted = null;
      sessionId = null;
      if (!isAttendanceV2RuntimePermitted()) return null;
      const workspace = await readSelfAttendanceActiveWorkspace();
      if (!workspace) return null;
      const context = await readAttendanceV2SelfContext({ organizationId: workspace.organizationId, projection: 'current' });
      if (context.status !== 'available-context' || context.actorId !== workspace.actorId ||
        context.organizationId !== workspace.organizationId) return null;
      const binding = bindingForContext(context);
      if (!binding || !isAttendanceV2RuntimePermitted()) return null;
      sessionId = workspace.sessionId;
      admitted = {
        organizationId: context.organizationId, actorId: context.actorId, staffId: context.staffId,
        projection: context.projection, mode: context.mode,
        modeVersion: context.modeVersion, grantVersion: context.grantVersion,
      };
      return binding;
    },
    async readScopedPeriod(binding, period) {
      if (!admitted || !isAttendanceV2RuntimePermitted() ||
          admitted.actorId !== binding.actorId || admitted.organizationId !== binding.scope.organizationId ||
          admitted.staffId !== binding.scope.staffId) return null;
      const observed = await readAttendanceV2SelfMonthSnapshot(admitted, period);
      return observed.status === 'available' && fixedJstMonth(observed.facts, period) ? {
        binding: bindingForFacts(observed.facts),
        snapshotVersion: observed.facts.snapshotVersion,
        headVersion: observed.facts.headVersion,
        snapshot: observed.snapshot,
      } : null;
    },
    async readScopedActualSourceDay(binding, workDate) {
      const context = admitted;
      if (!context || !isAttendanceV2RuntimePermitted() ||
        context.actorId !== binding.actorId || context.organizationId !== binding.scope.organizationId ||
        context.staffId !== binding.scope.staffId || context.modeVersion !== binding.modeVersion || context.grantVersion !== binding.grantVersion ||
        !await sameWorkspaceSelection(binding)) return null;
      return readAttendanceV2SelfActualSourceDay(context, workDate);
    },
    async readScopedManualDayEntry(binding, workDate) {
      if (!admitted || !isAttendanceV2RuntimePermitted()) return null;
      const [{ manualOwnEntryPorts }, { readManualOwnEntry }] = await Promise.all([
        import('./manual/manualOwnEntryPorts'), import('./manual/manualOwnEntryWeb'),
      ]);
      const current = await readManualOwnEntry(workDate, {
        ...manualOwnEntryPorts, readWorkspace: () => sameWorkspaceSelection(binding),
      });
      return current.state === 'ready' || current.state === 'submitted' ? current.state : null;
    },
    async recheckCurrentSelfScope(binding) {
      // Do not reset admitted/sessionId on a neutral snapshot failure.
      // Navigation and the original render must remain on one exact session.
      if (!admitted || !await sameWorkspaceSelection(binding)) return null;
      const current = await readAttendanceV2SelfContext({ organizationId: binding.scope.organizationId, projection: 'current' });
      if (current.status !== 'available-context' || !await sameWorkspaceSelection(binding)) return null;
      return bindingForContext(current);
    },
    async readScopedVerifiedMonthEntry(binding, month) {
      if (!admitted || !isAttendanceV2RuntimePermitted()) return false;
      const [{ selfVerifiedActualsPorts }, { readSelfVerifiedMonthEntry }] = await Promise.all([
        import('./actuals/selfVerifiedActualsPorts'), import('./actuals/selfVerifiedActualsWeb'),
      ]);
      // Bind the separate native permission probe to the original render's
      // exact actor, organization and session. No raw navigation receipt leaves.
      return readSelfVerifiedMonthEntry(month, {
        ...selfVerifiedActualsPorts, readWorkspace: () => sameWorkspaceSelection(binding),
      });
    },
    async recheckScopedPeriod(binding, period) {
      const context = admitted;
      if (!context || !isAttendanceV2RuntimePermitted() || !await sameWorkspaceSelection(binding)) return null;
      // The stored workspace preference is a selector only. Re-read the same
      // authenticated session and workspace before observing the live receipt.
      const observed = await readAttendanceV2SelfMonthHeads(context, period);
      return observed.status === 'available' && await sameWorkspaceSelection(binding) ? {
        binding: bindingForFacts(observed.facts),
        period: observed.facts.period,
        snapshotVersion: observed.facts.snapshotVersion,
        headVersion: observed.facts.headVersion,
        currentRevisions: observed.facts.currentRevisions,
      } : null;
    },
  };
}

export default async function SelfAttendancePage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  return createSelfAttendanceRoute(createSessionReads())(props);
}
