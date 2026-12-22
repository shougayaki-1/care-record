// #294: immutable scheduled work only. This ledger cannot create or approve actual work.
// The future adapter must supply trusted publication time/provenance and persist changes atomically.
type MinuteInterval = Readonly<{ startMinute: number; endMinute: number }>;
type ShiftPlan = MinuteInterval & Readonly<{ workerId: string; breaks: readonly MinuteInterval[] }>;
type ScheduleSource = Readonly<{
  mode: 'fixed' | 'weekday' | 'pattern' | 'individual';
  sourceRevision: string;
  settingsRevision: string;
}> & (Readonly<{ regime: 'ordinary' }> | Readonly<{
  regime: 'monthly_variable';
  advanceDesignationRef: string | null;
}>);
type InitialSchedule = Readonly<{
  shiftId: string;
  revision: string;
  publishedAtMinute: number;
  source: ScheduleSource;
  plan: ShiftPlan;
}>;
type PlanSnapshot = ShiftPlan & Readonly<{ minutes: number }>;
type CurrentVersion = Readonly<{ revision: string; plan: PlanSnapshot | null }>;
type RecordedChange = Readonly<{
  kind: Change['kind'];
  reason: string;
  recordedAtMinute: number;
  effectiveDateJst: string;
  timing: 'before_shift_day' | 'same_shift_day';
  before: CurrentVersion;
  after: CurrentVersion;
  plannedMinuteDelta: number;
}>;
export type FinalizedScheduleLedger = Readonly<{
  shiftId: string;
  effectiveDateJst: string;
  original: Readonly<{
    revision: string; publishedAtMinute: number; source: ScheduleSource; plan: PlanSnapshot;
  }>;
  current: CurrentVersion;
  changes: readonly RecordedChange[];
}>;
type Change = Readonly<{
  shiftId: string;
  expectedRevision: string;
  revision: string;
  recordedAtMinute: number;
  reason: string;
}> & (Readonly<{ kind: 'reassign'; workerId: string }>
  | Readonly<{ kind: 'cancel' }>
  | Readonly<{ kind: 'adjust_time'; startMinute: number; endMinute: number; breaks: readonly MinuteInterval[] }>);
type ChangeResult =
  | Readonly<{ status: 'appended'; ledger: FinalizedScheduleLedger }>
  | Readonly<{ status: 'conflict' | 'invalid' | 'separate_review_required'; ledger: FinalizedScheduleLedger }>;

const MINUTES_PER_DAY = 1_440;
const JST_OFFSET_MINUTES = 540;
const DATE_LIMIT_MINUTES = 144_000_000_000 - MINUTES_PER_DAY;

function isMinute(value: number): boolean {
  return Number.isSafeInteger(value) && Math.abs(value) <= DATE_LIMIT_MINUTES;
}

function jstDay(minute: number): number {
  return Math.floor((minute + JST_OFFSET_MINUTES) / MINUTES_PER_DAY);
}

function snapshot(plan: ShiftPlan): PlanSnapshot | null {
  if (!plan.workerId.trim() || !isMinute(plan.startMinute) || !isMinute(plan.endMinute) || plan.startMinute >= plan.endMinute) {
    return null;
  }
  const breaks: MinuteInterval[] = [];
  for (const interval of plan.breaks) {
    if (!isMinute(interval.startMinute) || !isMinute(interval.endMinute) || interval.startMinute < plan.startMinute
      || interval.endMinute > plan.endMinute || interval.startMinute >= interval.endMinute) return null;
    breaks.push(Object.freeze({ startMinute: interval.startMinute, endMinute: interval.endMinute }));
  }
  breaks.sort((a, b) => a.startMinute - b.startMinute);
  let priorEnd = plan.startMinute;
  let breakMinutes = 0;
  for (const { startMinute, endMinute } of breaks) {
    if (startMinute < priorEnd) return null;
    priorEnd = endMinute;
    breakMinutes += endMinute - startMinute;
  }
  const minutes = plan.endMinute - plan.startMinute - breakMinutes;
  if (minutes <= 0) return null;
  return Object.freeze({
    workerId: plan.workerId, startMinute: plan.startMinute, endMinute: plan.endMinute,
    breaks: Object.freeze(breaks), minutes,
  });
}

export function finalizeScheduledShift(input: InitialSchedule):
  | Readonly<{ status: 'finalized'; ledger: FinalizedScheduleLedger }>
  | Readonly<{ status: 'invalid' | 'missing_advance_designation' }> {
  const plan = snapshot(input.plan);
  const { source } = input;
  if (!plan || !input.shiftId.trim() || !input.revision.trim() || !isMinute(input.publishedAtMinute)
    || !source.sourceRevision.trim() || !source.settingsRevision.trim()
    || !['fixed', 'weekday', 'pattern', 'individual'].includes(source.mode)
    || (source.regime !== 'ordinary' && source.regime !== 'monthly_variable')) return { status: 'invalid' };
  // A missing or belated designation does not fall back to the ordinary regimen.
  if (source.regime === 'monthly_variable'
    && (!source.advanceDesignationRef?.trim() || input.publishedAtMinute >= plan.startMinute)) {
    return { status: 'missing_advance_designation' };
  }
  if (input.publishedAtMinute > plan.startMinute) return { status: 'invalid' };
  const effectiveDateJst = new Date(jstDay(plan.startMinute) * MINUTES_PER_DAY * 60_000).toISOString().split('T')[0];
  const sourceVersions = { mode: source.mode, sourceRevision: source.sourceRevision, settingsRevision: source.settingsRevision };
  const pinnedSource: ScheduleSource = Object.freeze(source.regime === 'monthly_variable'
    ? { ...sourceVersions, regime: source.regime, advanceDesignationRef: source.advanceDesignationRef }
    : { ...sourceVersions, regime: source.regime });
  return {
    status: 'finalized',
    ledger: Object.freeze({
      shiftId: input.shiftId, effectiveDateJst,
      original: Object.freeze({
        revision: input.revision, publishedAtMinute: input.publishedAtMinute,
        source: pinnedSource, plan,
      }),
      current: Object.freeze({ revision: input.revision, plan }),
      changes: Object.freeze([]),
    }),
  };
}

export function appendScheduleChange(ledger: FinalizedScheduleLedger, change: Change): ChangeResult {
  if (change.shiftId !== ledger.shiftId || change.expectedRevision !== ledger.current.revision
    || change.revision === ledger.original.revision
    || ledger.changes.some(entry => entry.after.revision === change.revision)) {
    return { status: 'conflict', ledger };
  }
  const priorRecordedAt = ledger.changes[ledger.changes.length - 1]?.recordedAtMinute ?? ledger.original.publishedAtMinute;
  if (!change.revision.trim() || !change.reason.trim() || !isMinute(change.recordedAtMinute) || change.recordedAtMinute < priorRecordedAt) {
    return { status: 'invalid', ledger };
  }
  const dutyDay = jstDay(ledger.original.plan.startMinute);
  const recordedDay = jstDay(change.recordedAtMinute);
  const before = ledger.current;
  const priorPlan = before.plan;
  // Corrections to another duty date, changes recorded after the duty date, and reopening cancellation
  // are separate workflows. This narrow ledger never applies retroactive scheduled-time changes.
  if (recordedDay > dutyDay || !priorPlan
    || (change.kind === 'adjust_time' && isMinute(change.startMinute) && jstDay(change.startMinute) !== dutyDay)) {
    return { status: 'separate_review_required', ledger };
  }
  let plan: PlanSnapshot | null = null;
  if (change.kind === 'reassign') {
    if (priorPlan.workerId === change.workerId) return { status: 'invalid', ledger };
    plan = snapshot({ ...priorPlan, workerId: change.workerId });
  } else if (change.kind === 'adjust_time') {
    plan = snapshot({
      workerId: priorPlan.workerId, startMinute: change.startMinute,
      endMinute: change.endMinute, breaks: change.breaks,
    });
    if (plan && plan.startMinute === priorPlan.startMinute && plan.endMinute === priorPlan.endMinute
      && plan.breaks.length === priorPlan.breaks.length && plan.breaks.every((item, i) =>
        item.startMinute === priorPlan.breaks[i].startMinute && item.endMinute === priorPlan.breaks[i].endMinute,
      )) return { status: 'invalid', ledger };
  } else if (change.kind !== 'cancel') return { status: 'invalid', ledger };
  if (!plan && change.kind !== 'cancel') return { status: 'invalid', ledger };
  const after = Object.freeze({ revision: change.revision, plan });
  const entry: RecordedChange = Object.freeze({
    kind: change.kind, reason: change.reason, recordedAtMinute: change.recordedAtMinute,
    effectiveDateJst: ledger.effectiveDateJst, timing: recordedDay === dutyDay ? 'same_shift_day' : 'before_shift_day',
    before, after, plannedMinuteDelta: (plan?.minutes ?? 0) - priorPlan.minutes,
  });
  return { status: 'appended', ledger: Object.freeze({ ...ledger, current: after, changes: Object.freeze([...ledger.changes, entry]) }) };
}
