import 'server-only';

import { checkAttendanceReadAccess, type AttendanceReadSelection, type ResolveAttendanceReadEvidence } from '../access/readAccess';
import { classifyHolidayAtMinute } from '../holidays/holidayCalendar';
import { assessRecalculationReadiness } from '../../../lib/attendance/recalculation/contract';
import { compareDutyBoundaries } from './kernels/compareDutyBoundaries';
import { normalizeDuty } from './kernels/normalizeDuty';
import { projectDutyEvidence, type ComparisonDutyEvidence } from './projectDutyEvidence';

type AccessEvidence = NonNullable<Awaited<ReturnType<ResolveAttendanceReadEvidence>>>;
type Coverage = Parameters<typeof assessRecalculationReadiness>[0]['current'];
type BoundaryInput = Parameters<typeof compareDutyBoundaries>[0];
type NormalizationInput = Parameters<typeof normalizeDuty>[0];
type CompareResult = Extract<ReturnType<typeof compareDutyBoundaries>, { status: 'comparison-only' }>;
type HolidayPins = Parameters<typeof classifyHolidayAtMinute>[1];
type HolidayCalendar = Parameters<typeof classifyHolidayAtMinute>[2];
type Span = BoundaryInput['window'];
type WeekRule = Pick<BoundaryInput, 'weekStartsOn' | 'nightWindow' | 'dailyLimitSeconds' | 'weeklyLimitSeconds'>;
type Subject = Readonly<{ tenantId: string; organizationId: string; employerId: string; staffId: string }>;

export type AttendanceComparisonSelection = Readonly<{
  read: AttendanceReadSelection;
  subject: Subject;
  window: Span;
}>;
type DutyPin = Readonly<{ id: string; revision: string; span: Span }>;
type DutyRead = DutyPin & Readonly<{ subject: Subject; evidence: NormalizationInput['evidence'] }>;

export type AttendanceComparisonAuthority = Readonly<{
  selection: AttendanceComparisonSelection;
  access: AccessEvidence;
  // Match the #285 grant version shape, but the independent administrator
  // provider must issue it for this exact binding. Never revive a generation
  // across a revoke/regrant or infer administrator authority from self-read.
  grantVersion: number;
  dependencies: Coverage;
  // A single-office detailed read cannot imply complete employer working time.
  employerCoverage: 'verified_for_this_single_office' | 'unresolved';
  dutyInventory: readonly DutyPin[];
  calendar: HolidayPins;
  workRule: Readonly<{ kind: 'ordinary'; input: WeekRule }> | Readonly<{ kind: 'other-or-unresolved' }>;
  legacyRevision: string | null;
}>;

export type AttendanceComparisonSnapshot = Readonly<{
  selection: AttendanceComparisonSelection;
  dependencies: Coverage;
  actual: Readonly<{ state: 'confirmed_actual_only'; duties: readonly DutyRead[] }>;
  calendar: HolidayCalendar;
  // A trusted, separately observed V1 read for exactly this normalized input.
  // Not a request parameter or an instruction to recalculate current V1.
  legacy?: Readonly<{ revision: string; inputRevision: string; overtime: readonly Span[] }>;
}>;

export type AttendanceComparisonPorts = Readonly<{
  readCurrent: (selection: AttendanceComparisonSelection) => Promise<AttendanceComparisonAuthority | null>;
  readScopedSnapshot: (selection: AttendanceComparisonSelection) => Promise<AttendanceComparisonSnapshot | null>;
}>;

type LegacyResult =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{
    status: 'reference-only';
    overtime: readonly Span[];
    overtimeSeconds: number;
    relation: Readonly<{ startedWeek: 'equal' | 'different'; calendarWeek: 'equal' | 'different' }>;
  }>;

type Hold = 'coverage-unproved' | 'snapshot-stale' | 'actual-unresolved' | 'calendar-unresolved' |
  'rule-unresolved' | 'week-comparison-unavailable';
export type AttendanceComparisonResult =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'held'; reason: Hold }>
  | Readonly<{
    status: 'comparison-only';
    actual: CompareResult;
    // Ephemeral scope-limited reasons for reconciling the confirmed intervals.
    dutyEvidence: readonly ComparisonDutyEvidence[];
    calendarEvidence: Readonly<{ basis: 'approved-current-versions'; historicalVersion: 'unavailable' }>;
    legacy: LegacyResult;
    // Successful shadow calculation, matching numbers or a complete empty
    // window are never a decision to cut over or to pay.
    formalUse: 'not-evaluated';
  }>;

const unavailable = { status: 'unavailable' } as const;
const held = (reason: Hold): AttendanceComparisonResult => ({ status: 'held', reason });
const keys = ['tenantId', 'organizationId', 'employerId', 'staffId'] as const;
const calendarKeys = ['employerId', 'workerId', 'calendarRevision', 'ruleRevision', 'scheduleRevision'] as const;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_WEEK = 7 * SECONDS_PER_DAY;
const MAX_COMPARISON_WINDOW = 53 * SECONDS_PER_WEEK;

function isKey(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v === v.trim();
}

function isSpan(value: Span): boolean {
  return !!value && [value.startSecond, value.endSecond, value.endSecond - value.startSecond].every(Number.isSafeInteger)
    && value.startSecond < value.endSecond;
}

function sameSpan(a: Span, b: Span): boolean {
  return isSpan(a) && isSpan(b) && a.startSecond === b.startSecond && a.endSecond === b.endSecond;
}

function sameSubject(a: Subject, b: Subject): boolean {
  return !!a && !!b && keys.every(k => isKey(a[k]) && a[k] === b[k]);
}

function sameSelection(a: AttendanceComparisonSelection, b: AttendanceComparisonSelection): boolean {
  return !!a?.read && !!b?.read && a.read.actorKey === b.read.actorKey && a.read.scopeKey === b.read.scopeKey
    && a.read.channel === b.read.channel && a.read.capability === b.read.capability && a.read.projection === b.read.projection
    && sameSubject(a.subject, b.subject) && sameSpan(a.window, b.window);
}

function selected(input: AttendanceComparisonSelection): boolean {
  const read = input?.read;
  if (!read || !isKey(read.actorKey) || !isKey(read.scopeKey)
      || (read.channel !== 'web' && read.channel !== 'api')
      || read.capability !== 'view-detail' || read.projection !== 'comparison'
      || !input.subject || !keys.every(k => isKey(input.subject[k])) || !isSpan(input.window)) return false;
  const length = input.window.endSecond - input.window.startSecond;
  return length <= MAX_COMPARISON_WINDOW && length % SECONDS_PER_WEEK === 0;
}

function detachSelection(input: AttendanceComparisonSelection): AttendanceComparisonSelection {
  const { actorKey, scopeKey, channel, capability, projection } = input.read;
  const { tenantId, organizationId, employerId, staffId } = input.subject;
  return Object.freeze({
    read: Object.freeze({ actorKey, scopeKey, channel, capability, projection }),
    subject: Object.freeze({ tenantId, organizationId, employerId, staffId }),
    window: Object.freeze({ startSecond: input.window.startSecond, endSecond: input.window.endSecond }),
  });
}

function currentDependencies(expected: Coverage, observed: Coverage, expectedKey: string): boolean {
  return expected?.targetKey === expectedKey && observed?.targetKey === expectedKey
    && assessRecalculationReadiness({
      mode: 'comparison', current: expected,
      candidate: { snapshot: observed, purpose: 'comparison', status: 'complete' },
    }).state === 'comparison-only';
}

function pins(inventory: readonly DutyPin[], window: Span): ReadonlyMap<string, DutyPin> | null {
  if (!Array.isArray(inventory)) return null;
  const map = new Map<string, DutyPin>();
  for (const p of inventory) {
    if (!isKey(p?.id) || !isKey(p?.revision) || !isSpan(p.span) || map.has(p.id)
      || p.span.startSecond < window.startSecond || p.span.endSecond > window.endSecond) return null;
    map.set(p.id, p);
  }
  return map;
}

function sameInventory(a: readonly DutyPin[], b: readonly DutyPin[], window: Span): boolean {
  const left = pins(a, window), right = pins(b, window);
  if (!left || !right || left.size !== right.size) return false;
  for (const [id, p] of left) {
    const candidate = right.get(id);
    if (!candidate || p.revision !== candidate.revision || !sameSpan(p.span, candidate.span)) return false;
  }
  return true;
}

function sameWeekRule(a: AttendanceComparisonAuthority['workRule'], b: AttendanceComparisonAuthority['workRule']): boolean {
  if (a.kind !== 'ordinary' || b.kind !== 'ordinary') return a.kind === b.kind;
  return a.input.weekStartsOn === b.input.weekStartsOn
    && a.input.nightWindow.startHour === b.input.nightWindow.startHour
    && a.input.nightWindow.endHour === b.input.nightWindow.endHour
    && a.input.dailyLimitSeconds === b.input.dailyLimitSeconds
    && a.input.weeklyLimitSeconds === b.input.weeklyLimitSeconds;
}

function sameAuthorizationGeneration(before: AttendanceComparisonAuthority, after: AttendanceComparisonAuthority) {
  return before.grantVersion === after.grantVersion && before.access.modeVersion === after.access.modeVersion
    && before.access.resultVersion === after.access.resultVersion;
}

function sameDependencyDescription(a: Coverage, b: Coverage): boolean {
  const fields = ['input', 'rule', 'calculation', 'output', 'stateEpoch'] as const;
  const proofs = (snapshot: Coverage) => snapshot.evidence.map(proof =>
    JSON.stringify([proof.key, proof.kind, proof.kind === 'complete' ? proof.revision : null])).sort();
  const sameOrdered = (x: readonly string[], y: readonly string[]) =>
    x.length === y.length && x.every((value, i) => value === y[i]);
  return a.targetKey === b.targetKey && fields.every(field => a.version[field] === b.version[field])
    && sameOrdered([...a.requiredKeys].sort(), [...b.requiredKeys].sort())
    && sameOrdered(proofs(a), proofs(b));
}

function readStillCurrent(before: AttendanceComparisonAuthority, after: AttendanceComparisonAuthority): boolean {
  return before.employerCoverage === after.employerCoverage
    && before.legacyRevision === after.legacyRevision && sameWeekRule(before.workRule, after.workRule)
    && calendarKeys.every(k => before.calendar?.[k] === after.calendar?.[k])
    && sameInventory(before.dutyInventory, after.dutyInventory, before.selection.window)
    && sameDependencyDescription(before.dependencies, after.dependencies);
}

type PreparedActual = Readonly<{
  parts: BoundaryInput['parts'];
  dutyEvidence: readonly ComparisonDutyEvidence[];
}>;

function prepareActual(selection: AttendanceComparisonSelection, current: AttendanceComparisonAuthority,
  read: AttendanceComparisonSnapshot): PreparedActual | Hold {
  const inventory = pins(current.dutyInventory, selection.window);
  if (!inventory || read.actual?.state !== 'confirmed_actual_only' || !Array.isArray(read.actual.duties)
    || read.actual.duties.length !== inventory.size) return 'actual-unresolved';
  const observed = new Set<string>();
  const parts: BoundaryInput['parts'][number][] = [];
  const dutyEvidence: ComparisonDutyEvidence[] = [];
  const duties = [...read.actual.duties].sort((a, b) => a.span.startSecond - b.span.startSecond);
  for (const [index, duty] of duties.entries()) {
    if (!sameSubject(selection.subject, duty.subject) || observed.has(duty.id)) return 'actual-unresolved';
    observed.add(duty.id);
    const expected = inventory.get(duty.id);
    if (!expected || expected.revision !== duty.revision || !sameSpan(expected.span, duty.span)) return 'actual-unresolved';
    const dutyId = `duty-${index}`; // response-local marker; not a source or employee ID
    const normalized = normalizeDuty({ ...duty.span, dutyId, coverage: 'complete', evidence: duty.evidence });
    if (normalized.status !== 'comparison-only' || normalized.unknownSeconds !== 0) return 'actual-unresolved';
    dutyEvidence.push(projectDutyEvidence(normalized));
    for (const part of normalized.parts) {
      const { kind, startSecond, endSecond, dutyStartSecond } = part;
      if (kind === 'unknown') return 'actual-unresolved';
      parts.push({ kind, startSecond, endSecond, dutyId, dutyStartSecond });
    }
  }
  return { parts, dutyEvidence };
}

function coalesceOvertime(rows: readonly Span[], worked: readonly Span[]): Span[] | null {
  if (!Array.isArray(rows) || rows.some(row => !isSpan(row))) return null;
  const sorted = [...rows].sort((a, b) => a.startSecond - b.startSecond);
  const output: Span[] = [];
  let work = 0;
  for (const { startSecond, endSecond } of sorted) {
    const previous = output.at(-1);
    if (previous && startSecond < previous.endSecond) return null;
    while (worked[work] && worked[work].endSecond <= startSecond) work++;
    if (!worked[work] || startSecond < worked[work].startSecond || endSecond > worked[work].endSecond) return null;
    if (previous && previous.endSecond === startSecond) output[output.length - 1] = { startSecond: previous.startSecond, endSecond };
    else output.push({ startSecond, endSecond });
  }
  return output;
}

function reference(current: AttendanceComparisonAuthority, read: AttendanceComparisonSnapshot,
  actual: CompareResult): LegacyResult {
  const comparable = read.legacy;
  if (!isKey(current.legacyRevision) || comparable?.revision !== current.legacyRevision
    || comparable.inputRevision !== current.dependencies.version.input) return unavailable;
  const rows = coalesceOvertime(comparable.overtime, actual.worked.intervals);
  if (!rows) return unavailable;
  const relation = (other: readonly Span[]) =>
    rows.length === other.length && rows.every((row, i) => sameSpan(row, other[i])) ? 'equal' : 'different';
  return {
    status: 'reference-only', overtime: rows,
    overtimeSeconds: rows.reduce((total, row) => total + row.endSecond - row.startSecond, 0),
    relation: {
      startedWeek: relation(actual.startedWeek.ordinaryOvertimeCandidate.intervals),
      calendarWeek: relation(actual.calendarWeek.ordinaryOvertimeCandidate.intervals),
    },
  };
}

async function authorize(selection: AttendanceComparisonSelection,
  readCurrent: AttendanceComparisonPorts['readCurrent']): Promise<AttendanceComparisonAuthority | null> {
  const resolved = await readCurrent(selection);
  if (!resolved) return null;
  const facts = structuredClone(resolved);
  if (!sameSelection(selection, facts.selection)
    || !Number.isSafeInteger(facts.grantVersion) || facts.grantVersion < 1
    || facts.access.mode !== 'comparison') return null;
  const check = await checkAttendanceReadAccess(selection.read, async () => facts.access);
  return check.status === 'policy-passes' && check.projection === 'existing-scope' ? facts : null;
}

async function compareAuthorizedSnapshot(
  selection: AttendanceComparisonSelection,
  before: AttendanceComparisonAuthority,
  readScopedSnapshot: AttendanceComparisonPorts['readScopedSnapshot'],
): Promise<AttendanceComparisonResult> {
  if (before.employerCoverage !== 'verified_for_this_single_office'
    || !currentDependencies(before.dependencies, before.dependencies, selection.read.scopeKey)) return held('coverage-unproved');
  if (before.workRule.kind !== 'ordinary') return held('rule-unresolved');
  if (before.calendar?.employerId !== selection.subject.employerId
    || before.calendar?.workerId !== selection.subject.staffId
    || before.calendar?.ruleRevision !== before.dependencies.version.rule) return held('calendar-unresolved');

  const read = await readScopedSnapshot(selection);
  if (!read || !sameSelection(selection, read.selection)) return unavailable;
  if (!currentDependencies(before.dependencies, read.dependencies, selection.read.scopeKey)) return held('snapshot-stale');
  if (read.calendar?.state !== 'approved'
    || !calendarKeys.every(k => isKey(before.calendar[k]) && before.calendar[k] === read.calendar.scope?.[k])) {
    return held('calendar-unresolved');
  }
  const prepared = prepareActual(selection, before, read);
  if (typeof prepared === 'string') return held(prepared);
  const actual = compareDutyBoundaries({
    ...before.workRule.input, coverage: 'complete', window: selection.window, parts: prepared.parts,
    classifyHolidayOnJstDay: (midnightSecond) => {
      const day = classifyHolidayAtMinute(midnightSecond / 60, before.calendar, read.calendar);
      return day.status === 'classified' ? day.kind : null;
    },
  });
  if (actual.status !== 'comparison-only') {
    return held(actual.reason === 'holiday-calendar' ? 'calendar-unresolved' : 'week-comparison-unavailable');
  }
  return {
    status: 'comparison-only', actual, dutyEvidence: prepared.dutyEvidence,
    calendarEvidence: { basis: 'approved-current-versions', historicalVersion: 'unavailable' },
    legacy: reference(before, read, actual), formalUse: 'not-evaluated',
  };
}

/** Read-only application comparison service. The unwired server adapter must
 * authenticate, verify the exact scope and completeness of both independent
 * reads under RLS, and bind the employer coverage and approved calendar.
 * None of these ports may infer authority from an HTTP/MCP payload.
 */
export async function compareAttendanceWindow(input: AttendanceComparisonSelection,
  ports?: AttendanceComparisonPorts): Promise<AttendanceComparisonResult> {
  if (!ports) return unavailable;
  try {
    if (!selected(input)) return unavailable;
    const selection = detachSelection(input);
    const before = await authorize(selection, ports.readCurrent);
    if (!before) return unavailable;

    const outcome = await compareAuthorizedSnapshot(selection, before, ports.readScopedSnapshot);
    if (outcome.status === 'unavailable') return unavailable;

    // Even a denial caused by missing work or calendar facts is business data.
    // Never return such a hint (or a successful candidate) after losing the exact
    // grant or mode epoch, including revoke/regrant during an asynchronous read.
    const after = await authorize(selection, ports.readCurrent);
    if (!after || !sameAuthorizationGeneration(before, after)) return unavailable;
    if (!readStillCurrent(before, after)) return held('snapshot-stale');
    return outcome;
  } catch {
    return unavailable; // read errors and malformed unexpected provider objects reveal no internal details
  }
}
