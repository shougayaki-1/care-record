import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext, type AttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { readAttendanceV2SelfMonthHeads } from '@/features/attendance-v2/actual-source/selfMonthRead';
import { readSelfMonthContinuity } from '@/lib/attendance/recalculation/readSelfMonthContinuity';
import { readSelfAttendanceWorkspace } from '../readSelfAttendanceWorkspace';
import { resolveSelfAttendanceMonth, type SelfAttendanceMonth } from '../selfAttendanceMonth';

export type SelfMonthFreshness = Readonly<{
  month: SelfAttendanceMonth;
  state: 'unchanged' | 'changed' | 'unavailable';
}>;

type SelectedWorkspace = NonNullable<Awaited<ReturnType<typeof readSelfAttendanceWorkspace>>>;

async function admit(workspace: SelectedWorkspace): Promise<AttendanceV2SelfContext | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const context = await readAttendanceV2SelfContext({
    organizationId: workspace.organizationId,
    projection: 'current',
  });
  return context.status === 'available-context' && context.mode === 'formal' && context.projection === 'current'
    && context.actorId === workspace.actorId && context.organizationId === workspace.organizationId
    ? context : null;
}

function sameAdmission(previous: AttendanceV2SelfContext, current: AttendanceV2SelfContext | null): boolean {
  return current !== null
    && previous.actorId === current.actorId && previous.organizationId === current.organizationId
    && previous.staffId === current.staffId && previous.modeVersion === current.modeVersion
    && previous.grantVersion === current.grantVersion;
}

/** Read a status only; never fetch the month payload or return a receipt to the browser. */
export async function readSelfMonthFreshness(
  rawMonth: string | string[] | undefined,
  now: Date,
): Promise<SelfMonthFreshness | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const month = resolveSelfAttendanceMonth(rawMonth, now);
  if (!month) return null;
  try {
    const workspace = await readSelfAttendanceWorkspace();
    if (!workspace) return null;
    const context = await admit(workspace);
    if (!context || !isAttendanceV2RuntimePermitted()) return null;

    const first = await readAttendanceV2SelfMonthHeads(context, month.period);
    const continuity = first.status === 'available'
      ? await readSelfMonthContinuity({ context, period: month.period, previouslyRead: first.facts })
      : null;

    // A held or changing data read cannot say anything about the underlying
    // records until the same authenticated workspace and exact grant are fresh.
    if (continuity?.selfMonthDisplay === 'disabled' || !isAttendanceV2RuntimePermitted()) return null;
    const latestWorkspace = await readSelfAttendanceWorkspace();
    if (!latestWorkspace || latestWorkspace.actorId !== workspace.actorId
      || latestWorkspace.organizationId !== workspace.organizationId) return null;
    if (!sameAdmission(context, await admit(latestWorkspace)) || !isAttendanceV2RuntimePermitted()) return null;

    const state = continuity?.selfMonthDisplay;
    return { month, state: state === 'stale' ? 'changed' : state === 'unchanged' ? 'unchanged' : 'unavailable' };
  } catch {
    return null;
  }
}
