import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import {
  ordinaryCalculationEnabled, readOrdinaryCalculationReceipt, type OrdinaryCalculationReason,
} from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import {
  ordinaryPayrollCandidateEnabled, readOrdinaryPayrollCandidateReceipt,
} from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import type { ActionResult } from '@/types/actionResult';
import { withActionResult } from '@/utils/errors';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { closeCasePorts } from '../closing/closeCasePorts';
import { prepareCloseCase, type CloseCasePin } from '../closing/closeCaseWeb';
import { pinWorkspace } from '../identity/additional/additionalIdentityWeb';

type Period = Readonly<{ periodStart: string; periodEndExclusive: string }>;
type Target = Period & Readonly<{ caseId: string; workspace: string }> & (
  | { source: 'time'; timeDeadline: number }
  | { source: 'closing'; pin: CloseCasePin; timeDeadline?: number; amountDeadline?: number }
);
type TimeReceipt = Awaited<ReturnType<typeof readOrdinaryCalculationReceipt>>;
type AmountReceipt = Awaited<ReturnType<typeof readOrdinaryPayrollCandidateReceipt>>;
export type CandidateStatus = Readonly<{
  periodStart: string;
  time?: { href: string; reason?: OrdinaryCalculationReason };
  amount?: { href: string; state: 'held' | 'candidate' | 'comparison'; shortfall?: true };
}>;
export type CandidateRecheckAction = () => Promise<ActionResult<CandidateStatus | null>>;

// Never accept an ID, permission, period or result from the browser. A time
// detail can request an independent salary read. A closed ticket may only
// recheck the routes already admitted when that ticket was displayed.
export function candidateRecheckAction(target: Target): CandidateRecheckAction {
  return async function recheck() {
    'use server';
    return withActionResult('recheckAttendanceCandidates', () => recheckCandidates(target));
  };
}

async function recheckCandidates(target: Target): Promise<CandidateStatus | null> {
  const { caseId, workspace, periodStart, periodEndExclusive } = target;
  const samePeriod = (period: Period) => period.periodStart === periodStart && period.periodEndExclusive === periodEndExclusive;
  const allowTime = () => ordinaryCalculationEnabled() && !!target.timeDeadline && target.timeDeadline > Date.now();
  const allowAmount = () => ordinaryPayrollCandidateEnabled() &&
    (target.source === 'time' || (!!target.amountDeadline && target.amountDeadline > Date.now()));
  // A transient change inside either independent reader invalidates the
  // entire observation, even if the original person subsequently returns.
  let scopeLost = false;
  const check = (current: Awaited<ReturnType<typeof readSelfAttendanceActiveWorkspace>>) => {
    if (!current || pinWorkspace(current) !== workspace || !isAttendanceV2RuntimePermitted()) scopeLost = true;
    return !scopeLost;
  };
  const currentWorkspace = async () => {
    if (scopeLost || !isAttendanceV2RuntimePermitted()) return null;
    const current = await readSelfAttendanceActiveWorkspace().catch(() => null);
    return check(current) ? current : null;
  };
  if (!allowTime() && (target.source === 'time' || !allowAmount())) return null;
  if (!await currentWorkspace()) return null;

  const receipts: { time: TimeReceipt; amount: AmountReceipt } = { time: null, amount: null };
  let checkedTime = false;
  let frameMismatch = false;
  const read = async (expectedWorkspace: string) => {
    if (scopeLost || expectedWorkspace !== workspace || !isAttendanceV2RuntimePermitted()) return;
    if (allowTime()) {
      checkedTime = true;
      receipts.time = await readOrdinaryCalculationReceipt(caseId, async (scope, period, matchesTimeFrame) => {
        if (scope === workspace && samePeriod(period) && allowTime() && allowAmount()) {
          receipts.amount = await readOrdinaryPayrollCandidateReceipt(caseId, check, frame => {
            frameMismatch = !matchesTimeFrame(frame);
          });
        }
      }, check);
    } else if (target.source === 'closing' && allowAmount()) {
      receipts.amount = await readOrdinaryPayrollCandidateReceipt(caseId, check);
    }
  };
  if (target.source === 'closing') {
    const ticket = await prepareCloseCase('month', caseId, { ...closeCasePorts, workspace: currentWorkspace }, read, target.pin);
    if (ticket?.view.status !== 'finalized') return null;
  } else {
    await read(workspace);
  }

  if (!await currentWorkspace()) return null;
  const { time, amount } = receipts;
  if ([time, amount].some(value => value && (value.workspace !== workspace || !samePeriod(value.view)))) return null;
  // A failed final time observation must also discard any nested result.
  const timeLive = time && allowTime() && time.deadline > Date.now();
  if (!timeLive && (target.source === 'time' || checkedTime)) return null;
  const amountLive = amount && allowAmount() && amount.deadline > Date.now();
  if (!timeLive && !amountLive) return null;
  if (amountLive && frameMismatch) return null;
  if (timeLive && time.view.status === 'held' && amountLive && amount.view.status !== 'held') return null;
  return {
    periodStart,
    ...(timeLive && { time: {
      href: '/app/attendance-v2/admin/ordinary-calculation/' + caseId,
      ...(time.view.status === 'held' && { reason: time.view.reason }),
    } }),
    ...(amountLive && { amount: {
      href: '/app/attendance-v2/admin/ordinary-payroll-candidate/' + caseId,
      state: amount.view.status === 'internal-comparison' ? 'comparison' : amount.view.status,
      ...(amount.view.status !== 'held' && amount.view.reviewState === 'shortfall-held' && { shortfall: true }),
    } }),
  };
}
