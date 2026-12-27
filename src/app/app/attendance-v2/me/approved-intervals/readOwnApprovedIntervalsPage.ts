import 'server-only';

import { canCorrectApprovedDay } from '../../manualRevisionServer';
import { z } from 'zod';
import { projectOwnApprovedIntervals } from '@/features/attendance-v2/self-actuals/ownApprovedIntervals';
import type { SelfVerifiedActualsPorts } from '../actuals/selfVerifiedActualsWeb';
import { resolveSelfAttendanceMonth, resolveSelfAttendanceSourceDay } from '../selfAttendanceMonth';

const monthKey = z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).refine(value => value <= '9999-11');
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const querySchema = z.strictObject({ month: monthKey, date: z.iso.date() });
const admission = z.strictObject({ month: monthKey, modeVersion: version, grantVersion: version });

export type OwnApprovedIntervalsPorts = Pick<SelfVerifiedActualsPorts, 'permitted' | 'readWorkspace' | 'readAdmission'> & Readonly<{
  readDay: (request: Readonly<{
    p_organization_id: string; p_work_date: string; p_mode_version: number; p_grant_version: number;
  }>) => Promise<unknown>;
}>;

type Workspace = NonNullable<Awaited<ReturnType<OwnApprovedIntervalsPorts['readWorkspace']>>>;
const sameWorkspace = (before: Workspace, after: Workspace | null) => !!after
  && after.actorId === before.actorId && after.organizationId === before.organizationId && after.sessionId === before.sessionId;

export async function readOwnApprovedIntervalsPage(raw: unknown, now: Date, ports: OwnApprovedIntervalsPorts) {
  if (!ports.permitted()) return null;
  const query = querySchema.safeParse(raw);
  if (!query.success) return null;
  const month = resolveSelfAttendanceMonth(query.data.month, now);
  if (!month) return null;
  const date = resolveSelfAttendanceSourceDay(query.data.date, month.period);
  if (!date) return null;

  try {
    const selected = await ports.readWorkspace();
    if (!selected?.sessionId || !ports.permitted()) return null;
    const workspace = { ...selected };
    const initial = admission.safeParse(await ports.readAdmission(workspace.organizationId, month.period.startDate));
    if (!initial.success || initial.data.month !== month.month || !ports.permitted()
      || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;

    let input: unknown;
    try {
      input = await ports.readDay({ p_organization_id: workspace.organizationId, p_work_date: date,
        p_mode_version: initial.data.modeVersion, p_grant_version: initial.data.grantVersion });
    } catch { /* Do not show old or inferred intervals when the read fails. */ }

    if (!ports.permitted()) return null;
    const view = projectOwnApprovedIntervals(input, date);
    const canCorrect = view.state === 'approved' &&
      await canCorrectApprovedDay(workspace, date, initial.data.modeVersion, view);
    if (!ports.permitted()) return null;
    const latest = admission.safeParse(await ports.readAdmission(workspace.organizationId, month.period.startDate));
    if (!latest.success || latest.data.month !== month.month || latest.data.modeVersion !== initial.data.modeVersion
      || latest.data.grantVersion !== initial.data.grantVersion || !ports.permitted()
      || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return { month: month.month, date, view, canCorrect };
  } catch {
    return null;
  }
}
