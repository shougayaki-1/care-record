import 'server-only';

import { checkAttendanceReadAccess, type AttendanceReadSelection, type ResolveAttendanceReadEvidence } from '../access/readAccess';
import { applySyntheticException } from '../synthetic/exceptionReview';
import { planVisitGapReview, type VisitGapReviewInput } from './planVisitGapReview';

type AccessEvidence = NonNullable<Awaited<ReturnType<ResolveAttendanceReadEvidence>>>;
type Scope = VisitGapReviewInput['expected']['scope'];
type Entries = Parameters<typeof applySyntheticException>[0];
type GapCandidate = Omit<VisitGapReviewInput, 'enabled'>;

export type VisitGapQueueSelection = Readonly<{
  read: AttendanceReadSelection;
  scope: Scope;
  exceptionScopeKey: string;
}>;

export type VisitGapQueueCurrent = Readonly<{
  selection: VisitGapQueueSelection;
  access: AccessEvidence;
  grantVersion: number;
  sourceRevision: string;
  templateRevision: string;
  queueRevision: string;
}>;

export type VisitGapQueueSnapshot = Readonly<{
  selection: VisitGapQueueSelection;
  sourceRevision: string;
  templateRevision: string;
  queueRevision: string;
  completeness: 'verified_current_scope' | 'unknown';
  persisted: Entries;
  candidates: readonly GapCandidate[];
}>;

export type VisitGapQueuePorts = Readonly<{
  readCurrent: (selection: VisitGapQueueSelection) => Promise<VisitGapQueueCurrent | null>;
  // Supply an authenticated #288 exact selected-source read and current,
  // scoped exception inventory, never projected guesses or caller fact flags.
  readSnapshot: (selection: VisitGapQueueSelection) => Promise<VisitGapQueueSnapshot | null>;
}>;

export type VisitGapQueueItem = Readonly<{
  key: string;
  startSecond: number;
  endSecond: number;
  priority: 'routine' | 'urgent';
  dueSecond: number | null;
  seen: boolean;
  resolved: boolean;
  proposal: 'travel-candidate' | 'manual-candidate' | 'unclassified';
}>;
export type VisitGapQueueView =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'available'; items: readonly VisitGapQueueItem[] }>;

const unavailable = { status: 'unavailable' } as const;
const scopeFields = ['tenantId', 'organizationId', 'employerId', 'staffId'] as const;
function key(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}
function sameScope(a: Scope, b: Scope | undefined): boolean {
  return !!a && !!b && scopeFields.every(k => key(a[k]) && a[k] === b[k]);
}
function sameSelection(a: VisitGapQueueSelection, b: VisitGapQueueSelection | undefined): boolean {
  return !!b?.read && a.read.actorKey === b.read.actorKey && a.read.scopeKey === b.read.scopeKey
    && a.read.channel === b.read.channel && a.read.capability === b.read.capability && a.read.projection === b.read.projection
    && a.exceptionScopeKey === b.exceptionScopeKey && sameScope(a.scope, b.scope);
}
function selected(input: VisitGapQueueSelection): boolean {
  return !!input?.read && (input.read.channel === 'web' || input.read.channel === 'api')
    && input.read.capability === 'view-own' && input.read.projection === 'comparison'
    && key(input.read.actorKey) && key(input.read.scopeKey) && key(input.exceptionScopeKey)
    && sameScope(input.scope, input.scope);
}
function sameRevisions(a: VisitGapQueueCurrent, b: Pick<VisitGapQueueCurrent, 'sourceRevision' | 'templateRevision' | 'queueRevision'>) {
  return a.sourceRevision === b.sourceRevision && a.templateRevision === b.templateRevision && a.queueRevision === b.queueRevision;
}
async function authorize(selection: VisitGapQueueSelection, ports: VisitGapQueuePorts) {
  const read = await ports.readCurrent(selection);
  if (!read) return null;
  const current = structuredClone(read);
  if (!sameSelection(selection, current.selection) || !Number.isSafeInteger(current.grantVersion) || current.grantVersion < 1
    || ![current.sourceRevision, current.templateRevision, current.queueRevision].every(key)
    || current.access.mode !== 'comparison') return null;
  const access = await checkAttendanceReadAccess(selection.read, async () => current.access);
  return access.status === 'policy-passes' && access.projection === 'existing-scope' ? current : null;
}
function projectSnapshot(selection: VisitGapQueueSelection, current: VisitGapQueueCurrent, snapshot: VisitGapQueueSnapshot):
  readonly VisitGapQueueItem[] | null {
  if (snapshot.completeness !== 'verified_current_scope'
    || !sameSelection(selection, snapshot.selection) || !sameRevisions(current, snapshot)
    || !Array.isArray(snapshot.persisted) || !Array.isArray(snapshot.candidates)) return null;

  let entries: Entries = snapshot.persisted;
  const causes = new Set<string>();
  for (const entry of entries) {
    if (entry?.scope !== selection.exceptionScopeKey || !key(entry.cause) || !key(entry.revision)
      || causes.has(entry.cause) || !Number.isSafeInteger(entry.observationGeneration) || entry.observationGeneration < 1
      || typeof entry.seen !== 'boolean' || typeof entry.resolved !== 'boolean' || !Array.isArray(entry.supersededRevisions)
      || !entry.supersededRevisions.every(key)) return null;
    causes.add(entry.cause);
  }
  const candidates = new Map<string, Omit<VisitGapQueueItem, 'key' | 'seen' | 'resolved'>>();
  const proposalProof = new Map<string, string>();
  for (const row of snapshot.candidates) {
    if (!sameScope(selection.scope, row?.expected?.scope) || row.expected.exceptionScopeKey !== selection.exceptionScopeKey
      || row.expected.readRevision !== current.sourceRevision || row.expected.templateRevision !== current.templateRevision) return null;
    const review = planVisitGapReview({ ...row, enabled: true });
    if (review.status === 'not-an-unconfirmed-gap') continue;
    if (review.status !== 'review-required') return null;

    const { exception, gap, proposal } = review;
    const previous = entries.find(entry => entry.cause === exception.cause);
    const observed = applySyntheticException(entries, {
      action: 'observe', observation: exception, expectedPreviousRevision: previous?.revision ?? null,
    });
    if (observed.status !== 'applied' && observed.status !== 'unchanged') return null;
    const item = { ...gap, priority: exception.priority, dueSecond: exception.dueSecond, proposal: proposal.kind };
    // Accept equivalent repeated observations, but never replace the selected
    // proposal with an unrelated observation for the same pair within a read.
    const proof = JSON.stringify(proposal);
    const duplicate = candidates.get(exception.cause);
    if (duplicate && (observed.status !== 'unchanged'
      || duplicate.startSecond !== item.startSecond || duplicate.endSecond !== item.endSecond
      || proposalProof.get(exception.cause) !== proof)) return null;
    candidates.set(exception.cause, item);
    proposalProof.set(exception.cause, proof);
    entries = observed.entries; // in-memory projection only, no persistence
  }
  // A verified month must reconcile any still-open persisted cause to a
  // current observed candidate. An unresolved orphan is not an empty queue.
  if (snapshot.persisted.some(entry => !entry.resolved && !candidates.has(entry.cause))) return null;

  const items: Omit<VisitGapQueueItem, 'key'>[] = [];
  for (const [cause, item] of candidates) {
    const entry = entries.find(row => row.cause === cause);
    if (!entry) return null;
    items.push({ ...item, seen: entry.seen, resolved: entry.resolved });
  }
  items.sort((a, b) => a.startSecond - b.startSecond || a.endSecond - b.endSecond);
  return items.map((item, index) => ({ ...item, key: `gap-${index}` }));
}

/** Unwired server entry point for the #289 staff review page. Read-only and
 * OFF without the independent #285 self-authority and #288 source providers.
 * No workspace detail grants, persisted observation/resolve action or notice.
 */
export async function readVisitGapExceptionQueue(input: VisitGapQueueSelection,
  ports?: VisitGapQueuePorts): Promise<VisitGapQueueView> {
  try {
    if (!ports || !selected(input)) return unavailable;
    const { actorKey, scopeKey, channel, capability, projection } = input.read;
    const { tenantId, organizationId, employerId, staffId } = input.scope;
    const selection = Object.freeze({
      read: Object.freeze({ actorKey, scopeKey, channel, capability, projection }),
      scope: Object.freeze({ tenantId, organizationId, employerId, staffId }),
      exceptionScopeKey: input.exceptionScopeKey,
    });
    const before = await authorize(selection, ports);
    if (!before) return unavailable;
    const snapshot = await ports.readSnapshot(selection);
    if (!snapshot) return unavailable;
    const result = projectSnapshot(selection, before, snapshot);
    if (!result) return unavailable;
    const latest = await authorize(selection, ports);
    if (!latest || !sameRevisions(before, latest) || before.grantVersion !== latest.grantVersion
      || before.access.modeVersion !== latest.access.modeVersion || before.access.resultVersion !== latest.access.resultVersion) {
      return unavailable;
    }
    return { status: 'available', items: result };
  } catch {
    return unavailable;
  }
}
