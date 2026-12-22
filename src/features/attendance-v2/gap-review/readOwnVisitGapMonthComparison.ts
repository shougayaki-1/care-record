import 'server-only';

import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '../access/selfReadContext';
import { jstCivilDate } from '../identity-canonical/formerAccess';
import {
  readVisitGapExceptionQueue,
  type VisitGapQueueCurrent,
  type VisitGapQueueSnapshot,
  type VisitGapQueueView,
} from './readVisitGapExceptionQueue';

const MONTH_INPUT = z.strictObject({ organizationId: z.uuid(), monthJst: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const MAX_MONTH_ROWS = 512;
const JST_SECONDS = 9 * 3600;
type SelfSelection = Readonly<{
  organizationId: string;
  actorId: string;
  legacyStaffId: string;
  authorizationDate: string;
  modeVersion: number;
  grantVersion: number;
  monthJst: string;
  fromSecond: number;
  untilSecond: number;
  fromDate: string;
  untilDateExclusive: string;
}>;
const descriptors = ['organizationId', 'actorId', 'legacyStaffId', 'authorizationDate', 'modeVersion', 'grantVersion',
  'monthJst', 'fromSecond', 'untilSecond', 'fromDate', 'untilDateExclusive'] as const;
type ScopedIdentity = VisitGapQueueCurrent['selection']['scope'];
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.iso.date();
const uuid = z.uuid();
// This is a purpose-limited projection of independently verified #509 facts.
// It is not the full identity receipt, never a provider, and proves neither
// visit approvals nor permission to the exception queue.
const canonicalBindingSchema = z.strictObject({
  organizationId: uuid, actorId: uuid, legacyStaffId: uuid,
  employerId: uuid, staffId: uuid, employmentContractId: uuid, assignmentId: uuid,
  authorizationDate: date, effectiveFrom: date, effectiveUntilExclusive: date.nullable(),
  employerVersion: version, staffVersion: version, employmentVersion: version, assignmentVersion: version,
  actorAccountVersion: version, actorAuthorityVersion: version, incidentVersion: version.nullable(),
});
type CanonicalBinding = Readonly<z.infer<typeof canonicalBindingSchema>>;
const canonicalFields = Object.keys(canonicalBindingSchema.shape) as (keyof CanonicalBinding)[];
type ScopedCurrent = Readonly<{ current: VisitGapQueueCurrent; identity: CanonicalBinding }>;
type CurrentRead = Readonly<{
  self: SelfSelection;
  scope: ScopedIdentity;
  identity: CanonicalBinding;
  scopeKey: string;
  exceptionScopeKey: string;
  sourceRevision: string;
  templateRevision: string;
  queueRevision: string;
  resultVersion: number;
}>;

export type OwnVisitGapMonthRepository = Readonly<{
  // A trusted same-session repository supplies independent canonical scope and
  // version authority, not RLS guesses, mutable overlap inference or browser facts.
  readCurrent: (self: SelfSelection) => Promise<CurrentRead | null>;
  readScoped: (self: SelfSelection, expected: VisitGapQueueCurrent) => Promise<Readonly<{
    self: SelfSelection;
    // Observed by the same authenticated scoped read as the queue snapshot;
    // not a copy of the caller's expected binding.
    identity: CanonicalBinding;
    snapshot: VisitGapQueueSnapshot;
  }> | null>;
}>;

const unavailable = { status: 'unavailable' } as const;

function monthWindow(monthJst: string) {
  const start = new Date(monthJst + '-01T00:00:00Z');
  const next = new Date(start.getTime());
  next.setUTCMonth(next.getUTCMonth() + 1);
  if (start.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999
    || !Number.isFinite(start.getTime()) || !Number.isFinite(next.getTime())) return null;
  return {
    fromSecond: start.getTime() / 1000 - JST_SECONDS, untilSecond: next.getTime() / 1000 - JST_SECONDS,
    fromDate: start.toISOString().slice(0, 10), untilDateExclusive: next.toISOString().slice(0, 10),
  };
}

const key = (token: unknown): token is string => typeof token === 'string' && token.length > 0 && token.length <= 256
  && token.trim() === token;
function sameSelf(a: SelfSelection, b: SelfSelection) {
  return !!b && descriptors.every(name => a[name] === b[name]);
}

function verifyBinding(self: SelfSelection, observed: unknown): CanonicalBinding | null {
  const parsed = canonicalBindingSchema.safeParse(observed);
  if (!parsed.success) return null;
  const binding = parsed.data;
  // A single-scope month does not cover a partial assignment or transfer.
  // Reconcile under independently verified windows rather than extend or guess
  // an effective range; that multi-scope provider is not installed.
  return binding.organizationId === self.organizationId && binding.actorId === self.actorId
    && binding.legacyStaffId === self.legacyStaffId && binding.authorizationDate === self.authorizationDate
    && binding.effectiveFrom <= self.fromDate
    && (binding.effectiveUntilExclusive === null || binding.effectiveUntilExclusive >= self.untilDateExclusive)
    ? binding : null;
}

function sameBinding(a: CanonicalBinding, b: CanonicalBinding): boolean {
  return canonicalFields.every(field => a[field] === b[field]);
}

function makeCurrent(self: SelfSelection, record: CurrentRead): ScopedCurrent | null {
  const identity = verifyBinding(self, record.identity);
  if (!identity || !sameSelf(self, record.self) || record.scope?.organizationId !== self.organizationId
    || record.scope.staffId !== identity.staffId || record.scope.employerId !== identity.employerId
    || ![record.scope.tenantId, record.scopeKey, record.exceptionScopeKey,
      record.sourceRevision, record.templateRevision, record.queueRevision].every(key)
    || !Number.isSafeInteger(record.resultVersion) || record.resultVersion < 1) return null;

  const selection: VisitGapQueueCurrent['selection'] = {
    read: { actorKey: self.actorId, scopeKey: record.scopeKey, capability: 'view-own', channel: 'web', projection: 'comparison' },
    scope: { tenantId: record.scope.tenantId, organizationId: self.organizationId, employerId: identity.employerId,
      staffId: identity.staffId },
    exceptionScopeKey: record.exceptionScopeKey,
  };
  const current: VisitGapQueueCurrent = {
    selection, grantVersion: self.grantVersion, sourceRevision: record.sourceRevision,
    templateRevision: record.templateRevision, queueRevision: record.queueRevision,
    access: {
      selection: selection.read, mode: 'comparison', modeVersion: self.modeVersion, resultVersion: record.resultVersion,
      actor: { active: true, officeMembership: true, grants: ['view-own'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: true },
    },
  };
  return { current, identity };
}

function covered(self: SelfSelection, snapshot: VisitGapQueueSnapshot) {
  if (!Array.isArray(snapshot?.candidates) || !Array.isArray(snapshot.persisted)
    || snapshot.candidates.length > MAX_MONTH_ROWS || snapshot.persisted.length > MAX_MONTH_ROWS) return false;
  return snapshot.candidates.every(candidate => {
    const previous = candidate?.observed?.previous, next = candidate?.observed?.next;
    return !!previous && !!next && [previous.startSecond, previous.endSecond, next.startSecond, next.endSecond]
      .every(value => Number.isSafeInteger(value) && value >= self.fromSecond && value <= self.untilSecond);
  });
}

/** Page adapter: only an office and JST month enter the action. The self grant,
 * tenant/employer mapping, selected visit-source scope, templates and queue
 * inventories are from independent trusted reads; an empty store is not proof.
 * The opt-in feature is OFF without both the real admission and repository.
 */
export async function readOwnVisitGapMonthComparison(input: Readonly<z.infer<typeof MONTH_INPUT>>,
  repository?: OwnVisitGapMonthRepository): Promise<VisitGapQueueView> {
  const repo = repository;
  if (!repo) return unavailable;
  try {
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const parsed = MONTH_INPUT.safeParse(input);
    if (!parsed.success) return unavailable;
    const { organizationId, monthJst } = parsed.data;
    const window = monthWindow(monthJst);
    const authorizationDate = jstCivilDate(new Date());
    if (!window || !authorizationDate) return unavailable;
    const stillPermitted = () => isAttendanceV2RuntimePermitted() && jstCivilDate(new Date()) === authorizationDate;

    const readCurrent = async () => {
      if (!stillPermitted()) return null;
      const admission = await readAttendanceV2SelfContext({ organizationId, projection: 'comparison' });
      if (!stillPermitted() || admission.status !== 'available-context' || admission.organizationId !== organizationId
        || admission.projection !== 'comparison' || admission.mode !== 'comparison'
        || !uuid.safeParse(admission.actorId).success || !uuid.safeParse(admission.staffId).success) return null;
      const self = Object.freeze({
        organizationId, actorId: admission.actorId, legacyStaffId: admission.staffId, authorizationDate,
        grantVersion: admission.grantVersion, modeVersion: admission.modeVersion, monthJst, ...window,
      });
      const read = await repo.readCurrent(self);
      if (!stillPermitted() || !read) return null;
      const scoped = makeCurrent(self, structuredClone(read));
      return scoped ? { self, ...scoped } : null;
    };

    const first = await readCurrent();
    if (!first) return unavailable;
    let admitted = false;
    const result = await readVisitGapExceptionQueue(first.current.selection, {
      async readCurrent() {
        if (!stillPermitted()) return null;
        if (!admitted) { admitted = true; return first.current; }
        const refreshed = await readCurrent();
        return refreshed && sameSelf(first.self, refreshed.self) && sameBinding(first.identity, refreshed.identity)
          ? refreshed.current : null;
      },
      async readSnapshot() {
        if (!stillPermitted()) return null;
        const bundle = await repo.readScoped(first.self, structuredClone(first.current));
        if (!stillPermitted() || !bundle) return null;
        const own = structuredClone(bundle);
        const identity = verifyBinding(first.self, own.identity);
        return identity && sameBinding(first.identity, identity)
          && sameSelf(first.self, own.self) && covered(first.self, own.snapshot) ? own.snapshot : null;
      },
    });
    return stillPermitted() ? result : unavailable;
  } catch {
    return unavailable;
  }
}
