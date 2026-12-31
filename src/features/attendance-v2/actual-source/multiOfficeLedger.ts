import 'server-only';
import { isDeepStrictEqual as same } from 'node:util';
import { z } from 'zod';
import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { checkAttendanceReadAccess } from '../access/readAccess';
import { jstCivilDate } from '../identity-canonical/formerAccess';
import { identityScopeSchema, sameCanonicalIdentity, validateCanonicalIdentityReceipt,
  type CanonicalIdentityReceipt, type CanonicalIdentityScope } from '../identity-canonical/model';
import { compareMultiOfficeActualDay } from './multiOfficeActualDay';

type Day = Parameters<typeof compareMultiOfficeActualDay>[1];
type Office = Day['offices'][number];
type Observation = Parameters<typeof compareMultiOfficeActualDay>[2][number];
type Comparison = Extract<ReturnType<typeof compareMultiOfficeActualDay>, { state: 'comparison-only' }>;
type Candidate = Comparison['offices'][number]['candidate'];
const version = z.number().int().positive().safe();
const targetSchema = z.strictObject({
  organizationId: z.uuid(), employerId: z.uuid(), staffId: z.uuid(), date: z.iso.date(),
});
type Target = z.infer<typeof targetSchema>;
type Operation = 'recalculate' | 'view-employer-total';
type Permit = { office: string; bindingVersion: number; identityScope: CanonicalIdentityScope };
type Authority = Pick<ResolvedAttendanceAccess, 'actor' | 'target' | 'modeVersion' | 'resultVersion'> & {
  actorId: string; sessionVersion: number; grantVersion: number; authorizationDate: string;
  scope: Target; operation: Operation; mode: 'comparison'; current: boolean;
  workerTotal?: { actorId: string; scope: Target; grantVersion: number; resultVersion: number };
  authorizedAssignments?: readonly Permit[];
};
type Assignment = Office & Permit;
type Roster = Omit<Day, 'offices'> & { offices: readonly Assignment[]; resultVersion: number };
type Approval = {
  state: 'approved'; office: string; assignmentId: string; assignmentRevision: string;
  employmentRevision: string; bindingVersion: number; workDate: string; approvalRevision: string;
  evidenceSnapshotRevision: string; candidate: Candidate;
};
type Stamp = Pick<Authority, 'scope' | 'modeVersion' | 'resultVersion'>;
type Snapshot = Stamp & {
  comparison: Comparison;
  approvals: Pick<Approval, 'assignmentId' | 'bindingVersion' | 'office' | 'approvalRevision'>[];
};
const projection = z.strictObject({
  scope: targetSchema, modeVersion: version, resultVersion: version,
  workedSeconds: z.number().int().positive().max(86400),
  dailyExcessSeconds: z.number().int().nonnegative().max(86400),
});

// Server-owned transaction only. Lock the employer and result head before resolving
// authority. The generation covers every assignment, approval, rule and source.
// Commit the append and audit together, rolling both back on any exception.
type Transaction = {
  authority(scope: Target, operation: Operation): Promise<Authority | null>;
  audit(access: Authority, event: 'append' | 'replay' | 'read-total'): Promise<boolean>;
  now(): Date;
};
type Writer = Transaction & {
  roster(access: Authority): Promise<Roster | null>;
  identity(assignment: Assignment): Promise<unknown>;
  actual(assignment: Assignment): Promise<Observation | null>;
  approval(assignment: Assignment): Promise<Approval | null>;
  latest(scope: Target): Promise<Snapshot | null>;
  appendIfCurrent(access: Authority, prior: number | null, row: Snapshot): Promise<boolean>;
};
type Reader = Transaction & {
  // The aggregate viewer never receives a source or ledger read capability.
  minimumTotals(access: Authority): Promise<unknown>;
};
export type MultiOfficeBoundary<T> = {
  enabled(): boolean;
  transaction<R>(scope: Target, run: (tx: T) => Promise<R>): Promise<R>;
};
const unavailable = { status: 'unavailable' } as const;
function requireCurrent(value: unknown): asserts value {
  if (!value) throw new Error('Unavailable');
}

async function authorize(tx: Transaction, scope: Target, operation: Operation) {
  const a = structuredClone(await tx.authority(scope, operation));
  requireCurrent(a && a.operation === operation && a.mode === 'comparison' && a.current === true
    && same(a.scope, scope) && a.authorizationDate === jstCivilDate(tx.now())
    && z.uuid().safeParse(a.actorId).success
    && [a.modeVersion, a.resultVersion, a.sessionVersion, a.grantVersion].every(v => version.safeParse(v).success));
  if (operation === 'recalculate') {
    requireCurrent(evaluateAttendanceAccess({ ...a, channel: 'job', capability: operation,
      stage: { phase: 'admit' } }).sharedGate === 'passes');
  } else {
    const receipt = a.workerTotal;
    requireCurrent(receipt && receipt.actorId === a.actorId && same(receipt.scope, scope)
      && receipt.grantVersion === a.grantVersion && receipt.resultVersion === a.resultVersion);
    const selection = { actorKey: a.actorId, scopeKey: JSON.stringify(scope), channel: 'web',
      capability: operation, projection: 'comparison' } as const;
    const gate = await checkAttendanceReadAccess(selection, async () => ({ ...a, selection }));
    requireCurrent(gate.status === 'policy-passes' && gate.projection === 'minimum-totals');
  }
  return a;
}

async function collect(tx: Writer, access: Authority) {
  const { scope, modeVersion, resultVersion } = access;
  const roster = structuredClone(await tx.roster(access));
  requireCurrent(roster && roster.coverage === 'complete' && roster.resultVersion === resultVersion
    && roster.worker === scope.staffId && roster.employer === scope.employerId && roster.workDate === scope.date
    && roster.offices.length >= 2 && roster.offices.some(o => o.identityScope.organizationId === scope.organizationId));
  const offices = [...roster.offices].sort((a, b) => a.office < b.office ? -1 : a.office > b.office ? 1 : 0);
  const permitted = access.authorizedAssignments;
  requireCurrent(permitted && permitted.length === offices.length
    && new Set(offices.map(o => o.office)).size === offices.length
    && offices.every(({ office, bindingVersion, identityScope }) =>
      permitted.some(p => same(p, { office, bindingVersion, identityScope }))));
  const assignments = new Set<string>();
  for (const office of offices) {
    const s = identityScopeSchema.parse(office.identityScope);
    const requested = office.request.scope;
    requireCurrent(s.employerId === scope.employerId && s.staffId === scope.staffId && s.date === scope.date
      && requested.employer === s.employerId && requested.worker === s.staffId && requested.organization === s.organizationId
      && !assignments.has(s.assignmentId) && office.office.trim() && version.safeParse(office.bindingVersion).success);
    assignments.add(s.assignmentId);
  }
  const observations: Observation[] = [];
  const approvals: Approval[] = [];
  const identities: CanonicalIdentityReceipt[] = [];
  let person: string | undefined;
  for (const office of offices) {
    const s = office.identityScope;
    const identity = validateCanonicalIdentityReceipt(await tx.identity(office), s, access.actorId, access.authorizationDate);
    requireCurrent(identity.status === 'available');
    const r = identity.receipt;
    identities.push(r);
    requireCurrent((person === undefined || person === r.personId) && String(r.assignment.version) === office.assignmentRevision
      && String(r.employment.version) === office.employmentRevision);
    person = r.personId;
  }
  for (const office of offices) {
    const s = office.identityScope;
    const approval = structuredClone(await tx.approval(office));
    requireCurrent(approval && approval.state === 'approved' && approval.approvalRevision.trim()
      && approval.office === office.office && approval.workDate === scope.date && approval.assignmentId === s.assignmentId
      && approval.assignmentRevision === office.assignmentRevision && approval.employmentRevision === office.employmentRevision
      && approval.bindingVersion === office.bindingVersion
      && approval.evidenceSnapshotRevision === office.request.evidenceSnapshotRevision);
    const actual = structuredClone(await tx.actual(office));
    requireCurrent(actual && actual.office === office.office);
    approvals.push(approval);
    observations.push(actual);
  }
  const comparison = compareMultiOfficeActualDay(true, { ...roster, offices }, observations);
  requireCurrent(comparison.state === 'comparison-only'
    && comparison.offices.every((office, i) => same(office.candidate, approvals[i].candidate)));
  const snapshot: Snapshot = { scope, modeVersion, resultVersion, comparison,
    approvals: approvals.map(({ office, assignmentId, bindingVersion, approvalRevision }) =>
      ({ office, assignmentId, bindingVersion, approvalRevision })) };
  return { snapshot, identities };
}

export async function refreshMultiOfficeDay(input: unknown, boundary: MultiOfficeBoundary<Writer>) {
  try {
    if (boundary.enabled() !== true) return unavailable;
    const scope = Object.freeze(targetSchema.parse(input));
    return await boundary.transaction(scope, async tx => {
      const access = await authorize(tx, scope, 'recalculate');
      const { snapshot: next, identities } = await collect(tx, access);
      const previous = await tx.latest(scope);
      if (previous) {
        requireCurrent(same(previous.scope, scope) && version.safeParse(previous.resultVersion).success
          && previous.resultVersion <= next.resultVersion);
        if (previous.resultVersion === next.resultVersion) requireCurrent(same(previous, next));
        for (const [i, approval] of next.approvals.entries()) {
          const old = previous.approvals.findIndex(p => p.office === approval.office
            && p.approvalRevision === approval.approvalRevision);
          if (old >= 0) requireCurrent(same(previous.approvals[old], approval)
            && same(previous.comparison.offices[old], next.comparison.offices[i]));
        }
      }
      requireCurrent(same(access, await authorize(tx, scope, 'recalculate')));
      const second = await collect(tx, access);
      requireCurrent(same(next, second.snapshot) && identities.every((r, i) => sameCanonicalIdentity(r, second.identities[i])));
      const replay = previous?.resultVersion === next.resultVersion;
      requireCurrent(same(access, await authorize(tx, scope, 'recalculate')) && boundary.enabled() === true);
      if (!replay) requireCurrent(await tx.appendIfCurrent(access, previous?.resultVersion ?? null, next) === true);
      requireCurrent(same(next, await tx.latest(scope)));
      requireCurrent(await tx.audit(access, replay ? 'replay' : 'append') === true);
      requireCurrent(same(access, await authorize(tx, scope, 'recalculate')) && boundary.enabled() === true);
      return { status: 'comparison-only' } as const;
    });
  } catch {
    return unavailable;
  }
}

export async function readMultiOfficeTotal(input: unknown, boundary: MultiOfficeBoundary<Reader>) {
  try {
    if (boundary.enabled() !== true) return unavailable;
    const scope = Object.freeze(targetSchema.parse(input));
    return await boundary.transaction(scope, async tx => {
      const access = await authorize(tx, scope, 'view-employer-total');
      const row = projection.parse(await tx.minimumTotals(access));
      requireCurrent(same(row.scope, scope) && row.modeVersion === access.modeVersion
        && row.resultVersion === access.resultVersion && row.dailyExcessSeconds <= row.workedSeconds);
      requireCurrent(await tx.audit(access, 'read-total') === true);
      requireCurrent(same(access, await authorize(tx, scope, 'view-employer-total')) && boundary.enabled() === true);
      return { status: 'comparison-only', workedSeconds: row.workedSeconds, dailyExcessSeconds: row.dailyExcessSeconds } as const;
    });
  } catch {
    return unavailable;
  }
}
