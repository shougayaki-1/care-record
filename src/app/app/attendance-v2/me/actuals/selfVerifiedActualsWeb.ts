import { parseSelfVerifiedActuals, type SelfVerifiedDay } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { compareManualDay, type ManualDailyComparison } from '@/features/attendance-v2/self-actuals/manualDailyComparison';
import { resolveSelfAttendanceMonth, resolveSelfAttendanceSourceDay, type SelfAttendanceMonth } from '../selfAttendanceMonth';

type Workspace = Readonly<{ actorId: string; organizationId: string; sessionId: string }>;
type Admission = Readonly<{ month: string; modeVersion: number; grantVersion: number }>;
type Request = Readonly<{
  p_organization_id: string; p_period_start: string; p_mode_version: number;
  p_grant_version: number; p_work_date?: string;
}>;

export type SelfVerifiedActualsPorts = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<Workspace | null>;
  readAdmission: (organizationId: string, periodStart?: string) => Promise<unknown>;
  readCorrectionNavigation?: (workspace: Workspace, modeVersion: number, day: Extract<SelfVerifiedDay, { state: 'pending' | 'remanded' }>) =>
    Promise<'available' | 'unavailable' | 'scope-changed'>;
  readVisitDutyNavigation?: () => Promise<Readonly<{ workspace: Workspace; ownDate: string | null }> | null>;
  readMonth: (request: Request) => Promise<unknown>;
  readManualDaily?: (request: Omit<Required<Request>, 'p_period_start'>) => Promise<unknown>;
}>;

const sameWorkspace = (left: Workspace, right: Workspace | null) =>
  !!right && left.actorId === right.actorId && left.sessionId === right.sessionId && left.organizationId === right.organizationId;
const sameAdmission = (left: Admission, right: Admission | null) =>
  !!right && right.month === left.month && right.modeVersion === left.modeVersion && right.grantVersion === left.grantVersion;
const validRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function parseAdmission(input: unknown): Admission | null {
  if (!input || typeof input !== 'object' || !('month' in input) || !('modeVersion' in input) || !('grantVersion' in input) ||
      Object.keys(input).length !== 3 || typeof input.month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(input.month) ||
      input.month.length !== 7 || input.month > '9999-11' || !validRevision(input.modeVersion) || !validRevision(input.grantVersion)) return null;
  return { month: input.month, modeVersion: input.modeVersion, grantVersion: input.grantVersion };
}

export async function readSelfVerifiedActualsEntry(
  ports: Pick<SelfVerifiedActualsPorts, 'permitted' | 'readWorkspace' | 'readAdmission'>,
): Promise<boolean> {
  if (!ports.permitted()) return false;
  try {
    const workspace = await ports.readWorkspace();
    if (!workspace?.sessionId || !ports.permitted()) return false;
    const admitted = parseAdmission(await ports.readAdmission(workspace.organizationId));
    return !!admitted && ports.permitted() && sameWorkspace(workspace, await ports.readWorkspace()) && ports.permitted();
  } catch {
    return false;
  }
}

/** Same-month navigation only. Reuse this exact admission for the four
 * existing self-read destinations; never prefetch their personal data. */
export async function readSelfVerifiedMonthEntry(
  month: string,
  ports: Pick<SelfVerifiedActualsPorts, 'permitted' | 'readWorkspace' | 'readAdmission'>,
): Promise<boolean> {
  if (!ports.permitted() || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u.test(month) || month > '9999-11') return false;
  try {
    const workspace = await ports.readWorkspace();
    if (!workspace?.sessionId || !ports.permitted()) return false;
    const first = parseAdmission(await ports.readAdmission(workspace.organizationId, month + '-01'));
    if (!first || first.month !== month || !ports.permitted() ||
        !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return false;
    const latest = parseAdmission(await ports.readAdmission(workspace.organizationId, month + '-01'));
    return sameAdmission(first, latest) && ports.permitted() &&
      sameWorkspace(workspace, await ports.readWorkspace()) && ports.permitted();
  } catch { return false; }
}

// Check only admission for each adjacent month. Callers must recheck the
// selected month's admission and workspace after these independent reads.
export async function readSelfVerifiedAdjacentMonths(
  month: SelfAttendanceMonth, organizationId: string, modeVersion: number,
  ports: Pick<SelfVerifiedActualsPorts, 'permitted' | 'readAdmission'>,
) {
  async function canNavigate(neighbor: string | null) {
    if (!neighbor || neighbor > '9999-11' || !ports.permitted()) return null;
    try {
      const adjacent = parseAdmission(await ports.readAdmission(organizationId, neighbor + '-01'));
      return adjacent?.month === neighbor && adjacent.modeVersion === modeVersion ? neighbor : null;
    } catch {
      return null;
    }
  }
  const [previousMonth, nextMonth] = await Promise.all([canNavigate(month.previousMonth), canNavigate(month.nextMonth)]);
  return { previousMonth, nextMonth };
}

export async function readSelfVerifiedActualsPage(
  search: Readonly<Record<string, string | string[] | undefined>>, now: Date, ports: SelfVerifiedActualsPorts,
) {
  if (!ports.permitted() || Object.keys(search).some(key => key !== 'month' && key !== 'date')) return null;
  const requested = search.month === undefined ? undefined : resolveSelfAttendanceMonth(search.month, now);
  if (requested === null || (requested && requested.month > '9999-11')) return null;
  if (search.date !== undefined && (!requested || !resolveSelfAttendanceSourceDay(search.date, requested.period))) return null;

  try {
    const workspace = await ports.readWorkspace();
    if (!workspace?.sessionId || !ports.permitted()) return null;
    const admitted = parseAdmission(await ports.readAdmission(workspace.organizationId, requested?.period.startDate));
    if (!admitted || (requested && admitted.month !== requested.month) ||
        !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    const month = requested ?? resolveSelfAttendanceMonth(admitted.month, now);
    if (!month) return null;
    const selectedDate = resolveSelfAttendanceSourceDay(search.date, month.period);
    const data = await ports.readMonth({
      p_organization_id: workspace.organizationId,
      p_period_start: month.period.startDate,
      p_mode_version: admitted.modeVersion,
      p_grant_version: admitted.grantVersion,
      ...(selectedDate ? { p_work_date: selectedDate } : {}),
    });
    if (!ports.permitted() || !sameAdmission(admitted, parseAdmission(await ports.readAdmission(workspace.organizationId, month.period.startDate))) ||
        !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    const result = parseSelfVerifiedActuals(data, { month: month.month, ...month.period, selectedDate });
    if (!result) return null;

    // Never fetch a declaration here. The dedicated navigation reader independently
    // admits one exact day, which may differ from the day selected in this month.
    const selected = result.days.find(day => day.date === selectedDate);
    // Only a selected manual submission. Do not turn month navigation
    // into one calculation per day, or an approval into a second total.
    const manual = selected?.state === 'pending' || selected?.state === 'verified-work' ? selected : undefined;
    const dailyRequest = manual && {
      p_organization_id: workspace.organizationId, p_work_date: manual.date,
      p_mode_version: admitted.modeVersion, p_grant_version: admitted.grantVersion,
    };
    const readDaily = async () => dailyRequest && ports.readManualDaily && ports.permitted()
      ? ports.readManualDaily(dailyRequest).catch(() => null) : null;
    const firstDay = await readDaily();
    if (manual && ports.readManualDaily &&
        (!ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted())) return null;
    let visitDutyDate: string | undefined;
    if (selected?.state === 'unknown' && selected.reason === 'visit-only' && ports.readVisitDutyNavigation) {
      const entry = await ports.readVisitDutyNavigation().catch(() => null);
      if (!ports.permitted() || (entry && !sameWorkspace(workspace, entry.workspace))) return null;
      if (entry?.ownDate === selected.date) visitDutyDate = selected.date;
    }
    // The month can include an initial submission with no admitted correction.
    // Check only the selected day, and never project the correction receipt here.
    let correctionDate: string | undefined;
    if ((selected?.state === 'remanded' || selected?.state === 'pending') && ports.readCorrectionNavigation) {
      const entry = await ports.readCorrectionNavigation(workspace, admitted.modeVersion, selected).catch(() => null);
      if (!ports.permitted() || entry === 'scope-changed') return null;
      if (entry === 'available') correctionDate = selected.date;
    }
    const adjacent = await readSelfVerifiedAdjacentMonths(month, workspace.organizationId, admitted.modeVersion, ports);
    let dailyComparison: ManualDailyComparison | null | undefined;
    if (manual && ports.readManualDaily) {
      if (!ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
      dailyComparison = firstDay ? compareManualDay(manual, firstDay, await readDaily()) : null;
    }
    if (!ports.permitted() || !sameAdmission(admitted, parseAdmission(await ports.readAdmission(workspace.organizationId, month.period.startDate))) ||
        !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return { month: { ...month, ...adjacent }, result, visitDutyDate, correctionDate, dailyComparison };
  } catch {
    return null;
  }
}
