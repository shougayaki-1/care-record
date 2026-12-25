// #296: classify a JST calendar day; not an overtime, eligibility, or holiday-quota calculator.
// A future trusted adapter supplies approved calendar snapshots and verifies adjustment provenance,
// legal policy, and effective scope. A request body claiming to be verified is not such evidence.
type Scope = Readonly<{
  employerId: string;
  workerId: string;
  calendarRevision: string;
  ruleRevision: string;
  scheduleRevision: string;
}>;
type DayEvidence = Readonly<{
  dateJst: string;
  evidenceRef: string;
  basis: 'fixed_weekday' | 'shift_designation' | 'rule_designation';
  statutoryHoliday: boolean | null;
  scheduledHoliday: boolean | null;
  publicHoliday: boolean;
  officeHoliday: boolean;
  specialPremiumDay: boolean;
}>;
type KnownDay = DayEvidence & Readonly<{ statutoryHoliday: boolean; scheduledHoliday: boolean }>;
type Adjustment = Readonly<{
  verification: 'trusted_adapter_verified' | 'unverified';
  scope: Scope;
  evidenceRef: string;
  originalDateJst: string;
  replacementDateJst: string;
  originalDayRef: string;
  replacementDayRef: string;
}> & (Readonly<{ kind: 'predesignated_substitute' }> & DecisionTime
  | Readonly<{ kind: 'retroactive_rest' }> & (
    Readonly<{ decidedAtMinute: number; decidedAtEpochMicroseconds?: never; originalDutyEndedAtMinute: number; originalDutyEndedAtEpochMicroseconds?: never }>
    | Readonly<{ decidedAtMinute?: never; decidedAtEpochMicroseconds: string; originalDutyEndedAtMinute?: never; originalDutyEndedAtEpochMicroseconds: string }>
  ));
/** Existing minute-precision evidence remains compatible. Native protected
 * evidence may instead use a canonical signed decimal of exact Unix
 * microseconds (never a JS floating timestamp or rounded minute). */
type DecisionTime =
  | Readonly<{ decidedAtMinute: number; decidedAtEpochMicroseconds?: never }>
  | Readonly<{ decidedAtMinute?: never; decidedAtEpochMicroseconds: string }>;
type CalendarSnapshot = Readonly<{
  scope: Scope;
  state: 'approved' | 'draft';
  days: readonly DayEvidence[];
  adjustments: readonly Adjustment[];
}>;
type HoldReason = 'invalid_instant' | 'unapproved_calendar' | 'stale_calendar' | 'unknown_day' | 'conflicting_evidence' | 'unverified_adjustment';
type Classification =
  | Readonly<{ status: 'held'; dateJst: string | null; reason: HoldReason }>
  | Readonly<{
    status: 'classified';
    dateJst: string;
    kind: 'statutory_holiday' | 'scheduled_holiday' | 'workday';
    statutoryHoliday: boolean;
    scheduledHoliday: boolean;
    tags: Readonly<{ publicHoliday: boolean; officeHoliday: boolean; specialPremiumDay: boolean }>;
    scope: Scope;
    evidenceRef: string;
    adjustment: Readonly<{ kind: Adjustment['kind']; role: 'original' | 'replacement'; evidenceRef: string }> | null;
  }>;

const MINUTES_PER_DAY = 1_440;
const JST_OFFSET_MINUTES = 540;
const DATE_LIMIT_MINUTES = 144_000_000_000 - MINUTES_PER_DAY;

function isMinute(value: number): boolean {
  return Number.isSafeInteger(value) && Math.abs(value) <= DATE_LIMIT_MINUTES;
}

const MICROSECONDS_PER_MINUTE=BigInt(60_000_000);
const MICROSECOND_LIMIT=BigInt(DATE_LIMIT_MINUTES)*MICROSECONDS_PER_MINUTE;
function exactMicroseconds(minute:unknown,microseconds:unknown):bigint|null {
  if(typeof minute==='number'&&microseconds===undefined&&isMinute(minute))return BigInt(minute)*MICROSECONDS_PER_MINUTE;
  if(minute!==undefined||typeof microseconds!=='string'||!(/^-?(?:0|[1-9][0-9]{0,18})$/u).test(microseconds)||microseconds==='-0')return null;
  const value=BigInt(microseconds);
  return value.toString()===microseconds&&value>=-MICROSECOND_LIMIT&&value<=MICROSECOND_LIMIT?value:null;
}

function dateAtMinute(minute: number): string {
  return new Date((minute + JST_OFFSET_MINUTES) * 60_000).toISOString().split('T')[0];
}

function midnightMinute(dateJst: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateJst)) return null;
  const minute = Date.parse(dateJst + 'T00:00:00+09:00') / 60_000;
  return isMinute(minute) && dateAtMinute(minute) === dateJst ? minute : null;
}

function sameScope(left: Scope, right: Scope): boolean {
  const keys = ['employerId', 'workerId', 'calendarRevision', 'ruleRevision', 'scheduleRevision'] as const;
  return keys.every(key => Boolean(left[key]?.trim()) && left[key] === right[key]);
}

function isKnown(day: DayEvidence): day is KnownDay {
  return Boolean(day.evidenceRef?.trim()) && ['fixed_weekday', 'shift_designation', 'rule_designation'].includes(day.basis)
    && typeof day.statutoryHoliday === 'boolean' && typeof day.scheduledHoliday === 'boolean'
    && typeof day.publicHoliday === 'boolean' && typeof day.officeHoliday === 'boolean' && typeof day.specialPremiumDay === 'boolean';
}

function includesDate(change: Adjustment, date: string): boolean {
  return change.originalDateJst === date || change.replacementDateJst === date;
}

function adjustmentValid(change: Adjustment, scope: Scope, original: KnownDay, replacement: KnownDay): boolean {
  const originalMidnight = midnightMinute(change.originalDateJst);
  const replacementMidnight = midnightMinute(change.replacementDateJst);
  if (change.verification !== 'trusted_adapter_verified' || !change.evidenceRef?.trim() || !sameScope(scope, change.scope)
    || originalMidnight === null || replacementMidnight === null || originalMidnight === replacementMidnight
    || original.evidenceRef !== change.originalDayRef || replacement.evidenceRef !== change.replacementDayRef) return false;
  const decided=exactMicroseconds(change.decidedAtMinute,change.decidedAtEpochMicroseconds);
  if(decided===null)return false;
  const originalBoundary=BigInt(originalMidnight)*MICROSECONDS_PER_MINUTE;
  const replacementBoundary=BigInt(replacementMidnight)*MICROSECONDS_PER_MINUTE;
  if (change.kind === 'predesignated_substitute') {
    // Conservative supported case: an explicitly designated statutory day transfers to a known
    // workday, and verified designation predates both JST dates. Other policies are not inferred.
    return original.statutoryHoliday && !replacement.statutoryHoliday && !replacement.scheduledHoliday
      && decided<originalBoundary&&decided<replacementBoundary;
  }
  if (change.kind !== 'retroactive_rest') return false;
  // This contract classifies whole JST dates only. If any portion of the replacement date passed
  // before the original duty ended, leave both dates held rather than infer partial-day rest.
  // Both instants must have the same representation. Never compare a
  // rounded legacy end with an exact native decision (or vice versa).
  if((change.decidedAtEpochMicroseconds===undefined)!==(change.originalDutyEndedAtEpochMicroseconds===undefined))return false;
  const ended=exactMicroseconds(change.originalDutyEndedAtMinute,change.originalDutyEndedAtEpochMicroseconds);
  return ended!==null&&ended>originalBoundary&&ended<=decided&&ended<=replacementBoundary;
}

export function classifyHolidayAtMinute(instantMinute: number, expected: Scope, snapshot: CalendarSnapshot): Classification {
  if (!isMinute(instantMinute)) return { status: 'held', dateJst: null, reason: 'invalid_instant' };
  const dateJst = dateAtMinute(instantMinute);
  const hold = (reason: HoldReason): Classification => ({ status: 'held', dateJst, reason });
  if (snapshot.state !== 'approved') return hold('unapproved_calendar');
  if (!sameScope(expected, snapshot.scope)) return hold('stale_calendar');

  const rows = snapshot.days.filter(day => day.dateJst === dateJst);
  if (rows.length > 1) return hold('conflicting_evidence');
  const day = rows[0];
  if (!day || !isKnown(day)) return hold('unknown_day');

  let statutoryHoliday = day.statutoryHoliday;
  let adjustment: Extract<Classification, { status: 'classified' }>['adjustment'] = null;
  const related = snapshot.adjustments.filter(change => includesDate(change, dateJst));
  if (related.length > 1) return hold('conflicting_evidence');
  if (related.length === 1) {
    const change = related[0];
    const original = snapshot.days.filter(row => row.dateJst === change.originalDateJst);
    const replacement = snapshot.days.filter(row => row.dateJst === change.replacementDateJst);
    if (original.length > 1 || replacement.length > 1 || snapshot.adjustments.some(other => other !== change
      && (other.evidenceRef === change.evidenceRef || includesDate(other, change.originalDateJst)
        || includesDate(other, change.replacementDateJst)))) return hold('conflicting_evidence');
    if (!original[0] || !replacement[0] || !isKnown(original[0]) || !isKnown(replacement[0])
      || !adjustmentValid(change, expected, original[0], replacement[0])) return hold('unverified_adjustment');
    const role = change.originalDateJst === dateJst ? 'original' : 'replacement';
    adjustment = { kind: change.kind, role, evidenceRef: change.evidenceRef };
    // A compensatory rest is a separate event. Neither day changes its holiday classification.
    if (change.kind === 'predesignated_substitute') statutoryHoliday = role === 'replacement';
  }
  return {
    status: 'classified', dateJst, statutoryHoliday, scheduledHoliday: day.scheduledHoliday,
    kind: statutoryHoliday ? 'statutory_holiday' : day.scheduledHoliday ? 'scheduled_holiday' : 'workday',
    tags: { publicHoliday: day.publicHoliday, officeHoliday: day.officeHoliday, specialPremiumDay: day.specialPremiumDay },
    scope: { ...snapshot.scope }, evidenceRef: day.evidenceRef, adjustment,
  };
}
