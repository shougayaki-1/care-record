import { z } from 'zod';

export const unitLabels = { day: '全日', am: '前半休', pm: '後半休', hour: '時間単位' } as const;
const amount = z.int().nonnegative();
const phase = z.enum(['submit', 'approve', 'cancel', 'reject']);
export const summary = z.strictObject({
  label: z.string().trim().min(1).max(48).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u),
  kind: z.enum(['statutory', 'custom']), expires: z.iso.date(), due: z.iso.date().nullable(),
  dayMinutes: z.int().min(2).max(1440), remaining: amount, granted: amount, carried: amount,
  hourly: amount.nullable(), required: amount.nullable(), fullDay: z.boolean(),
  halfBoundary: z.int().min(1).max(1439).nullable(),
});
export type LeaveSummary = z.infer<typeof summary>;
export const leaveView = z.strictObject({
  choices: z.array(summary.extend({ id: z.uuid() })).max(48),
  recovery: z.strictObject({ ticket: z.uuid(), reserved: z.boolean() }).optional(),
  history: z.array(z.strictObject({ ticket: z.uuid(), phase })).max(30),
});
const clockMinute = z.int().min(0).max(1440);
export const review = summary.extend({
  worker: z.string().trim().min(1).max(120), phase, unit: z.enum(['day','am','pm','hour']), start: clockMinute.nullable(), end: clockMinute.nullable(),
  charge: z.int().positive(), scheduled: z.int().positive().max(86400), paid: amount.max(86400),
  current: z.boolean(), reserved: z.boolean().optional(),
});

function timeInput(form: FormData, field: string) {
  const value = form.get(field);
  if (form.getAll(field).length !== 1 || typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value)) return null;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

export function readAmount(form: FormData, choice: LeaveSummary) {
  const unit = form.get('unit');
  if (form.getAll('unit').length !== 1) return null;
  if (unit === 'hour') {
    const from = timeInput(form, 'from');
    const until = timeInput(form, 'until');
    if (from === null || until === null || until <= from || (until - from) % 60 ||
      until - from > Math.min(choice.remaining, choice.hourly ?? 0)) return null;
    return { p_unit: unit, p_from: from, p_until: until };
  }
  if (form.has('from') || form.has('until')) return null;
  if (unit === 'day' && choice.fullDay && choice.remaining >= choice.dayMinutes) return { p_unit: unit };
  if ((unit === 'am' || unit === 'pm') && choice.halfBoundary !== null &&
    choice.remaining >= choice.dayMinutes / 2) return { p_unit: unit };
  return null;
}

export function asTime(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function asDuration(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  return (h ? h + '時間' : '') + (m ? m + '分' : '') + (seconds % 60 ? seconds % 60 + '秒' : '') || '0分';
}

export function asDays(minutes: number, day: number) {
  if ((minutes * 2) % day === 0) return minutes / day + '日';
  const days = Math.floor(minutes / day);
  return (days ? days + '日' : '') + asDuration((minutes % day) * 60);
}
