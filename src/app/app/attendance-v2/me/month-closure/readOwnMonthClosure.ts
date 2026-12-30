import 'server-only';

import { z } from 'zod';
import { resolveSelfAttendanceMonth } from '../selfAttendanceMonth';
import { readSelfVerifiedAdjacentMonths, type SelfVerifiedActualsPorts } from '../actuals/selfVerifiedActualsWeb';

const monthKey = z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).refine(value => value <= '9999-11');
const onMonth = z.strictObject({ month: monthKey });
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const admission = z.strictObject({ month: monthKey, modeVersion: version, grantVersion: version });
const recalculation = z.enum(['queued', 'running', 'failed', 'retry', 'candidate', 'incomplete', 'busy', 'conflict', 'changed', 'unknown']);
export type RecalculationStatus = z.infer<typeof recalculation>;
const closure = z.strictObject({ month: monthKey, recalculation: recalculation.optional(), state: z.enum([
  'period-in-progress', 'not-confirmed', 'unavailable', 'retained-unverified', 'reopened', 'current',
]) });

export type OwnMonthClosureState = z.infer<typeof closure>['state'];
type Workspace = NonNullable<Awaited<ReturnType<SelfVerifiedActualsPorts['readWorkspace']>>>;
export type OwnMonthClosurePorts = Pick<SelfVerifiedActualsPorts, 'permitted' | 'readWorkspace' | 'readAdmission'> & Readonly<{
  readDashboardAccess: (workspace: Workspace, modeVersion: number) => Promise<'available' | 'unavailable' | 'scope-changed'>;
  readStatus: (request: Readonly<{
    p_organization_id: string; p_period_start: string; p_mode_version: number; p_grant_version: number;
  }>) => Promise<unknown>;
}>;

const sameWorkspace = (before: Workspace, after: Workspace | null) => !!after
  && after.actorId === before.actorId && after.organizationId === before.organizationId && after.sessionId === before.sessionId;

export async function readOwnMonthClosure(query: unknown, now: Date, ports: OwnMonthClosurePorts) {
  if (!ports.permitted()) return null;
  const rawMonth = onMonth.safeParse(query);
  if (!rawMonth.success) return null;
  const month = resolveSelfAttendanceMonth(rawMonth.data.month, now);
  if (!month) return null;

  try {
    const selected = await ports.readWorkspace();
    if (!selected?.sessionId || !ports.permitted()) return null;
    const workspace = { ...selected };
    const initial = admission.safeParse(await ports.readAdmission(workspace.organizationId, month.period.startDate));
    if (!initial.success || initial.data.month !== month.month || !ports.permitted()
      || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;

    let input: unknown;
    let readFailed = false;
    try {
      input = await ports.readStatus({ p_organization_id: workspace.organizationId, p_period_start: month.period.startDate,
        p_mode_version: initial.data.modeVersion, p_grant_version: initial.data.grantVersion });
    } catch {
      readFailed = true;
    }

    if (!ports.permitted()) return null;
    const adjacent = await readSelfVerifiedAdjacentMonths(month, workspace.organizationId, initial.data.modeVersion, ports);
    if (!ports.permitted()) return null;
    const dashboard = await ports.readDashboardAccess(workspace, initial.data.modeVersion);
    if (dashboard === 'scope-changed' || !ports.permitted()) return null;
    const latest = admission.safeParse(await ports.readAdmission(workspace.organizationId, month.period.startDate));
    if (!latest.success || latest.data.month !== month.month || latest.data.modeVersion !== initial.data.modeVersion
      || latest.data.grantVersion !== initial.data.grantVersion || !ports.permitted()
      || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;

    const result = closure.safeParse(input);
    const state: OwnMonthClosureState = result.success && month.month === result.data.month ? result.data.state : 'unavailable';
    const progress = result.success && state === 'current' ? result.data.recalculation : undefined;
    return { month: { ...month, ...adjacent }, state, progress, readFailed, canReturnToDashboard: dashboard === 'available' };
  } catch {
    return null;
  }
}
