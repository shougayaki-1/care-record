import 'server-only';

import { z } from 'zod';
import { readAttendanceV2SelfContext } from '../access/selfReadContext';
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
  staffId: string;
  modeVersion: number;
  grantVersion: number;
  monthJst: string;
  fromSecond: number;
  untilSecond: number;
}>;
const descriptors = ['organizationId', 'actorId', 'staffId', 'modeVersion', 'grantVersion',
  'monthJst', 'fromSecond', 'untilSecond'] as const;
type ScopedIdentity = VisitGapQueueCurrent['selection']['scope'];
type CurrentRead = Readonly<{
  self: SelfSelection;
  scope: ScopedIdentity;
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
    snapshot: VisitGapQueueSnapshot;
  }> | null>;
}>;

const unavailable = { status: 'unavailable' } as const;

function monthWindow(monthJst: string) {
  const start = new Date(monthJst + '-01T00:00:00Z');
  const next = new Date(start.getTime());
  next.setUTCMonth(next.getUTCMonth() + 1);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(next.getTime())) return null;
  return { fromSecond: start.getTime() / 1000 - JST_SECONDS, untilSecond: next.getTime() / 1000 - JST_SECONDS };
}

const key = (token: unknown): token is string => typeof token === 'string' && token.length > 0 && token.length <= 256
  && token.trim() === token;
function sameSelf(a: SelfSelection, b: SelfSelection) {
  return !!b && descriptors.every(name => a[name] === b[name]);
}

function makeCurrent(self: SelfSelection, record: CurrentRead): VisitGapQueueCurrent | null {
  if (!sameSelf(self, record.self) || record.scope?.organizationId !== self.organizationId
    || record.scope.staffId !== self.staffId || ![record.scope.tenantId, record.scope.employerId, record.scopeKey,
      record.exceptionScopeKey, record.sourceRevision, record.templateRevision, record.queueRevision].every(key)
    || !Number.isSafeInteger(record.resultVersion) || record.resultVersion < 1) return null;

  const selection: VisitGapQueueCurrent['selection'] = {
    read: { actorKey: self.actorId, scopeKey: record.scopeKey, capability: 'view-own', channel: 'web', projection: 'comparison' },
    scope: { tenantId: record.scope.tenantId, organizationId: self.organizationId, employerId: record.scope.employerId, staffId: self.staffId },
    exceptionScopeKey: record.exceptionScopeKey,
  };
  return {
    selection, grantVersion: self.grantVersion, sourceRevision: record.sourceRevision,
    templateRevision: record.templateRevision, queueRevision: record.queueRevision,
    access: {
      selection: selection.read, mode: 'comparison', modeVersion: self.modeVersion, resultVersion: record.resultVersion,
      actor: { active: true, officeMembership: true, grants: ['view-own'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: true },
    },
  };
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
    const parsed = MONTH_INPUT.safeParse(input);
    if (!parsed.success) return unavailable;
    const { organizationId, monthJst } = parsed.data;
    const window = monthWindow(monthJst);
    if (!window) return unavailable;

    const readCurrent = async () => {
      const admission = await readAttendanceV2SelfContext({ organizationId, projection: 'comparison' });
      if (admission.status !== 'available-context' || admission.organizationId !== organizationId
        || admission.projection !== 'comparison' || admission.mode !== 'comparison') return null;
      const self = Object.freeze({
        organizationId, actorId: admission.actorId, staffId: admission.staffId,
        grantVersion: admission.grantVersion, modeVersion: admission.modeVersion, monthJst, ...window,
      });
      const read = await repo.readCurrent(self);
      const current = read && makeCurrent(self, structuredClone(read));
      return current ? { self, current } : null;
    };

    const first = await readCurrent();
    if (!first) return unavailable;
    let admitted = false;
    return await readVisitGapExceptionQueue(first.current.selection, {
      async readCurrent() {
        if (!admitted) { admitted = true; return first.current; }
        const refreshed = await readCurrent();
        return refreshed && sameSelf(first.self, refreshed.self) ? refreshed.current : null;
      },
      async readSnapshot() {
        const bundle = await repo.readScoped(first.self, structuredClone(first.current));
        if (!bundle) return null;
        const own = structuredClone(bundle);
        return sameSelf(first.self, own.self) && covered(first.self, own.snapshot) ? own.snapshot : null;
      },
    });
  } catch {
    return unavailable;
  }
}
