import 'server-only';

import {
  projectSelfAttendanceView,
  type SelfAttendanceProjectionInput,
  type SelfAttendanceSourceSnapshot,
} from '@/features/attendance-v2/self-service/projectSelfAttendanceView';
import type { SelfAttendanceView } from '@/features/attendance-v2/self-service/SelfAttendanceDashboard';
import { resolveSelfAttendanceMonth, type SelfAttendanceMonth } from './selfAttendanceMonth';

type Request = SelfAttendanceProjectionInput['request'];
type Decision = Extract<NonNullable<SelfAttendanceProjectionInput['decision']>, { state: 'authorized_self_read' }>;

export type CurrentSelfAttendanceScope = Readonly<{
  actorId: string;
  scope: Request['scope'];
  mode: 'formal';
  projection: 'current';
  modeVersion: number;
  grantVersion: number;
}>;

type ScopedSnapshot = Readonly<{
  binding: CurrentSelfAttendanceScope;
  snapshotVersion: number;
  headVersion: number;
  snapshot: SelfAttendanceSourceSnapshot;
}>;

type CurrentReceipt = Readonly<{
  binding: CurrentSelfAttendanceScope;
  period: Request['period'];
  snapshotVersion: number;
  headVersion: number;
  currentRevisions: Decision['currentRevisions'];
}>;

export type SelfAttendancePageReads = Readonly<{
  // Dependencies must come from a session-backed server read, not a token or
  // organization/staff selector supplied to this page by the browser.
  resolveCurrentSelfScope: () => Promise<CurrentSelfAttendanceScope | null>;
  readScopedPeriod: (binding: CurrentSelfAttendanceScope, period: Request['period']) => Promise<ScopedSnapshot | null>;
  recheckScopedPeriod: (binding: CurrentSelfAttendanceScope, period: Request['period']) => Promise<CurrentReceipt | null>;
}>;

type SourceReady = Extract<SelfAttendanceView, { state: 'ready' }>;
type ReadyWithoutFormalTotals = Omit<SourceReady, 'attendance'> & Readonly<{
  attendance: Exclude<SourceReady['attendance'], { state: 'current' }>;
  requiredApprovalsUnverified?: true;
}>;
type VisibleView = ReadyWithoutFormalTotals | Readonly<{ state: 'failed' }>;
export type SelfAttendancePageResult =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'visible'; month: SelfAttendanceMonth; view: VisibleView }>;

const unavailable = { state: 'unavailable' } as const;

function exactScope(actual: Request['scope'] | undefined, expected: Request['scope']): boolean {
  return actual?.tenantId === expected.tenantId && actual?.organizationId === expected.organizationId &&
    actual?.staffId === expected.staffId;
}

function validKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function version(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function snapshotBinding(input: CurrentSelfAttendanceScope | null): CurrentSelfAttendanceScope | null {
  if (!input || input.mode !== 'formal' || input.projection !== 'current' || !validKey(input.actorId) ||
    !version(input.modeVersion) || !version(input.grantVersion) ||
    !input.scope || ![input.scope.organizationId, input.scope.tenantId, input.scope.staffId].every(validKey)) return null;
  const { actorId, mode, projection, modeVersion, grantVersion, scope: { tenantId, organizationId, staffId } } = input;
  return Object.freeze({ actorId, mode, projection, modeVersion, grantVersion, scope: Object.freeze({
    tenantId, organizationId, staffId,
  }) });
}

function sameBinding(observed: CurrentSelfAttendanceScope | null | undefined, expected: CurrentSelfAttendanceScope): boolean {
  return observed?.actorId === expected.actorId && observed.mode === expected.mode &&
    observed.projection === expected.projection && observed.modeVersion === expected.modeVersion &&
    observed.grantVersion === expected.grantVersion && exactScope(observed.scope, expected.scope);
}

function samePeriod(observed: Request['period'] | undefined, expected: Request['period']): boolean {
  return observed?.startDate === expected.startDate && observed?.endDate === expected.endDate;
}

/** Server-only orchestration for the current month's self-service page. */
export async function readSelfAttendancePage(
  queryMonth: string | string[] | undefined,
  now: Date,
  reads: SelfAttendancePageReads,
): Promise<SelfAttendancePageResult> {
  const month = resolveSelfAttendanceMonth(queryMonth, now);
  if (!month) return unavailable;
  try {
    const binding = snapshotBinding(await reads.resolveCurrentSelfScope());
    if (!binding) return unavailable;
    const period = Object.freeze({ ...month.period });
    const response = await reads.readScopedPeriod(binding, period);
    if (!response) {
      // A missing/unavailable DB observation proves neither empty work nor a
      // right to read it. Only a still-authorized page can show a neutral error.
      const current = await reads.resolveCurrentSelfScope();
      return sameBinding(current, binding) ? { state: 'visible', month, view: { state: 'failed' } } : unavailable;
    }
    if (!sameBinding(response.binding, binding) || !version(response.snapshotVersion) || !version(response.headVersion) ||
      !response.snapshot || !samePeriod(response.snapshot.period, period) ||
      !exactScope(response.snapshot.scope, binding.scope)) return unavailable;

    // Do not return a view after a scope, feature, permission, or source-head change.
    const receipt = await reads.recheckScopedPeriod(binding, period);
    if (!receipt || !sameBinding(receipt.binding, binding) || !samePeriod(receipt.period, period) ||
      receipt.snapshotVersion !== response.snapshotVersion || receipt.headVersion !== response.headVersion) return unavailable;
    const view = projectSelfAttendanceView({
      currentReadEnabled: true,
      request: { scope: binding.scope, period },
      decision: {
        state: 'authorized_self_read',
        scope: receipt.binding.scope,
        actorScope: binding.scope,
        period: receipt.period,
        currentRevisions: receipt.currentRevisions,
      },
      snapshot: response.snapshot,
    });
    // A coherent source head is not evidence that every required approval has
    // completed (#281 §10 Q20). Remove current amounts before serializing the
    // page; retaining a provisional number under a formal label would be wrong.
    // Scheduled entries and application status are read independently.
    if (view.state !== 'ready') return { state: 'visible', month, view: { state: 'failed' } };
    const safeView: ReadyWithoutFormalTotals = view.attendance.state === 'current'
      ? { ...view, attendance: { state: 'unavailable' }, requiredApprovalsUnverified: true }
      : { ...view, attendance: view.attendance };
    return { state: 'visible', month, view: safeView };
  } catch {
    return unavailable;
  }
}
