import 'server-only';

import {
  compareAttendanceWindow,
  type AttendanceComparisonAuthority,
  type AttendanceComparisonResult,
  type AttendanceComparisonSelection,
  type AttendanceComparisonSnapshot,
} from './compareAttendanceWindow';

type Duty = AttendanceComparisonSnapshot['actual']['duties'][number];
type Span = AttendanceComparisonSelection['window'];
type ActualKind = Exclude<Duty['evidence'][number]['kind'], 'planned-break'>;

type IdentityVersion = Readonly<{
  id: string;
  version: number;
  from: string;
  until: string | null;
  registeredAt: string;
  approvedAt: string;
}>;

type ActorAuthorityPin = Readonly<{
  actorKey: string;
  employerId: string;
  // #510 actorCanonical.account and actorCanonical.accountAuthority are
  // distinct #509 facts about this actor; neither proves the target's scope.
  actorAccountVersion: number;
  actorAuthorityVersion: number;
  authorizationDate: string;
}>;

type WorkerComparisonScopePin = Readonly<{
  officeId: string;
  groupId: string | null;
  bindingVersion: number;
  from: string;
  until: string;
}>;

/** Local adapter, not a DB schema. Resolve these pins together from the
 * authoritative identity and active assignment under the exact scoped grant.
 * A workspace, provider record, display name or account alone is not identity.
 */
export type ApprovedDutyReadPin = Readonly<{
  subject: AttendanceComparisonSelection['subject'];
  actorAuthority: ActorAuthorityPin;
  workerScope: WorkerComparisonScopePin;
  employmentContractId: string;
  assignmentId: string;
  identity: Readonly<{
    employer: IdentityVersion;
    staff: IdentityVersion;
    employment: IdentityVersion;
    assignment: IdentityVersion;
    // The #510 target does not need an account. The authenticated viewer's
    // account is pinned separately. Neither person IDs nor payroll are read here.
    incidentVersion: number | null;
  }>;
  asOf: string;
  // Issuer must never reuse the snapshot version across edits or revocations;
  // asOf is its fixed snapshot timestamp, not a fresh value from the clock.
  approvalSnapshotVersion: string;
}>;

type SourcePin = Span & Readonly<{
  evidenceId: string;
  sourceRecordId: string;
  sourceRecordVersion: string;
  approvalId: string;
  approvalVersion: string;
  kind: ActualKind;
}>;
type ApprovedDuty = Readonly<{
  dutyId: string;
  dutyVersion: string;
  assignmentId: string;
  employmentContractId: string;
  approvalState: 'all-required-approved';
  // Required sequence and receipts come from independently read, pinned frames.
  requiredStages: readonly string[];
  decisions: readonly Readonly<{
    stage: string; dutyId: string; dutyVersion: string; decisionId: string;
    state: 'approved' | 'pending' | 'remanded' | 'withdrawn';
  }>[];
  sources: readonly SourcePin[];
}>;
type ReadFrame = Readonly<{
  pin: ApprovedDutyReadPin;
  access: ApprovedDutyAccessPin;
  coverage: 'complete' | 'unproved';
  approvedDuties: readonly ApprovedDuty[];
}>;
export type ApprovedDutyAccessPin = ActorAuthorityPin & Readonly<{
  scopeKey: string;
  operation: 'attendance-view-detail';
  projection: 'comparison';
  channel: 'web' | 'api';
  grantVersion: number;
  modeVersion: number;
  resultVersion: number;
}>;
type AuthorizedFrame = Readonly<{
  pin: ApprovedDutyReadPin;
  authority: AttendanceComparisonAuthority;
}>;
type ObservedFrame = ReadFrame & Readonly<{ snapshot: Omit<AttendanceComparisonSnapshot, 'actual'> }>;
export type ApprovedDutyComparisonPorts = Readonly<{
  isRuntimePermitted: () => boolean;
  // Resolve live scope and approval snapshot head before loading source records.
  // #510's current formal-only DB candidate is not a comparison grant.
  // A future private comparison provider must issue this exact worker scope.
  readCurrent: (selection: AttendanceComparisonSelection) => Promise<AuthorizedFrame | null>;
  // These producers must re-check the same active grant and mode generation
  // with the actual scoped data read and return its binding; the pin itself
  // is not a permission. Never re-label a formal, aggregate or own receipt.
  readApprovalInventory: (selection: AttendanceComparisonSelection, pin: ApprovedDutyReadPin,
    access: ApprovedDutyAccessPin) => Promise<ReadFrame | null>;
  // Read only authorized current source records. Do not discover broader employer coverage.
  readApprovedSnapshot: (selection: AttendanceComparisonSelection, pin: ApprovedDutyReadPin,
    access: ApprovedDutyAccessPin) => Promise<ObservedFrame | null>;
}>;

const unavailable = { status: 'unavailable' } as const;
const subjectKeys = ['tenantId', 'organizationId', 'employerId', 'staffId'] as const;
const readPinKeys = ['employmentContractId', 'assignmentId', 'asOf', 'approvalSnapshotVersion'] as const;
const identityAxes = ['employer', 'staff', 'employment', 'assignment'] as const;
const actorAuthorityKeys = ['actorKey', 'employerId', 'actorAccountVersion', 'actorAuthorityVersion', 'authorizationDate'] as const;
const workerScopeKeys = ['officeId', 'groupId', 'bindingVersion', 'from', 'until'] as const;
const accessKeys = [...actorAuthorityKeys, 'scopeKey', 'operation', 'projection', 'channel', 'grantVersion', 'modeVersion', 'resultVersion'] as const;
const componentKeys = ['id', 'version', 'from', 'until', 'registeredAt', 'approvedAt'] as const;
const isKey = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s === s.trim();
const sourceKinds: readonly ActualKind[] = ['confirmed-attendance', 'confirmed-task', 'confirmed-break'];
const sameSubject = (expected: ApprovedDutyReadPin['subject'], received: ApprovedDutyReadPin['subject']) =>
  !!expected && !!received && subjectKeys.every(key => isKey(expected[key]) && expected[key] === received[key]);
const positiveEpoch = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const samePin = (expected: ApprovedDutyReadPin, received: ApprovedDutyReadPin) =>
  !!received && sameSubject(expected.subject, received.subject) && readPinKeys.every(key => expected[key] === received[key])
  && !!received.actorAuthority && actorAuthorityKeys.every(key => expected.actorAuthority[key] === received.actorAuthority[key])
  && !!received.workerScope && workerScopeKeys.every(key => expected.workerScope[key] === received.workerScope[key])
  && !!received.identity && expected.identity.incidentVersion === received.identity.incidentVersion
  && identityAxes.every(axis => !!received.identity[axis]
    && componentKeys.every(key => expected.identity[axis][key] === received.identity[axis][key]));
const sameAccess = (expected: ApprovedDutyAccessPin, received: ApprovedDutyAccessPin) =>
  !!received && accessKeys.every(key => expected[key] === received[key]);

function instant(value: string): Readonly<{ sortable: string; wholeSecond: number }> | null {
  const parts = typeof value === 'string'
    ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(value) : null;
  if (!parts) return null;
  const wholeSecond = Date.parse(parts[1] + 'Z') / 1_000;
  if (!Number.isFinite(wholeSecond) || new Date(wholeSecond * 1_000).toISOString().slice(0, 19) !== parts[1]) return null;
  // The #509 private receipt uses microseconds. JS Date drops submillisecond
  // precision, so compare the fixed-width canonical time, not the parsed Date.
  return { sortable: parts[1] + '.' + (parts[2] ?? '').padEnd(6, '0') + 'Z', wholeSecond };
}
function jstMidnight(value: string): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return NaN;
  const day = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value ? day / 1_000 - 32_400 : NaN;
}

function validPin(pin: ApprovedDutyReadPin, { read, subject, window }: AttendanceComparisonSelection): boolean {
  if (!pin || !sameSubject(subject, pin.subject)
    || ![pin.employmentContractId, pin.assignmentId, pin.approvalSnapshotVersion].every(isKey)
    || !pin.actorAuthority || pin.actorAuthority.actorKey !== read.actorKey
    || pin.actorAuthority.employerId !== subject.employerId
    || !positiveEpoch(pin.actorAuthority.actorAccountVersion) || !positiveEpoch(pin.actorAuthority.actorAuthorityVersion)
    || !Number.isFinite(jstMidnight(pin.actorAuthority.authorizationDate))
    || !pin.workerScope || !isKey(pin.workerScope.officeId)
    || (pin.workerScope.groupId !== null && !isKey(pin.workerScope.groupId))
    || !positiveEpoch(pin.workerScope.bindingVersion)
    || jstMidnight(pin.workerScope.from) !== window.startSecond
    || jstMidnight(pin.workerScope.until) !== window.endSecond
    || !pin.identity || (pin.identity.incidentVersion !== null && !positiveEpoch(pin.identity.incidentVersion))) return false;
  const expected = {
    employer: subject.employerId, staff: subject.staffId,
    employment: pin.employmentContractId, assignment: pin.assignmentId,
  };
  const observed = instant(pin.asOf);
  if (!observed) return false;
  // Each identity axis retains its own non-reused generation and effective
  // interval. Do not collapse versions or infer past scope from a current
  // assignment. This adapter has no multi-assignment source.
  return identityAxes.every(axis => {
    const record = pin.identity[axis];
    if (!record || record.id !== expected[axis] || !positiveEpoch(record.version)) return false;
    const from = jstMidnight(record.from);
    const until = record.until === null ? Infinity : jstMidnight(record.until);
    const registered = instant(record.registeredAt);
    const approved = instant(record.approvedAt);
    return !!registered && !!approved && from <= window.startSecond && window.endSecond <= until
      && registered.sortable <= approved.sortable && approved.sortable <= observed.sortable;
  });
}

type Inventory = ReadonlyMap<string, Readonly<{ duty: Duty; row: string }>>;
function projectInventory(frame: ReadFrame, authority: AttendanceComparisonAuthority): Inventory | null {
  if (frame.coverage !== 'complete' || !Array.isArray(frame.approvedDuties)
    || frame.approvedDuties.length !== authority.dutyInventory.length) return null;
  const observedAt = instant(frame.pin.asOf);
  if (!observedAt) return null;
  const expected = new Map(authority.dutyInventory.map(duty => [duty.id, duty]));
  const evidenceIds = new Set<string>();
  const result = new Map<string, { duty: Duty; row: string }>();
  for (const approved of frame.approvedDuties) {
    const input = expected.get(approved?.dutyId);
    if (!input || result.has(input.id) || approved.dutyVersion !== input.revision
      || approved.assignmentId !== frame.pin.assignmentId || approved.employmentContractId !== frame.pin.employmentContractId
      || approved.approvalState !== 'all-required-approved' || !Array.isArray(approved.sources) || !approved.sources.length) {
      return null;
    }
    const { requiredStages, decisions } = approved;
    if (!Array.isArray(requiredStages) || !requiredStages.length || !Array.isArray(decisions)
      || requiredStages.length !== decisions.length) return null;
    const stages = new Set<string>();
    const receipts = new Set<string>();
    const proofs: [string, string][] = [];
    for (const [index, stage] of requiredStages.entries()) {
      const row = decisions[index];
      if (!isKey(stage) || stages.has(stage) || !row || row.stage !== stage || row.state !== 'approved'
        || row.dutyId !== input.id || row.dutyVersion !== input.revision
        || !isKey(row.decisionId) || receipts.has(row.decisionId)) return null;
      stages.add(stage);
      receipts.add(row.decisionId);
      proofs.push([stage, row.decisionId]);
    }
    const sourceRows: string[] = [];
    const evidence: Duty['evidence'][number][] = [];
    for (const source of approved.sources as readonly SourcePin[]) {
      if (!source || ![source.evidenceId, source.sourceRecordId, source.sourceRecordVersion, source.approvalId, source.approvalVersion].every(isKey)
        || evidenceIds.has(source.evidenceId) || !sourceKinds.includes(source.kind)
        || !Number.isSafeInteger(source.startSecond) || !Number.isSafeInteger(source.endSecond)
        || source.startSecond < input.span.startSecond || source.endSecond > input.span.endSecond
        || source.startSecond >= source.endSecond || source.endSecond > observedAt.wholeSecond) return null;
      evidenceIds.add(source.evidenceId);
      sourceRows.push(JSON.stringify([source.evidenceId, source.sourceRecordId, source.sourceRecordVersion,
        source.approvalId, source.approvalVersion, source.kind, source.startSecond, source.endSecond]));
      evidence.push({ reference: source.evidenceId, kind: source.kind,
        startSecond: source.startSecond, endSecond: source.endSecond });
    }
    // Compare internal provenance without serializing any of it to callers.
    result.set(input.id, {
      duty: { ...input, subject: frame.pin.subject, evidence },
      row: JSON.stringify([input.revision, input.span.startSecond, input.span.endSecond, proofs, sourceRows.sort()]),
    });
  }
  return result.size === expected.size ? result : null;
}

function exactInventory(expected: Inventory, received: Inventory | null): received is Inventory {
  return !!received && expected.size === received.size && [...expected].every(([id, { row }]) => received.get(id)?.row === row);
}

/** Supply only exact step-complete versioned duties to the existing compare
 * service. A comparison (including an empty verified window) never adopts a
 * formal calculation, grants access, or writes a result. No real provider or
 * public route is registered here.
 */
export async function compareApprovedDutyWindow(selection: AttendanceComparisonSelection,
  ports?: ApprovedDutyComparisonPorts): Promise<AttendanceComparisonResult> {
  if (!ports) return unavailable;
  try {
    if (ports.isRuntimePermitted() !== true) return unavailable;
    let expected: AuthorizedFrame | undefined;
    const result = await compareAttendanceWindow(selection, {
      readCurrent: async (read) => {
        if (ports.isRuntimePermitted() !== true) return null;
        const frame = structuredClone(await ports.readCurrent(read));
        if (ports.isRuntimePermitted() !== true || !frame || !validPin(frame.pin, read)
          || frame.authority.access.target.isSelf !== false
          || !positiveEpoch(frame.authority.access.modeVersion)
          || !positiveEpoch(frame.authority.access.resultVersion)) return null;
        if (!expected) expected = frame;
        else if (!samePin(expected.pin, frame.pin)) return null;
        return frame.authority;
      },
      readScopedSnapshot: async (read) => {
        const { channel } = read.read;
        if (ports.isRuntimePermitted() !== true || !expected || (channel !== 'web' && channel !== 'api')) return null;
        const { actorKey, employerId, actorAccountVersion, actorAuthorityVersion, authorizationDate } = expected.pin.actorAuthority;
        const access: ApprovedDutyAccessPin = Object.freeze({
          actorKey, employerId, actorAccountVersion, actorAuthorityVersion, authorizationDate,
          scopeKey: read.read.scopeKey, operation: 'attendance-view-detail', projection: 'comparison', channel,
          grantVersion: expected.authority.grantVersion, modeVersion: expected.authority.access.modeVersion,
          resultVersion: expected.authority.access.resultVersion,
        });
        const approved = structuredClone(await ports.readApprovalInventory(read, structuredClone(expected.pin), access));
        if (ports.isRuntimePermitted() !== true || !approved || !samePin(expected.pin, approved.pin)
          || !sameAccess(access, approved.access)) return null;
        const required = projectInventory(approved, expected.authority);
        if (!required) return null;
        const observed = structuredClone(await ports.readApprovedSnapshot(read, structuredClone(expected.pin), access));
        if (ports.isRuntimePermitted() !== true || !observed || !samePin(expected.pin, observed.pin)
          || !sameAccess(access, observed.access)) return null;
        const inventory = projectInventory(observed, expected.authority);
        if (!exactInventory(required, inventory)) return null;
        return { ...observed.snapshot, actual: {
          state: 'confirmed_actual_only', duties: [...inventory.values()].map(({ duty }) => duty),
        } };
      },
    });
    return ports.isRuntimePermitted() === true ? result : unavailable;
  } catch {
    return unavailable;
  }
}
