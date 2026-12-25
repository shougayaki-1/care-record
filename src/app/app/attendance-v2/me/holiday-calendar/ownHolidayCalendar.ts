import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { calendarDay, calendarDate, calendarInstant, calendarVersion, maskedAdjustmentProjection, rangeDays } from '@/features/attendance-v2/holidays/holidayCalendarContract';
import { resolveSelfAttendanceMonth } from '../selfAttendanceMonth';

export const OWN_HOLIDAY_CALENDAR = '/app/attendance-v2/me/holiday-calendar';
const monthKey = z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u).refine(x => x <= '9999-11');
const workspace = z.strictObject({ actorId: z.uuid(), organizationId: z.uuid(), sessionId: z.uuid() });
const admission = z.strictObject({ month: monthKey, modeVersion: calendarVersion, grantVersion: calendarVersion });
const day = z.strictObject({
  day: calendarDate, version: calendarVersion.nullable(), recordedAt: calendarInstant.nullable(),
  confirmedAt: calendarInstant.nullable(), row: calendarDay.omit({ evidenceRef: true }).nullable(),
  adjustment: maskedAdjustmentProjection.nullable(),
}).refine(x => x.version === null
  ? x.row === null && x.adjustment === null && x.recordedAt === null && x.confirmedAt === null
  : x.row?.day === x.day && x.recordedAt !== null && x.confirmedAt !== null && Date.parse(x.recordedAt) <= Date.parse(x.confirmedAt));
const response = z.strictObject({ month: monthKey, calendarStatus: z.enum(['held','current']), days: z.array(day).min(28).max(31) })
  .refine(r => r.calendarStatus !== 'current' || r.days.every(d => d.version !== null));
export type OwnHolidayCalendarPorts = Readonly<{
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  admission: (org: string, periodStart?: string) => Promise<unknown>;
  read: (q: { organizationId: string; periodStart: string; modeVersion: number; grantVersion: number }) => Promise<unknown>;
}>;
function pin(x: unknown) { return createHash('sha256').update(JSON.stringify(x) ?? '').digest('hex'); }
async function readWorkspace(ports: OwnHolidayCalendarPorts) {
  if (!ports.permitted()) return null;
  const w = workspace.safeParse(await ports.workspace());
  return w.success && ports.permitted() ? w.data : null;
}
async function same(ports: OwnHolidayCalendarPorts, w: unknown) { return pin(await readWorkspace(ports)) === pin(w); }

// Root entry only: a month-scoped native admission, not a full calendar
// download, and no authority inferred from the V1 or schedule menu.
export async function readOwnHolidayCalendarEntry(ports: OwnHolidayCalendarPorts, beforeFinal?: () => Promise<unknown>) {
  try {
    const w = await readWorkspace(ports);
    if (!w) return null;
    const a = admission.safeParse(await ports.admission(w.organizationId));
    if (!a.success || !await same(ports, w)) return null;
    if (beforeFinal) {
      await beforeFinal();
      if (!await same(ports, w)) return null;
    }
    const b = admission.safeParse(await ports.admission(w.organizationId, a.data.month+'-01'));
    return b.success && pin(a.data) === pin(b.data) && await same(ports, w)
      ? { month: b.data.month, workspace: w } : null;
  } catch { return null; }
}

export async function readOwnHolidayCalendar(ports: OwnHolidayCalendarPorts, query: unknown, now = new Date()) {
  try {
    const q = monthKey.optional().safeParse(query);
    if (!q.success) return null;
    const w = await readWorkspace(ports);
    if (!w) return null;
    const requested = q.data;
    const a = admission.safeParse(await ports.admission(w.organizationId, requested ? requested+'-01' : undefined));
    if (!a.success || (requested && a.data.month !== requested) || !await same(ports,w)) return null;
    const scope = { organizationId: w.organizationId, periodStart: a.data.month+'-01',
      modeVersion: a.data.modeVersion, grantVersion: a.data.grantVersion };
    const selected = resolveSelfAttendanceMonth(a.data.month,now);
    if (!selected) return null;
    const until = selected.nextMonth;
    if (!until) return null;
    const dates = rangeDays({ from: selected.period.startDate, until: until+'-01' });
    const first = response.safeParse(await ports.read(scope));
    if (!first.success || first.data.month !== a.data.month || first.data.days.length !== dates.length
      || !first.data.days.every((d,i) => d.day === dates[i]) || !await same(ports,w)) return null;
    const verified = admission.safeParse(await ports.admission(w.organizationId,scope.periodStart));
    if (!verified.success || pin(verified.data) !== pin(a.data) || !await same(ports,w)) return null;
    const second = response.safeParse(await ports.read(scope));
    if (!second.success || pin(first.data) !== pin(second.data) || !await same(ports,w)) return null;
    return { selected, calendarStatus: second.data.calendarStatus, days: second.data.days, workspace: w };
  } catch { return null; }
}
