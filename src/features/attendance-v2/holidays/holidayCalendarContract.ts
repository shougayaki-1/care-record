import { z } from 'zod';

export const calendarDate = z.iso.date().refine(x => x.length === 10 && x >= '1000-01-01' && x <= '9999-12-31');
const dayMillis = 86_400_000;
export const calendarRange = z.strictObject({ from: calendarDate, until: calendarDate }).refine(r => {
  const n = (Date.parse(r.until) - Date.parse(r.from)) / dayMillis;
  return Number.isInteger(n) && n >= 1 && n <= 366;
});
export type CalendarRange = z.output<typeof calendarRange>;
export function rangeDays(range: CalendarRange): string[] {
  const parsed = calendarRange.safeParse(range);
  if (!parsed.success) return [];
  const start = Date.parse(parsed.data.from), end = Date.parse(parsed.data.until);
  return Array.from({ length: (end - start) / dayMillis }, (_, i) => new Date(start + i * dayMillis).toISOString().slice(0, 10));
}
export const calendarEvidence = z.string().min(1).max(120).refine(x =>
  x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
export const calendarBasis = z.enum(['fixed_weekday', 'shift_designation', 'rule_designation']);
export const calendarFlags = ['statutoryHoliday', 'scheduledHoliday', 'publicHoliday', 'officeHoliday', 'specialPremiumDay'] as const;
export const calendarDay = z.strictObject({
  day: calendarDate, basis: calendarBasis, evidenceRef: calendarEvidence,
  statutoryHoliday: z.boolean(), scheduledHoliday: z.boolean(), publicHoliday: z.boolean(), officeHoliday: z.boolean(), specialPremiumDay: z.boolean(),
});
export type CalendarDay = z.output<typeof calendarDay>;
export const calendarAdjustment = z.strictObject({
  kind: z.enum(['predesignated_substitute', 'retroactive_rest']),
  originalDay: calendarDate, replacementDay: calendarDate, evidenceRef: calendarEvidence,
});
export type CalendarAdjustment = z.output<typeof calendarAdjustment>;
export const calendarReason = z.string().min(1).max(500).refine(x => x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));

export const calendarInput = z.strictObject({
  range: calendarRange, days: z.array(calendarDay).min(1).max(366),
  adjustments: z.array(calendarAdjustment).max(183), reason: calendarReason,
}).superRefine((value, ctx) => {
  const expected = rangeDays(value.range);
  if (expected.length !== value.days.length || value.days.some((d, i) => d.day !== expected[i])) {
    ctx.addIssue({ code: 'custom', message: '全日の区分と根拠が必要です。' });
    return;
  }
  const dates = new Set<string>(), evidence = new Set<string>();
  const dayMap = new Map(value.days.map(d => [d.day, d]));
  for (const adj of value.adjustments) {
    const original = dayMap.get(adj.originalDay), replacement = dayMap.get(adj.replacementDay);
    if (!original || !replacement || adj.originalDay === adj.replacementDay
      || dates.has(adj.originalDay) || dates.has(adj.replacementDay) || evidence.has(adj.evidenceRef)
      || !original.statutoryHoliday || (adj.kind === 'predesignated_substitute'
        ? replacement.statutoryHoliday || replacement.scheduledHoliday : adj.replacementDay <= adj.originalDay)) {
      ctx.addIssue({ code: 'custom', message: '振替・代休の双方の日付、根拠、重複を確認してください。' });
      return;
    }
    dates.add(adj.originalDay); dates.add(adj.replacementDay); evidence.add(adj.evidenceRef);
  }
});
export const calendarInstant = z.iso.datetime({ offset: true });
export const calendarVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const adjustmentProjection = calendarAdjustment.extend({ decidedAt: calendarInstant, role: z.enum(['original', 'replacement']) });
export const maskedAdjustmentProjection = z.strictObject({
  kind: calendarAdjustment.shape.kind, decidedAt: calendarInstant, role: z.enum(['original', 'replacement']),
});
export const scopedAdjustmentProjection = z.union([adjustmentProjection, maskedAdjustmentProjection]);
export const calendarHead = z.strictObject({
  day: calendarDate, version: calendarVersion.nullable(), recordedAt: calendarInstant.nullable(), confirmedAt: calendarInstant.nullable(),
  row: calendarDay.nullable(), adjustment: scopedAdjustmentProjection.nullable(),
}).refine(x => x.version === null
  ? x.row === null && x.adjustment === null && x.recordedAt === null && x.confirmedAt === null
  : x.row?.day === x.day && x.recordedAt !== null && x.confirmedAt !== null
    && Date.parse(x.recordedAt) <= Date.parse(x.confirmedAt)
    && (!x.adjustment || !('originalDay' in x.adjustment) || (x.adjustment.role === 'original' ? x.adjustment.originalDay : x.adjustment.replacementDay) === x.day));
export type CalendarHead = z.output<typeof calendarHead>;

export function confirmedStatutory(row: Pick<CalendarDay, 'statutoryHoliday'>, adjustment: null | Pick<z.output<typeof adjustmentProjection>, 'kind'|'role'>) {
  return adjustment?.kind === 'predesignated_substitute' ? adjustment.role === 'replacement' : row.statutoryHoliday;
}
