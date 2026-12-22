import { notFound } from 'next/navigation';
import { readAttendanceV2SelfContext, type AttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfMonthHeads, readAttendanceV2SelfMonthSnapshot } from '@/features/attendance-v2/actual-source/selfMonthRead';
import { createSelfAttendanceRoute } from './createSelfAttendanceRoute';
import { readSelfAttendanceWorkspace } from './readSelfAttendanceWorkspace';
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
  return {
    async resolveCurrentSelfScope() {
      admitted = null;
      if (!isAttendanceV2RuntimePermitted()) return null;
      const workspace = await readSelfAttendanceWorkspace();
      if (!workspace) return null;
      const context = await readAttendanceV2SelfContext({ organizationId: workspace.organizationId, projection: 'current' });
      if (context.status !== 'available-context' || context.actorId !== workspace.actorId ||
        context.organizationId !== workspace.organizationId) return null;
      const binding = bindingForContext(context);
      if (!binding) return null;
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
    async recheckScopedPeriod(binding, period) {
      const context = admitted;
      if (!context || !isAttendanceV2RuntimePermitted()) return null;
      // The stored workspace preference is a selector only. Re-read it so the
      // response cannot outlive a session or workspace change in this request.
      const current = await readSelfAttendanceWorkspace();
      if (!current || current.actorId !== binding.actorId || current.organizationId !== binding.scope.organizationId) return null;
      const observed = await readAttendanceV2SelfMonthHeads(context, period);
      return observed.status === 'available' ? {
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
