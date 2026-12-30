import 'server-only';

import type { OwnApprovedIntervals } from '@/features/attendance-v2/self-actuals/ownApprovedIntervals';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted as permitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace as readWorkspace } from './me/readSelfAttendanceWorkspace';
import { checkManualClockIntervals, isManualWorkDate } from './me/manual/manualIntervalInput';
import { readPendingReviewPage, type PendingReviewPorts, type parsePendingSearch } from './initial-reviews/workbench/pendingReviewWeb';
import { correctionInput, parseCorrection, reason, recloseQueue, reopenTicket, preparedReseal, recovered, reopened, ref,
  type CorrectionOutcome, type CorrectionTarget, type ManualCorrectionView } from './manualRevisionContract';

type Workspace = NonNullable<Awaited<ReturnType<typeof readWorkspace>>>;
type Lane = 'correction' | 'reopen' | 'reclose';
type Pin<L extends Lane, K> = Readonly<{ lane: L; target: K; workspace: string; snapshot: string }>;
type CorrectionPin = Pin<'correction', CorrectionTarget>;
type ReopenPin = Pin<'reopen', string>;
type ResealPin = Pin<'reclose', { periodStart: string; caseId: string; afterCaseId?: string }>;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const workspaceKey = (w: Workspace) => digest([w.actorId, w.organizationId, w.sessionId]);
async function workspace(expected?: string) {
  if (!permitted()) return null;
  const w = await readWorkspace();
  if (!permitted() || !w || (expected !== undefined && workspaceKey(w) !== expected)) return null;
  return w;
}

async function fresh<T>(fetch: (w: Workspace) => Promise<T | null>, expected?: { workspace: string; snapshot: string },
  currentWorkspace = workspace) {
  const w = await currentWorkspace(expected?.workspace);
  if (!w) return null;
  const key = workspaceKey(w);
  const first = await fetch(w);
  if (!first || (expected && digest(first) !== expected.snapshot) || !await currentWorkspace(key)) return null;
  const value = await fetch(w);
  if (!value || digest(value) !== digest(first) || !await currentWorkspace(key)) return null;
  return { value, actor: w, binding: { workspace: key, snapshot: digest(value) } };
}

function correctionArgs(organizationId: string, target: CorrectionTarget) {
  return 'workDate' in target ? { p_organization_id: organizationId, p_work_date: target.workDate }
    : { p_organization_id: organizationId, p_case_id: target.caseId };
}

const held = z.strictObject({ status: z.literal('held') });
async function queryCorrection(w: Workspace, target: CorrectionTarget) {
  const db = await createSessionClient();
  if (!permitted()) return 'denied' as const;
  const { data, error } = await db.rpc('read_attendance_v2_manual_revision', correctionArgs(w.organizationId, target));
  if (error || !permitted()) return 'denied' as const;
  if (held.safeParse(data).success) return 'held' as const;
  return parseCorrection(data, target) ?? 'denied' as const;
}

async function readCorrection(w: Workspace, target: CorrectionTarget) {
  const result = await queryCorrection(w, target);
  return typeof result === 'string' ? null : result;
}

// Only the independent current correction grant admits navigation.
export async function readOwnCorrectionEntry(): Promise<boolean> {
  try {
    const read = await fresh(async w => {
      const db = await createSessionClient();
      if (!permitted()) return null;
      const { data, error } = await db.rpc('read_attendance_v2_own_correction_admission', { p_organization_id: w.organizationId });
      return !error && permitted() && data === true ? true : null;
    });
    return read?.value === true;
  } catch { return false; }
}

// A verified day alone grants no access to the correction workflow.
export async function canCorrectApprovedDay(source: Workspace, workDate: string, modeVersion: number,
  day: Extract<OwnApprovedIntervals, { state: 'approved' }>) {
  if (!isManualWorkDate(workDate)) return false;
  try {
    const read = await fresh(w => workspaceKey(w) === workspaceKey(source)
      ? readCorrection(w, { workDate }) : Promise.resolve(null));
    const revision = read?.value;
    if (!revision?.canSubmit || revision.heldForReseal || revision.modeVersion !== modeVersion ||
        revision.previousApprovedSeconds !== day.workedSeconds ||
        (revision.state !== 'approved' && revision.state !== 'withdrawn') ||
        revision.intervals.length !== day.intervals.length) return false;
    const midnight = Date.parse(workDate + 'T00:00:00+09:00') / 1000;
    return revision.intervals.every((row, i) => row.kind === day.intervals[i].kind &&
      row.startSecond === midnight + day.intervals[i].startSecond &&
      row.endSecond === midnight + day.intervals[i].endSecond);
  } catch { return false; }
}

export async function prepareManualCorrection(target: CorrectionTarget) {
  if ('workDate' in target ? !isManualWorkDate(target.workDate) : !ref.safeParse(target.caseId).success) return null;
  try {
    const read = await fresh(w => readCorrection(w, target));
    if (!read) return null;
    const { workDate, state, previousApprovedSeconds, proposedSeconds, reason, canSubmit, canWithdraw, canReview, workerLabel, rows, heldForReseal } = read.value;
    const view: ManualCorrectionView = { workDate, state, previousApprovedSeconds, proposedSeconds, reason, canSubmit, canWithdraw, canReview, workerLabel, rows, heldForReseal };
    return { view, pin: { lane: 'correction', target, ...read.binding } satisfies CorrectionPin };
  } catch { return null; }
}

// A pending list identifies a case, not a particular submission. Compare the
// full page and every separately authorized revision twice, including their
// versions, so a withdrawal/resubmission cannot silently reuse a preview.
export async function prepareCorrectionApproval(
  query: NonNullable<ReturnType<typeof parsePendingSearch>>, pending: PendingReviewPorts,
) {
  if (!pending.permitted()) return null;
  try {
    const read = await fresh(async w => {
      const key = workspaceKey(w);
      const page = await readPendingReviewPage({
        ...pending,
        async readWorkspace() {
          const current = await pending.readWorkspace();
          return current && workspaceKey(current) === key ? current : null;
        },
      }, query);
      if (!page || !permitted()) return null;
      const rows = [];
      for (const item of page.cases) {
        if (item.kind !== 'correction') continue;
        const target = { caseId: item.caseId };
        const revision = await readCorrection(w, target);
        if (!revision?.canReview || revision.state !== 'pending' || revision.heldForReseal ||
            revision.proposedSeconds === null || revision.reason === null ||
            revision.workDate !== item.workDate || revision.workerLabel !== item.workerLabel ||
            !pending.permitted() || !await workspace(key)) return null;
        rows.push({
          caseId: item.caseId, workDate: item.workDate, workerLabel: item.workerLabel,
          intervals: revision.rows, previousApprovedSeconds: revision.previousApprovedSeconds,
          proposedSeconds: revision.proposedSeconds, reason: revision.reason,
          pin: { lane: 'correction', target, workspace: key, snapshot: digest(revision) } satisfies CorrectionPin,
        });
      }
      return { page, rows };
    });
    if (!read || !pending.permitted()) return null;
    const { page, rows } = read.value;
    return { rows, initialCount: page.cases.length - rows.length, next: page.nextCaseId };
  } catch { return null; }
}

// Navigation only. The month and the correction use separate grants, but must
// agree on the active session, mode and the public facts of this selected day.
export async function readOwnCorrectionNavigation(monthWorkspace: Workspace, modeVersion: number, day: Readonly<{
  date: string; previousApprovedSeconds?: number;
} & ({ state: 'remanded' } | { state: 'pending'; seconds: number })>) {
  if (!isManualWorkDate(day.date)) return 'unavailable';
  const subject = workspaceKey(monthWorkspace);
  // An unavailable receipt hides only the link. A lost scope at any checkpoint
  // invalidates the whole month, even if the original session later returns.
  const inScope = () => workspace(subject).catch(() => null);
  const current = await inScope();
  if (!current) return 'scope-changed';
  const target = { workDate: day.date };
  const first = await readCorrection(current, target).catch(() => null);
  if (!await inScope()) return 'scope-changed';
  if (!first) return 'unavailable';
  const value = await readCorrection(current, target).catch(() => null);
  if (!await inScope()) return 'scope-changed';
  if (!value || digest(value) !== digest(first)) return 'unavailable';
  if (value.modeVersion !== modeVersion || value.state !== day.state
      || value.previousApprovedSeconds !== (day.previousApprovedSeconds ?? null)) return 'unavailable';
  const allowed = day.state === 'remanded' ? value.canSubmit : value.canWithdraw && value.proposedSeconds === day.seconds;
  return allowed ? 'available' : 'unavailable';
}

const success = z.strictObject({ status: z.literal('confirmed'), action: z.enum(['submit', 'withdraw', 'approve', 'remand']),
  version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) });
const notApplied = z.strictObject({ status: z.enum(['held', 'changed', 'denied']) });
export async function writeManualCorrection(pin: CorrectionPin, command: unknown): Promise<CorrectionOutcome> {
  const result = await dispatchManualCorrection(pin, command, 'individual');
  return result === 'denied' ? 'held' : result;
}

async function dispatchManualCorrection(pin: CorrectionPin, command: unknown,
  mode: 'individual' | 'selection'): Promise<CorrectionOutcome | 'denied'> {
  const parsed = correctionInput.safeParse(command);
  if (!parsed.success || !permitted()) return 'held';
  const input = parsed.data;
  let dispatched = false;
  try {
    // Keep the first failure even if the session recovers by the next read.
    // Legacy individual review maps unavailable reads to 'changed'. A batch
    // must stop on denial, but can skip one stale or held submission.
    let failed: 'changed' | 'denied' | 'held' = 'changed';
    const read = await fresh(async w => {
      const result = await queryCorrection(w, pin.target);
      if (typeof result !== 'string') return result;
      failed = result;
      return null;
    }, pin, async key => {
      const current = await workspace(key);
      if (!current) failed = 'denied';
      return current;
    });
    if (!read) return mode === 'selection' ? failed : 'changed';
    const c = read.value;
    if (input.action === 'submit' ? !c.canSubmit : input.action === 'withdraw' ? !c.canWithdraw : !c.canReview) return 'held';
    const checked = input.action === 'submit' ? checkManualClockIntervals(c.workDate, input.rows) : null;
    if (checked && 'issue' in checked) return 'held';
    const db = await createSessionClient();
    if (!await workspace(pin.workspace)) return mode === 'selection' ? 'denied' : 'changed';
    dispatched = true;
    const { data, error } = await db.rpc('write_attendance_v2_manual_revision', {
      ...correctionArgs(read.actor.organizationId, pin.target),
      p_expected: { version: c.version, sourceRevision: c.sourceRevision, modeVersion: c.modeVersion, policyVersion: c.policyVersion, scope: c.scope },
      p_request_id: input.requestId, p_action: input.action,
      ...('reason' in input ? { p_reason: input.reason } : {}),
      ...(checked ? { p_intervals: checked.intervals.map(i => ({ ...i })), p_confirm_complete: true } : {}),
    });
    if (error || !await workspace(pin.workspace)) return 'unknown';
    const out = success.safeParse(data);
    if (out.success && out.data.action === input.action && out.data.version > c.version) {
      return ({ submit: 'submitted', withdraw: 'withdrawn', remand: 'remanded', approve: 'approved' } as const)[input.action];
    }
    const denied = notApplied.safeParse(data);
    return denied.success ? denied.data.status : 'unknown';
  } catch { return dispatched ? 'unknown' : mode === 'selection' ? 'denied' : 'held'; }
}

// One server-bound approval per selection. A changed case does not prevent
// the next independent review, but a workspace change must end the batch.
export async function approveSelectedCorrection(pin: CorrectionPin, requestId: string) {
  if (!('caseId' in pin.target) || !permitted()) return 'denied';
  const result = await dispatchManualCorrection(pin, { action: 'approve', requestId }, 'selection');
  if (result === 'approved' || result === 'unknown' || result === 'denied') return result;
  if (!await workspace(pin.workspace)) return 'denied';
  return result === 'changed' ? 'changed' : 'held';
}

async function readReopen(w: Workspace, caseId: string) {
  const db = await createSessionClient();
  if (!permitted()) return null;
  const { data, error } = await db.rpc('read_attendance_v2_month_reopen', { p_organization_id: w.organizationId, p_case_id: caseId });
  if (error || !permitted()) return null;
  const ready = reopenTicket.safeParse(data);
  if (ready.success) return ready.data.reviewId === caseId ? ready.data : null;
  const terminal = z.strictObject({ status: z.enum(['historical', 'held']) }).safeParse(data);
  if (terminal.success) return terminal.data;
  const after = z.strictObject({ status: z.literal('reopened'), periodStart: z.iso.date(), referenceId: ref }).safeParse(data);
  return after.success ? { status: after.data.status } : null;
}

function visibleChange({ workDate, oldSeconds, newSeconds }: { workDate: string; oldSeconds: number; newSeconds: number }) {
  return { workDate, oldSeconds, newSeconds };
}

export async function prepareMonthReopen(caseId: string) {
  if (!ref.safeParse(caseId).success) return null;
  try {
    const read = await fresh(w => readReopen(w, caseId));
    if (!read) return null;
    if (read.value.status !== 'ready') return { status: read.value.status };
    const { workerLabel, officeLabel, periodStart, canReauthenticateWithPassword } = read.value;
    // The server binding covers every approval version, including days
    // with unchanged totals. Only the dates and durations are for display.
    const detail = 'changes' in read.value ? { changes: read.value.changes.map(visibleChange) } : visibleChange(read.value);
    return { status: 'ready' as const, view: { workerLabel, officeLabel, periodStart, ...detail, canReauthenticateWithPassword,
      ...('recovery' in read.value ? { recovery: true as const } : {}) },
      pin: { lane: 'reopen', target: caseId, ...read.binding } satisfies ReopenPin };
  } catch { return null; }
}

export type ReopenOutcome = 'idle' | 'reopened' | 'recovered' | 'held' | 'unknown';
export async function reopenAttendanceMonth(pin: ReopenPin, previous: ReopenOutcome, form: FormData): Promise<ReopenOutcome> {
  if (!permitted() || previous !== 'idle' || !(form instanceof FormData) || [...form.keys()].length !== 2) return 'held';
  const pass = z.string().min(1).max(1024).safeParse(form.get('password'));
  const why = reason.safeParse(form.get('reason'));
  if (form.getAll('password').length !== 1 || form.getAll('reason').length !== 1 || !pass.success || !why.success) return 'held';
  let dispatched = false;
  try {
    const read = await fresh(w => readReopen(w, pin.target), pin);
    if (!read || read.value.status !== 'ready' || !read.value.canReauthenticateWithPassword) return 'held';
    const { token } = await issueAttendanceV2PrivilegeDecisionReauth(pass.data, {
      organizationId: read.actor.organizationId, decisionId: read.value.decisionId, reviewId: read.value.reviewId,
    });
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) return 'held';
    const now = await fresh(w => readReopen(w, pin.target), pin);
    if (!now || now.value.status !== 'ready') return 'held';
    const db = await createSessionClient();
    if (!await workspace(pin.workspace)) return 'held';
    dispatched = true;
    const { data, error } = await db.rpc('confirm_attendance_v2_month_reopen', {
      p_organization_id: now.actor.organizationId, p_case_id: pin.target, p_decision_id: now.value.decisionId,
      p_expected_pin: now.value.pin, p_proof: token, p_reason: why.data,
    });
    if (error || !await workspace(pin.workspace)) return 'unknown';
    if ('recovery' in now.value) {
      const receipt = recovered.safeParse(data);
      if (receipt.success && receipt.data.referenceId === now.value.decisionId) return 'recovered';
    } else if (reopened.safeParse(data).success) return 'reopened';
    return z.strictObject({ status: z.literal('held') }).safeParse(data).success ? 'held' : 'unknown';
  } catch { return dispatched ? 'unknown' : 'held'; }
}

async function readQueue(w: Workspace, periodStart: string, afterCaseId?: string) {
  const db = await createSessionClient();
  if (!permitted()) return null;
  const { data, error } = await db.rpc('list_attendance_v2_month_revisions_page', {
    p_organization_id: w.organizationId, p_period_start: periodStart,
    ...(afterCaseId ? { p_after_case_id: afterCaseId } : {}),
  });
  if (error || !permitted()) return null;
  const parsed = recloseQueue.safeParse(data);
  return parsed.success ? parsed.data : null;
}
export async function prepareResealQueue(periodStart: string, afterCaseId?: string) {
  if (!isManualWorkDate(periodStart) || !periodStart.endsWith('-01') ||
      (afterCaseId !== undefined && !ref.safeParse(afterCaseId).success)) return null;
  try {
    const read = await fresh(w => readQueue(w, periodStart, afterCaseId));
    if (!read || (afterCaseId && read.value.nextCaseId === afterCaseId)) return null;
    return {
      cases: read.value.cases.map(item => ({
        ...item, pin: { lane: 'reclose', target: { periodStart, caseId: item.caseId, ...(afterCaseId ? { afterCaseId } : {}) },
          ...read.binding } satisfies ResealPin,
      })),
      nextCaseId: read.value.nextCaseId,
    };
  } catch { return null; }
}

export async function requestAttendanceReseal(pin: ResealPin): Promise<{ status: 'prepared'; caseId: string } | { status: 'held' | 'unknown' }> {
  let dispatched = false;
  try {
    const read = await fresh(w => readQueue(w, pin.target.periodStart, pin.target.afterCaseId), pin);
    if (!read?.value.cases.some(c => c.caseId === pin.target.caseId && c.operation === 'reclose')) return { status: 'held' };
    const db = await createSessionClient();
    if (!await workspace(pin.workspace)) return { status: 'held' };
    dispatched = true;
    const { data, error } = await db.rpc('prepare_attendance_v2_month_reseal', {
      p_organization_id: read.actor.organizationId, p_prior_case_id: pin.target.caseId,
    });
    if (error || !await workspace(pin.workspace)) return { status: 'unknown' };
    const out = preparedReseal.safeParse(data);
    if (out.success) return out.data;
    return z.strictObject({ status: z.literal('held') }).safeParse(data).success ? { status: 'held' } : { status: 'unknown' };
  } catch { return { status: dispatched ? 'unknown' : 'held' }; }
}
