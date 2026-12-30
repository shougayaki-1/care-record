import { z } from 'zod';
import { isManualWorkDate, checkManualClockIntervals, type ManualClockInterval } from './me/manual/manualIntervalInput';

const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const seconds = z.number().int().min(1).max(86400);
const day = z.string().refine(isManualWorkDate);
const uuid = z.uuid();
const label = z.string().min(1).max(120).refine(value => value === value.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value));
export const reason = z.string().trim().refine(value => value.length > 0 && Array.from(value).length <= 500
  && new TextEncoder().encode(value).length <= 2000 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value));
const interval = z.strictObject({ kind: z.enum(['work', 'break']), startSecond: z.number().int().safe(), endSecond: z.number().int().safe() });
const clockInterval = z.strictObject({ kind: z.enum(['work', 'break']), from: z.string().max(8), until: z.string().max(8) });
const ownScope = z.strictObject({ grantVersion: version, bindingVersion: version });
const reviewScope = z.strictObject({ viewGrantVersion: version, approveGrantVersion: version })
  .refine(x => x.viewGrantVersion !== x.approveGrantVersion);
const correction = z.strictObject({
  status: z.literal('ready'), workDate: day, state: z.enum(['pending', 'approved', 'remanded', 'withdrawn']),
  caseId: uuid, sourceRevision: version, modeVersion: version, policyVersion: version, version,
  scope: z.union([ownScope, reviewScope]), previousApprovedSeconds: seconds.nullable(), proposedSeconds: seconds.nullable(),
  intervals: z.array(interval).min(1).max(32), reason: reason.nullable(),
  canSubmit: z.boolean(), canWithdraw: z.boolean(), canReview: z.boolean(), workerLabel: label.nullable(),
  heldForReseal: z.boolean().default(false),
});
export const correctionInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('submit'), requestId: uuid, rows: z.array(clockInterval).min(1).max(32), reason, confirmComplete: z.literal(true) }),
  z.strictObject({ action: z.literal('withdraw'), requestId: uuid, reason }),
  z.strictObject({ action: z.literal('remand'), requestId: uuid, reason }),
  z.strictObject({ action: z.literal('approve'), requestId: uuid }),
]);
export type CorrectionInput = z.input<typeof correctionInput>;
export type CorrectionOutcome = 'submitted' | 'withdrawn' | 'approved' | 'remanded' | 'held' | 'changed' | 'unknown';
export type CorrectionAction = (command: CorrectionInput) => Promise<CorrectionOutcome>;
export type CorrectionTarget = Readonly<{ workDate: string }> | Readonly<{ caseId: string }>;
export type ManualCorrectionView = Pick<z.output<typeof correction>, 'workDate' | 'state' | 'previousApprovedSeconds' | 'proposedSeconds'
  | 'reason' | 'canSubmit' | 'canWithdraw' | 'canReview' | 'workerLabel' | 'heldForReseal'> & { rows: ManualClockInterval[] };

function clock(midnight: number, stamp: number): string | null {
  const offset = stamp - midnight;
  if (offset === 86400) return '24:00:00';
  if (offset < 0 || offset >= 86400) return null;
  return new Date(offset * 1000).toISOString().slice(11, 19);
}
export function parseCorrection(raw: unknown, target: CorrectionTarget) {
  const result = correction.safeParse(raw);
  if (!result.success) return null;
  const { intervals, workDate, caseId, workerLabel, canReview, canSubmit, canWithdraw, state, proposedSeconds, scope } = result.data;
  if (('workDate' in target && (target.workDate !== workDate || workerLabel !== null || canReview || !('grantVersion' in scope)))
    || ('caseId' in target && (target.caseId !== caseId || workerLabel === null || canSubmit || canWithdraw || !('viewGrantVersion' in scope)))
    || (canReview && state !== 'pending') || (canWithdraw && state !== 'pending') || (canSubmit && state === 'pending')
    || (state === 'pending' && proposedSeconds === null)
    || (result.data.heldForReseal && (canSubmit || canReview))) return null;
  const midnight = Date.parse(`${workDate}T00:00:00+09:00`) / 1000;
  const rows: ManualClockInterval[] = [];
  for (const i of intervals) {
    const from = clock(midnight, i.startSecond), until = clock(midnight, i.endSecond);
    if (!from || !until) return null;
    rows.push({ kind: i.kind, from, until });
  }
  const validated = checkManualClockIntervals(workDate, rows);
  if ('issue' in validated || (proposedSeconds !== null && proposedSeconds !== intervals.reduce(
    (sum, i) => sum + (i.kind === 'work' ? i.endSecond - i.startSecond : 0), 0))) return null;
  return { ...result.data, rows };
}

const monthDay = day.refine(value => value.endsWith('-01') && value <= '9999-11-01');
export const recloseMonth = z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u)
  .transform(value => `${value}-01`).pipe(monthDay);
// #410/#411 admit an explicitly confirmed non-work day on either side
// of a visit correction. A missing value never stands for zero.
// The manual correction contract above still requires positive work.
const approvedDaySeconds = z.number().int().min(0).max(86400);
const singleReopen = z.strictObject({ status: z.literal('ready'), workDate: day, approvalVersion: version, decisionId: uuid,
  oldSeconds: approvedDaySeconds, newSeconds: approvedDaySeconds, periodStart: monthDay, officeLabel: label, workerLabel: label, reviewId: uuid,
  headVersion: version, resultVersion: version, canReauthenticateWithPassword: z.boolean(), pin: z.string().regex(/^[a-f0-9]{64}$/u) });
const changeFields = { workDate: true, approvalVersion: true, oldSeconds: true, newSeconds: true } as const;
const multiReopen = singleReopen.omit(changeFields).extend({
  changes: z.array(singleReopen.pick(changeFields)).min(2).max(31),
});
const recovery = singleReopen.omit(changeFields).extend({
  recovery: z.literal(true),
  changes: z.array(singleReopen.pick(changeFields)).min(1).max(31),
});
// One decision covers exactly the ordered set of independent approvals.
// Never sort, deduplicate or project one day out of a mixed response.
export const reopenTicket = z.union([singleReopen, multiReopen, recovery]).refine(value => {
  const month = value.periodStart.slice(0, 7);
  if (!('changes' in value)) return value.workDate.startsWith(month);
  const { changes } = value;
  return new Set(changes.map(c => c.approvalVersion)).size === changes.length
    && changes.every((c, i) => c.workDate.startsWith(month) && (i === 0 || c.workDate > changes[i - 1].workDate));
});
export const recloseQueue = z.strictObject({ status: z.literal('ready'), cases: z.array(z.strictObject({
  caseId: uuid, operation: z.enum(['reopen', 'recover', 'reclose']), workerLabel: label, officeLabel: label,
})).max(20), nextCaseId: uuid.nullable() }).refine(value => new Set(value.cases.map(c => c.caseId)).size === value.cases.length);
export const preparedReseal = z.strictObject({ status: z.literal('prepared'), caseId: uuid });
export const reopened = z.strictObject({ status: z.literal('reopened'), referenceId: uuid });
export const recovered = z.strictObject({ status: z.literal('recovered'), referenceId: uuid });
export const ref = uuid;
