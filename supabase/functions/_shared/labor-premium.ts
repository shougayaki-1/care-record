export type LaborPremiumType = {
  id: string;
  name: string;
  is_enabled: boolean;
  rate: number;
  calc_method: 'additive' | 'multiplicative';
  builtin_type: 'night' | 'overtime' | 'custom' | null;
  night_start_hour: number | null;
  night_end_hour: number | null;
  overtime_daily_threshold_hours: number | null;
  overtime_weekly_threshold_hours: number | null;
  variable_working_hours_enabled?: boolean | null;
  variable_overtime_period?: 'week' | 'month' | null;
  variable_overtime_threshold_hours?: number | null;
};

/** Count minutes of [start, end) interval that fall inside a time window.
 *  If nightStartHour > nightEndHour, the window crosses midnight (e.g. 22–5). */
export function getNightMinutes(
  start: Date, end: Date,
  nightStartHour: number, nightEndHour: number
): number {
  let minutes = 0;
  const cur = new Date(start);
  while (cur < end) {
    const h = cur.getHours();
    const inWindow = nightStartHour > nightEndHour
      ? (h >= nightStartHour || h < nightEndHour)
      : (h >= nightStartHour && h < nightEndHour);
    if (inWindow) minutes++;
    cur.setMinutes(cur.getMinutes() + 1);
  }
  return minutes;
}

type Slot = { start: Date; end: Date };

type OvertimeOptions = {
  variableWorkingHoursEnabled?: boolean | null;
  variablePeriod?: 'week' | 'month' | null;
  variableThresholdHours?: number | null;
  allMonthSlots?: Slot[];
};

function sumSlotMinutes(slots: Slot[]): number {
  return slots.reduce((sum, slot) => sum + (slot.end.getTime() - slot.start.getTime()) / 60000, 0);
}

/** Returns total overtime minutes given all slots for the day (and optionally the week). */
export function getOvertimeMinutes(
  slotsForDay: Slot[],
  dailyThresholdHours: number | null,
  weeklyThresholdHours: number | null,
  allWeekSlots?: Slot[],
  options: OvertimeOptions = {}
): number {
  let overtimeMinutes = 0;
  if (
    options.variableWorkingHoursEnabled
    && options.variableThresholdHours != null
    && options.variablePeriod
  ) {
    const periodSlots = options.variablePeriod === 'month'
      ? (options.allMonthSlots ?? [])
      : (allWeekSlots ?? []);
    const periodMin = sumSlotMinutes(periodSlots);
    const thresh = options.variableThresholdHours * 60;
    if (periodMin > thresh) overtimeMinutes = Math.max(overtimeMinutes, periodMin - thresh);
    return Math.round(overtimeMinutes);
  }

  if (dailyThresholdHours != null) {
    const dailyMin = sumSlotMinutes(slotsForDay);
    const thresh = dailyThresholdHours * 60;
    if (dailyMin > thresh) overtimeMinutes = Math.max(overtimeMinutes, dailyMin - thresh);
  }
  if (weeklyThresholdHours != null && allWeekSlots) {
    const weekMin = sumSlotMinutes(allWeekSlots);
    const thresh = weeklyThresholdHours * 60;
    if (weekMin > thresh) overtimeMinutes = Math.max(overtimeMinutes, weekMin - thresh);
  }
  return Math.round(overtimeMinutes);
}

export function calcPremiumMinutesByType(
  type: LaborPremiumType,
  shiftStart: Date, shiftEnd: Date,
  slotsForDay: Slot[],
  allWeekSlots?: Slot[],
  allMonthSlots?: Slot[]
): number {
  if (!type.is_enabled) return 0;
  if (type.builtin_type === 'night' || type.builtin_type === 'custom') {
    if (type.night_start_hour == null || type.night_end_hour == null) return 0;
    return getNightMinutes(shiftStart, shiftEnd, type.night_start_hour, type.night_end_hour);
  }
  if (type.builtin_type === 'overtime') {
    return getOvertimeMinutes(
      slotsForDay,
      type.overtime_daily_threshold_hours,
      type.overtime_weekly_threshold_hours,
      allWeekSlots,
      {
        variableWorkingHoursEnabled: type.variable_working_hours_enabled,
        variablePeriod: type.variable_overtime_period,
        variableThresholdHours: type.variable_overtime_threshold_hours,
        allMonthSlots,
      },
    );
  }
  return 0;
}

function getISOWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/** Aggregate premium minutes per type.id for one planned or actual slot set. */
export function aggregatePremiumMinutes(
  types: LaborPremiumType[],
  shifts: Array<{ start_at: string; end_at: string }>
): Record<string, number> {
  const minuteMs = 60_000;
  const hourMs = 60 * minuteMs;
  // Attribute only the tail that newly crosses a threshold. Previously each
  // slot added the entire day's (or week's or month's) excess again.
  const thresholdTail = (beforeMs: number, slotMs: number, thresholdHours: number | null): number =>
    thresholdHours == null ? 0 : Math.min(slotMs, Math.max(0, beforeMs + slotMs - thresholdHours * hourMs));

  const result: Record<string, number> = {};
  const overtimeByType = new Map<string, Map<string, number>>();
  for (const type of types) result[type.id] = 0;

  const dayElapsed = new Map<string, number>();
  const weekElapsed = new Map<string, number>();
  const monthElapsed = new Map<string, number>();
  const sortedSlots = shifts.map(({ start_at, end_at }) => ({
    start: new Date(start_at),
    end: new Date(end_at),
  })).sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());

  for (const { start, end } of sortedSlots) {
    const isoStart = start.toISOString();
    const dk = isoStart.slice(0, 10);
    const wk = getISOWeekKey(start);
    const mk = isoStart.slice(0, 7);
    const durationMs = end.getTime() - start.getTime();
    if (!Number.isFinite(durationMs) || durationMs <= 0) continue;
    const dayBefore = dayElapsed.get(dk) ?? 0;
    const weekBefore = weekElapsed.get(wk) ?? 0;
    const monthBefore = monthElapsed.get(mk) ?? 0;

    for (const type of types) {
      if (!type.is_enabled) continue;
      if (type.builtin_type !== 'overtime') {
        result[type.id] += calcPremiumMinutesByType(type, start, end, []);
        continue;
      }

      let newOvertimeMs: number;
      let roundingBucket: string;
      if (type.variable_working_hours_enabled && type.variable_overtime_threshold_hours != null && type.variable_overtime_period) {
        const useMonth = type.variable_overtime_period === 'month';
        roundingBucket = useMonth ? `month:${mk}` : `week:${wk}`;
        newOvertimeMs = thresholdTail(
          useMonth ? monthBefore : weekBefore,
          durationMs,
          type.variable_overtime_threshold_hours,
        );
      } else {
        // Both conditions describe suffixes of this slot; their union is the
        // longer suffix, not their sum. Excess in other slots is not re-added.
        const dailyMs = thresholdTail(dayBefore, durationMs, type.overtime_daily_threshold_hours);
        const weeklyMs = thresholdTail(weekBefore, durationMs, type.overtime_weekly_threshold_hours);
        const useWeek = weeklyMs > dailyMs;
        // Keep the suffix intact for rounding, using the period that accounts
        // for all of it. An equal suffix stays in the daily bucket.
        roundingBucket = useWeek ? `week:${wk}` : `day:${dk}`;
        newOvertimeMs = useWeek ? weeklyMs : dailyMs;
      }
      if (newOvertimeMs === 0) continue;
      const periods = overtimeByType.get(type.id) ?? new Map<string, number>();
      periods.set(roundingBucket, (periods.get(roundingBucket) ?? 0) + newOvertimeMs);
      overtimeByType.set(type.id, periods);
    }
    dayElapsed.set(dk, dayBefore + durationMs);
    weekElapsed.set(wk, weekBefore + durationMs);
    monthElapsed.set(mk, monthBefore + durationMs);
  }
  // As before, independently evaluated periods round to the nearest minute.
  // Do not pool seconds from unrelated dates/weeks/months before rounding.
  for (const [id, periods] of overtimeByType) {
    for (const ms of periods.values()) result[id] += Math.round(ms / minuteMs);
  }
  return result;
}
