import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { validManualReviewReason } from '../../initial-reviews/reviewPresentation';
import type { ManualOwnEntryOutcome, OwnManualReview } from './ManualOwnEntryPanel';
import { checkManualClockIntervals, isManualWorkDate, maxManualDayIntervals, type ManualEpochInterval } from './manualIntervalInput';

const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const uid = z.uuid();
const date = z.string().refine(isManualWorkDate);
const workspace = z.strictObject({ actorId: uid, organizationId: uid, sessionId: uid });
const deniedReply = z.strictObject({ status: z.literal('denied') });
const heldReply = z.strictObject({ status: z.literal('held') });
const submittedReply = z.strictObject({ status: z.literal('submitted'), workDate: date });
const initialReviewReadback = submittedReply.extend({
  decisionState: z.enum(['pending', 'approved', 'remanded', 'unknown']).optional(),
  reason: z.string().max(1_500).nullable().optional(),
});
const admission = z.strictObject({
  status: z.literal('ready'), workDate: date,
  modeVersion: version, grantVersion: version, bindingVersion: version, selectionRevision: version, selectionHeadVersion: version,
});
const readReply = z.discriminatedUnion('status', [deniedReply, heldReply, initialReviewReadback, admission]);
const writeReply = z.union([
  deniedReply, heldReply, z.strictObject({ status: z.literal('changed') }), submittedReply.extend({ receiptId: uid }),
]);
const browserInput = z.strictObject({
  requestId: uid,
  confirmComplete: z.literal(true),
  rows: z.strictObject({ kind: z.enum(['work', 'break']), from: z.string().min(1).max(8), until: z.string().min(1).max(8) })
    .array().min(1).max(maxManualDayIntervals),
});

type Ready = z.output<typeof admission>;
type DayRequest = Readonly<{ organizationId: string; workDate: string }>;
export type ManualSubmitPortRequest = DayRequest & Readonly<Omit<Ready, 'status' | 'workDate'> & {
  requestId: string;
  intervals: readonly ManualEpochInterval[];
  confirmComplete: true;
}>;
type ReadPorts = Readonly<{
  permitted(): boolean;
  readWorkspace(): Promise<unknown>;
  readDay(selection: DayRequest): Promise<unknown>;
}>;
export type ManualEntryPorts = ReadPorts & Readonly<{
  submitDay(request: ManualSubmitPortRequest): Promise<unknown>;
}>;
type Pin = Readonly<DayRequest & { workspacePin: string; receipt: Ready }>;
export type ManualEntryPageState = Readonly<{ state: 'held' | 'denied' }>
  | Readonly<{ state: 'submitted'; review?: OwnManualReview }>
  | Readonly<{ state: 'ready'; pin: Pin }>;
const denied = { state: 'denied' } as const;

function browserScope(value: unknown): Readonly<{ organizationId: string; hash: string }> | null {
  const scope = workspace.safeParse(value);
  if (!scope.success) return null;
  const { actorId, organizationId, sessionId } = scope.data;
  const hash = createHash('sha256').update(JSON.stringify([actorId, organizationId, sessionId])).digest('hex');
  return { organizationId, hash };
}

export async function readManualOwnEntry(workDate: unknown, ports: ReadPorts, prior?: Pin): Promise<ManualEntryPageState> {
  if (!ports.permitted() || !isManualWorkDate(workDate)) return denied;
  try {
    const selected = browserScope(await ports.readWorkspace());
    if (!selected || !ports.permitted() ||
      (prior && (prior.workspacePin !== selected.hash || prior.organizationId !== selected.organizationId || prior.workDate !== workDate))) {
      return denied;
    }
    const observed = readReply.safeParse(await ports.readDay({ organizationId: selected.organizationId, workDate }));
    if (!observed.success || !ports.permitted() || observed.data.status === 'denied') return denied;
    if (browserScope(await ports.readWorkspace())?.hash !== selected.hash || !ports.permitted()) return denied;
    const proof = observed.data;
    if (proof.status === 'held') return { state: 'held' };
    if (proof.workDate !== workDate) return denied;
    if (proof.status === 'submitted') {
      if (proof.decisionState === undefined && proof.reason == null) return { state: 'submitted' };
      if (proof.decisionState === 'remanded' && typeof proof.reason === 'string' && validManualReviewReason(proof.reason))
        return { state: 'submitted', review: { state: 'remanded', reason: proof.reason } };
      if ((proof.decisionState === 'pending' || proof.decisionState === 'approved') && proof.reason == null)
        return { state: 'submitted', review: { state: proof.decisionState } };
      return { state: 'submitted', review: { state: 'unknown' } };
    }
    return { state: 'ready', pin: { organizationId: selected.organizationId, workDate, workspacePin: selected.hash, receipt: proof } };
  } catch {
    return denied;
  }
}

export async function submitManualOwnEntry(pin: Pin, input: unknown, ports: ManualEntryPorts): Promise<ManualOwnEntryOutcome> {
  if (!ports.permitted()) return 'denied';
  const parsed = browserInput.safeParse(input);
  if (!parsed.success) return 'held';
  const checked = checkManualClockIntervals(pin.workDate, parsed.data.rows);
  if ('issue' in checked) return 'held';
  let sent = false;
  try {
    const fresh = await readManualOwnEntry(pin.workDate, ports, pin);
    if (fresh.state === 'denied' || !ports.permitted()) return 'denied';
    if (fresh.state === 'submitted') return 'changed';
    if (fresh.state !== 'ready') return 'held';
    if (JSON.stringify(fresh.pin.receipt) !== JSON.stringify(pin.receipt)) return 'changed';
    const { modeVersion, grantVersion, bindingVersion, selectionRevision, selectionHeadVersion } = fresh.pin.receipt;
    sent = true;
    const observed = writeReply.safeParse(await ports.submitDay({
      organizationId: pin.organizationId, workDate: pin.workDate, modeVersion, grantVersion, bindingVersion,
      selectionRevision, selectionHeadVersion, requestId: parsed.data.requestId, intervals: checked.intervals, confirmComplete: true,
    }));
    if (!ports.permitted() || !observed.success || browserScope(await ports.readWorkspace())?.hash !== pin.workspacePin ||
      !ports.permitted()) return 'unknown';
    if (observed.data.status === 'submitted' && observed.data.workDate !== pin.workDate) return 'unknown';
    return observed.data.status;
  } catch {
    return sent ? 'unknown' : 'denied';
  }
}
