import { z } from 'zod';

const id = z.uuid();
const pin = z.string().regex(/^[0-9a-f]{64}$/);
const day = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const count = z.int().nonnegative();
const reason = z.string().trim().min(1).max(500);
const optionalReason = z.string().trim().max(500).optional();
const emptyId = z.union([id, z.literal('')]);
const interval = { start: count.max(86399), end: count.positive().max(86400) };
const transaction = { request: id, pin };
const range = { start: day, end: day };
const limited = (v: {start: string; end: string}) => {
  const span = (Date.parse(v.end) - Date.parse(v.start)) / 86_400_000;
  return span > 0 && span <= 62;
};

export const workQuery = z.strictObject({
  ...range, employee: z.boolean(), selected: emptyId, filter: z.string().trim().max(100),
  group: emptyId, page: count.max(100_000),
}).refine(limited);
export type WorkQuery = z.infer<typeof workQuery>;

const eventKind = z.enum(['work', 'break', 'subtract', 'nonwork', 'clock-in', 'clock-out', 'leave', 'external']);
const unit = z.enum(['day', 'am', 'pm', 'hour']);
const decision = z.strictObject({
  verb: z.enum(['approve', 'remand', 'cancel']), eventId: id, reason: optionalReason,
}).refine((v) => v.verb === 'approve' || Boolean(v.reason));
const manual = z.strictObject({
  verb: z.enum(['submit', 'resubmit']), eventId: id.optional(),
  kind: z.enum(['work', 'break', 'subtract']), ...interval, reason, continuityId:id.optional(),
  continuityPin:pin.optional(), separateDuty:z.literal(true).optional(), continueAtMidnight:z.literal(true).optional(),
}).refine(v => v.start < v.end && (v.verb === 'resubmit') === Boolean(v.eventId)
  && (!v.continuityPin && !v.continuityId && !v.separateDuty || v.kind==='work')
  && !(v.separateDuty && (v.continuityPin || v.continuityId))
  && (!v.continueAtMidnight || (v.kind==='work' && v.start===0 && !v.continuityPin && !v.continuityId && !v.separateDuty)));
const leave = z.strictObject({
  verb: z.enum(['submit','resubmit']), eventId: id.optional(), kind: z.literal('leave'),
  leaveId: id, unit, start: interval.start.optional(), end: interval.end.optional(), reason: optionalReason,
}).refine(v => (v.verb === 'resubmit') === Boolean(v.eventId)
  && (v.unit !== 'hour' || (v.start !== undefined && v.end !== undefined && v.start < v.end && (v.end-v.start)%3600 === 0)));
const externalInterval = z.strictObject({
  startSecond: interval.start, endSecond:interval.end, contractOrder:z.enum(['earlier','later','unknown']),
  scheduledStatus:z.enum(['scheduled','unscheduled','unknown']),
}).refine(x=>x.startSecond<x.endSecond);
export type ExternalInterval = z.infer<typeof externalInterval>;
const external = z.strictObject({
  verb:z.enum(['submit','resubmit']),eventId:id.optional(),kind:z.literal('external'),
  intervals:z.array(externalInterval).max(32),reason:optionalReason,
}).refine(x=>x.verb==='submit' ? !x.eventId : Boolean(x.eventId && x.reason));
const eventCommand = z.union([
  decision, manual, leave, external,
  z.strictObject({verb: z.literal('submit'), kind: z.enum(['nonwork','clock-in','clock-out']), reason: optionalReason}),
]);

const breaks = z.array(z.strictObject({ startAt: instant, endAt: instant })).max(32);
const reviewCommand = z.discriminatedUnion('verb', [
  z.strictObject({verb: z.literal('approve'), breaks: breaks.optional()}),
  z.strictObject({verb: z.literal('remand'), reason}),
  z.strictObject({verb: z.literal('resubmit'), startAt: instant, endAt: instant, hours: z.number().positive().max(24), reason}),
]);
const adjustment = z.enum(['predesignated_substitute','retroactive_rest','restore']);
const holidayKind = z.enum(['designation',...adjustment.options]);
const settingsCommand = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('rule'), regime: z.literal('ordinary'), effectiveFrom: day,
    weekStart: count.max(6), weeklyHours: z.union([z.literal(40), z.literal(44)]),
    premiumStart: count.positive().max(28), holiday: z.int().min(-1).max(6),
  }),
  z.strictObject({ kind: z.literal('holiday'), effectiveFrom: day, staffId:id.optional(), statutory: z.boolean(), reason }),
  z.strictObject({kind:z.literal('holiday_pair'),effectiveFrom:day,staffId:id,replacement:day,reason,action:adjustment})
    .refine(c=>c.effectiveFrom!==c.replacement),
  z.strictObject({
    kind:z.literal('limit'),staffId:id,effectiveFrom:day,until:day,
    target:count.positive().max(2678400).optional(),cap:count.max(2678400).optional(),
    rest:count.max(2678400).optional(),run:count.positive().max(31).optional(),off:count.max(31).optional(),
    general:z.boolean(),holdExcess:z.boolean().optional(),
  }).refine(x=>x.effectiveFrom<x.until && Date.parse(x.until)-Date.parse(x.effectiveFrom)<=31*86_400_000
    && (!x.holdExcess || x.general || x.cap!==undefined)
    && (x.general || [x.target,x.cap,x.rest,x.off,x.run].some(n=>n!==undefined))),
  z.strictObject({
    kind: z.literal('grant'), staffId: id, effectiveFrom: day, until: day,
    type: z.enum(['statutory','custom']), label: z.string().trim().min(1).max(48),
    paid: z.boolean(), dayMinutes: count.min(2).max(1440).multipleOf(2),
    minutes: count.positive().max(14_400_000), halfBoundary: count.min(1).max(1439).optional(),
    hourly: count.optional(),
  }).refine(v => v.effectiveFrom < v.until && (v.hourly === undefined || v.hourly <= v.minutes)
    && (v.type !== 'statutory' || (v.paid && v.label === '年次有給休暇'))),
]);
export const workMutation = z.discriminatedUnion('operation', [
  z.strictObject({ ...transaction, operation: z.literal('event'), staff: id, date: day,
    employee: z.boolean(), command: eventCommand }),
  z.strictObject({ ...transaction, operation: z.literal('internal'), staff: id, record: id, command: reviewCommand }),
  z.strictObject({ ...transaction, operation: z.literal('claim'), staff:id, date:day, report:id,
    billed:count.max(86400), burden:count.max(86400), reason:z.string().trim().max(240),
  }).refine(v=>(v.burden>0)===Boolean(v.reason)),
  z.strictObject({ ...transaction, operation: z.literal('settings'), command: settingsCommand }),
  z.strictObject({ ...transaction, operation: z.literal('close'), staff: id, ...range, prior: emptyId,
    reason: z.string().trim().max(500) }).refine(v => limited(v) && (!v.prior || Boolean(v.reason))),
]);
export type WorkMutation = z.infer<typeof workMutation>;
export type EventCommand = z.infer<typeof eventCommand>;
export type InternalCommand = z.infer<typeof reviewCommand>;
export type SettingCommand = z.infer<typeof settingsCommand>;
export const workReceipt = z.object({
  status: z.enum(['applied','already','held','stale']), id: id.optional(), state: z.string().optional(),
  reason: z.string().optional(), creditedSeconds: count.optional(), nextPin:pin.optional(),
});
export type WorkReceipt = z.infer<typeof workReceipt>;

const internal = z.object({
  id, staffId: id, name: z.string(), pin, startAt: instant, endAt: instant, hours: z.number(),
  status: z.enum(['pending','approved','remanded']), review: z.boolean(), resubmit: z.boolean(),
  history: z.array(z.object({
    at: instant, verb: z.enum(['approve','remand','resubmit']), reason: z.string().nullable(),
    beforeStart: instant, beforeEnd: instant, beforeHours: z.number(), breakSeconds: count,
  })),
});
export const internalRows = z.array(internal);
export type InternalReview = z.infer<typeof internal>;
const source = z.object({
  claim: z.object({state:z.enum(['unlinked','pending','conflict','matched','excluded','stale']),
    billed:count.nullable().optional(), burden:count.nullable().optional(), reason:z.string().nullable().optional()}).nullable(),
  kind: z.enum(['visit','internal']), state: z.enum(['approved','pending','remanded','conflict']),
  start: z.int().nullable(), end: z.int().nullable(), origin: day.nullable(), continued: z.boolean().nullable(),
  continues: z.boolean().nullable(), revision: z.string(), breaks: count, recordId: id.nullable(), clientId: id.nullable(),
});
const event = z.object({
  id, previous: id.nullable(), kind: eventKind, state: z.enum(['pending','confirmed','remanded','cancelled']),
  actor: z.string().nullable(), at: instant, reason: z.string().nullable(), start: count.nullable(), end: count.nullable(),
  external:z.array(externalInterval).nullable().optional(),continuityId:id.nullable().optional(),continued:z.boolean().optional(),
  nonworkCorrection:z.boolean().optional(),
  seconds: count, mine: z.boolean(), active: z.boolean(), unit: unit.nullable(), leaveId: id.nullable(), minutes: count.nullable(),
});
const lot = z.object({
  id, label: z.string(), paid: z.boolean(), valid_from: day, expires: day, day_minutes: count,
  full_day: z.boolean().nullable(), half_boundary: count.nullable(), remaining: z.int(), hourly: z.int().nullable(),
  required: count.nullable(), due: day.nullable(),
});
const pair = z.tuple([count,count]);
const workDay = z.object({
  workDate: day, status: z.enum(['ready','held','excluded']), reason: z.string().nullable(),
  workedSeconds: count.nullable(), plannedSeconds: count.optional(), nonwork: z.boolean().optional(),
  holidayKind:holidayKind.nullable().optional(),pairedDate:day.nullable().optional(),originalSide:z.boolean().nullable().optional(),
  holiday: z.boolean().nullable().optional(), paidLeaveSeconds: count.optional(), fullLeave: z.boolean().optional(),
  previousDuty:id.nullable().optional(), previousDutyPin:pin.nullable().optional(), continuationUntil:count.optional(),
  allowMidnight:z.boolean().optional(),
  pin: pin.optional(), pending: z.array(id).default([]), sources: z.array(source).default([]),
  history: z.array(event).default([]), lots: z.array(lot).default([]),
  visitSeconds: count.optional(), internalSeconds: count.optional(), supplementSeconds: count.optional(),
  restSeconds: count.optional(), interruptedBreaks: z.array(pair).optional(),
  intervals: z.array(pair).default([]), plans: z.array(pair).default([]),
  cancelledPlans: z.array(pair).optional(),
  scheduleHistory: z.array(z.object({
    at: instant, sameDay: z.boolean(), event: z.enum(['assigned','changed','removed','cancelled','restored']),
    before: z.array(pair), after: z.array(pair),
  })).optional(),
  confirmedPlans: z.array(z.object({
    at: instant, version: count.positive(), kind: z.enum(['scheduled','cancelled','no-schedule']),
    intervals: z.array(pair),
  })).optional(),
});
const totals = {
  officeOnly:z.boolean(), overtimeSeconds: count.nullable(), over60Seconds: count.nullable(),
  nightSeconds: count, holidaySeconds: count, paidLeaveSeconds: count,
};
const closedPeriod = z.object({
  ...totals, id, version: count.positive(), at: instant, actor: z.string().nullable(), reason: z.string().nullable(),
  current: z.boolean(), workedSeconds: count, previousSeconds: count.nullable(),
  changes: z.array(z.object({workDate: day, before: count, after: count})),
});
const period = z.object({
  ...totals, status: z.enum(['ready','held']), reason: z.string().nullable(), checkDate: day.nullable(), pin,
  workedSeconds: count.nullable(), dailySeconds: count.nullable(), additionalWeeklySeconds: count.nullable(), history: z.array(closedPeriod),
});
const limit = z.object({
  start:day,end:day,target:count.nullable(),cap:count.nullable(),actual:count,planned:count,off:count,
  run:count,rest:count.nullable(),missing:count,missingPlan:count,
  reached:count.nullable().optional(),holdExcess:z.boolean().optional(),
  alerts:z.array(z.enum(['actual','forecast','rest','run','off','cap','planned_cap'])),incomplete:z.boolean(),
});
const member = z.object({
  limits:z.array(limit).default([]),
  id, name: z.string(), mine: z.boolean(), group: z.string().nullable(), manage: z.boolean(), review: z.boolean(),
  from: day.nullable(), until: day.nullable(), days: z.array(workDay), period: period.nullable(),
  punch: z.enum(['clock-in','clock-out']).nullable(),
});
export const workPage = z.object({
  enabled: z.boolean(), manualApproval: z.boolean(), canConfigure: z.boolean(), count,
  groups: z.array(z.object({id,name:z.string()})), staff: z.array(member),
});
export type WorkPage = z.infer<typeof workPage>;
export type WorkStaff = z.infer<typeof member>;
export type WorkDay = z.infer<typeof workDay>;
export type WorkEvent = z.infer<typeof event>;
export type WorkPeriod = z.infer<typeof period>;

export const workSettings = z.object({
  pin,
  rules: z.array(z.object({effectiveFrom: day, weekStart: count, weeklyHours: count, premiumStart: count,
    holiday: z.int(), at: instant})),
  holidays: z.array(z.object({workDate:day, statutory:z.boolean(), reason:z.string(), at:instant,
    staffId:id.nullable(),name:z.string().nullable(),kind:holidayKind,pairedDate:day.nullable(),originalSide:z.boolean().nullable(),
  })),
  staff: z.array(z.object({id,name:z.string()})),
  limits:z.array(z.object({
    staffId:id,name:z.string(),startsOn:day,until:day,target:count.nullable(),cap:count.nullable(),
    rest:count.nullable(),run:count.nullable(),off:count.nullable(),general:z.boolean(),holdExcess:z.boolean().optional(),at:instant,
  })).default([]),
  grants: z.array(z.object({name:z.string(), label:z.string(), paid:z.boolean(), startsOn:day, until:day,
    minutes:count, at:instant})),
});
export type WorkSettings = z.infer<typeof workSettings>;
