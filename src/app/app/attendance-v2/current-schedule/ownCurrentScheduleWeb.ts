import { readOwnConfirmedSchedule, type OwnConfirmedSchedulePorts } from '../me/confirmed-schedule/ownConfirmedSchedule';
import { parseOwnCurrentSchedule, parseOwnScheduleAdmission, type ScheduleAdmission } from '@/features/attendance-v2/schedule/ownCurrentSchedule';
import { resolveSelfAttendanceMonth } from '../me/selfAttendanceMonth';

type Workspace = Readonly<{ actorId: string; organizationId: string; sessionId: string }>;
type Request = Readonly<{
  p_organization_id: string; p_period_start: string; p_mode_version: number; p_grant_version: number;
}>;

export type OwnCurrentSchedulePorts = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<Workspace | null>;
  readAdmission: (organizationId: string, periodStart?: string) => Promise<unknown>;
  readCurrentPlan: (selection: Request) => Promise<unknown>;
}>;

const sameWorkspace = (left: Workspace, right: Workspace | null) =>
  !!right && left.actorId === right.actorId && left.sessionId === right.sessionId && left.organizationId === right.organizationId;
const sameAdmission = (left: ScheduleAdmission, right: ScheduleAdmission | null) =>
  !!right && right.month === left.month && right.modeVersion === left.modeVersion && right.grantVersion === left.grantVersion;

export async function readOwnCurrentSchedulePage(
  search: Readonly<Record<string, string | string[] | undefined>>, now: Date, ports: OwnCurrentSchedulePorts,
  comparison?: Readonly<{ day: string; ports: OwnConfirmedSchedulePorts }>,
) {
  if (!ports.permitted() || Object.keys(search).some(key => key !== 'month')) return null;
  const requested = search.month === undefined ? undefined : resolveSelfAttendanceMonth(search.month, now);
  if (requested === null || (requested && requested.month > '9999-11')) return null;
  try {
    const workspace = await ports.readWorkspace();
    if (!workspace?.sessionId || !ports.permitted()) return null;
    const admitted = parseOwnScheduleAdmission(await ports.readAdmission(workspace.organizationId, requested?.period.startDate));
    if (!admitted || (requested && admitted.month !== requested.month)
      || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    const month = requested ?? resolveSelfAttendanceMonth(admitted.month, now);
    if (!month) return null;
    const selection = {
      p_organization_id: workspace.organizationId, p_period_start: month.period.startDate,
      p_mode_version: admitted.modeVersion, p_grant_version: admitted.grantVersion,
    };
    const view = parseOwnCurrentSchedule(await ports.readCurrentPlan(selection), month.month);
    if (!view || !ports.permitted()) return null;

    // Each navigation link needs its own exact-month grant. Do not query
    // neighboring schedule records or return their existence/counts.
    const candidate = async (adjacent: string | null) => {
      if (!adjacent || adjacent > '9999-11' || !ports.permitted()) return null;
      try {
        const scope = parseOwnScheduleAdmission(await ports.readAdmission(workspace.organizationId, adjacent + '-01'));
        return scope?.month === adjacent && scope.modeVersion === admitted.modeVersion ? adjacent : null;
      } catch {
        return null;
      }
    };
    const [previousMonth, nextMonth] = await Promise.all([candidate(month.previousMonth), candidate(month.nextMonth)]);
    // Only an explicit daily view may join the separately authorized publication.
    // Do not expose another day's plan or substitute a missing publication with zero.
    const confirmed = comparison && requested && comparison.day.startsWith(month.month + '-') &&
      view.status === 'visible-current-plan' && ports.permitted()
      ? await readOwnConfirmedSchedule(comparison.ports, month.month, { workspace, admission: admitted })
      : undefined;
    if (confirmed) {
      if (!ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
      const current = parseOwnCurrentSchedule(await ports.readCurrentPlan(selection), month.month);
      if (!current || JSON.stringify(current) !== JSON.stringify(view)) return null;
    }
    if (!ports.permitted() || !sameAdmission(admitted, parseOwnScheduleAdmission(
      await ports.readAdmission(workspace.organizationId, month.period.startDate)))
      || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return { month: { ...month, previousMonth, nextMonth }, view,
      publication: confirmed ? confirmed.dates.find(row => row.day === comparison?.day) ?? null : undefined };
  } catch {
    return null;
  }
}
