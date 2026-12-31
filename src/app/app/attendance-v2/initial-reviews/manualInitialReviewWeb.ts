import 'server-only';
import { readPendingReviewPage, type PendingReviewPorts } from './workbench/pendingReviewWeb';

import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isManualWorkDate, maxManualDayIntervals } from '../me/manual/manualIntervalInput';
import {
  validManualReviewReason, type InitialReviewDisplay, type InitialReviewInterval, type ReviewDecision, type ReviewOutcome,
} from './reviewPresentation';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.string().refine(isManualWorkDate);
const humanLabel = z.string().min(1).refine(s => s === s.trim() && Array.from(s).length <= 120 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const closed = z.strictObject({ status: z.enum(['held', 'denied']) });
const scopeShape = z.strictObject({ actorId: uuid, organizationId: uuid, sessionId: uuid });
const queueCase = z.strictObject({ caseId: uuid, workDate: date, workerLabel: humanLabel });
const queueReply = z.union([closed, z.strictObject({ status: z.literal('ready'), cases: queueCase.array().max(20) })]);
const epochInterval = z.strictObject({ kind: z.enum(['work', 'break']), startSecond: z.number().int(), endSecond: z.number().int() });
const reviewReady = z.strictObject({
  status: z.literal('ready'), caseId: uuid, workDate: date, workerLabel: humanLabel,
  sourceRevision: version, viewGrantVersion: version, approveGrantVersion: version, modeVersion: version, policyVersion: version,
  workedSeconds: z.number().int().min(1).max(86_400), intervals: epochInterval.array().min(1).max(maxManualDayIntervals),
  decisionState: z.enum(['pending', 'approved', 'remanded']), decisionVersion: version.nullable(), approvalVersion: version.nullable(),
  reason: z.string().max(1_500).nullable(),
});
const reviewReply = z.union([closed, reviewReady]);
const commandShape = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('approve') }),
  z.strictObject({ action: z.literal('remand'), reason: z.string().refine(validManualReviewReason) }),
]);
const writeReply = z.union([
  z.strictObject({ status: z.literal('confirmed'), decisionState: z.enum(['approved', 'remanded']), decisionVersion: version }),
  closed, z.strictObject({ status: z.literal('changed') }),
]);

type QueueStatus = Readonly<{ state: 'denied' | 'held' }> | Readonly<{ state: 'ready'; cases: readonly z.infer<typeof queueCase>[] }>;
type Workspace = Readonly<{ organizationId: string; fingerprint: string }>;
type ReviewPins = Readonly<{
  sourceRevision: number; viewGrantVersion: number; approveGrantVersion: number; modeVersion: number; policyVersion: number;
  decisionVersion: number | null;
}>;
type ReviewTarget = Readonly<{ organizationId: string; caseId: string }>;
type QueueRequest = Readonly<{ organizationId: string; workDate: string }>;
export type ManualReviewWrite = ReviewTarget & ReviewPins & Readonly<{
  requestId: string; operation: ReviewDecision; reason: string | null;
}>;
export type ManualReviewReadPorts = Readonly<{
  permitted(): boolean;
  readWorkspace(): Promise<unknown>;
  listCases(request: QueueRequest): Promise<unknown>;
  readCase(request: ReviewTarget): Promise<unknown>;
}>;
export type ManualReviewPorts = ManualReviewReadPorts & Readonly<{ writeCase(request: ManualReviewWrite): Promise<unknown> }>;
type Confirmation = ReviewTarget & ReviewPins & Readonly<{ workDate: string; scopeFingerprint: string; requestId: string }>;
type ReviewRead = Readonly<{ state: 'denied' | 'held' }>
  | Readonly<{ state: 'ready'; view: InitialReviewDisplay; confirm: Confirmation | null }>;
const denied = { state: 'denied' } as const;
const held = { state: 'held' } as const;

function workspace(value: unknown): Workspace | null {
  const parsed = scopeShape.safeParse(value);
  if (!parsed.success) return null;
  const { actorId, organizationId, sessionId } = parsed.data;
  return { organizationId, fingerprint: createHash('sha256').update(JSON.stringify([actorId, organizationId, sessionId])).digest('hex') };
}

export function manualReviewTodayJst(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

export async function readManualReviewQueue(workDate: unknown, ports: ManualReviewReadPorts): Promise<QueueStatus> {
  if (!ports.permitted() || !isManualWorkDate(workDate)) return denied;
  try {
    const scope = workspace(await ports.readWorkspace());
    if (!scope || !ports.permitted()) return denied;
    const result = queueReply.safeParse(await ports.listCases({ organizationId: scope.organizationId, workDate }));
    if (!result.success || !ports.permitted() || result.data.status === 'denied') return denied;
    if (workspace(await ports.readWorkspace())?.fingerprint !== scope.fingerprint || !ports.permitted()) return denied;
    if (result.data.status !== 'ready') return held;
    const ids = new Set(result.data.cases.map(row => row.caseId));
    if (ids.size !== result.data.cases.length || result.data.cases.some(row => row.workDate !== workDate)) return denied;
    return { state: 'ready', cases: result.data.cases };
  } catch { return denied; }
}

function jstClock(offset: number): string {
  return [Math.floor(offset / 3_600), Math.floor(offset % 3_600 / 60), offset % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function verifiedIntervals(proof: Pick<z.infer<typeof reviewReady>, 'workDate' | 'intervals' | 'workedSeconds'>): readonly InitialReviewInterval[] | null {
  const start = Date.parse(`${proof.workDate}T00:00:00+09:00`) / 1_000;
  const end = start + 86_400;
  const { intervals } = proof;
  if (intervals[0].kind !== 'work' || intervals[intervals.length - 1].kind !== 'work') return null;
  const projected: InitialReviewInterval[] = [];
  let previousEnd: number | null = null;
  let worked = 0;
  for (const row of intervals) {
    if (row.startSecond < start || row.endSecond > end || row.startSecond >= row.endSecond ||
      (previousEnd !== null && previousEnd !== row.startSecond)) return null;
    previousEnd = row.endSecond;
    if (row.kind === 'work') worked += row.endSecond - row.startSecond;
    projected.push({ kind: row.kind, from: jstClock(row.startSecond - start), until: jstClock(row.endSecond - start) });
  }
  return worked === proof.workedSeconds ? projected : null;
}

export async function readManualInitialReview(caseId: unknown, ports: ManualReviewReadPorts, prior?: Confirmation): Promise<ReviewRead> {
  if (!ports.permitted() || typeof caseId !== 'string' || !uuid.safeParse(caseId).success) return denied;
  try {
    const scope = workspace(await ports.readWorkspace());
    if (!scope || !ports.permitted() || (prior && (scope.fingerprint !== prior.scopeFingerprint ||
      scope.organizationId !== prior.organizationId || caseId !== prior.caseId))) return denied;
    const result = reviewReply.safeParse(await ports.readCase({ organizationId: scope.organizationId, caseId }));
    if (!result.success || !ports.permitted() || result.data.status === 'denied') return denied;
    if (workspace(await ports.readWorkspace())?.fingerprint !== scope.fingerprint || !ports.permitted()) return denied;
    if (result.data.status !== 'ready') return held;
    const p = result.data;
    if (p.caseId !== caseId || (prior && prior.workDate !== p.workDate)) return denied;
    const intervals = verifiedIntervals(p);
    if (!intervals || (p.decisionState === 'pending' && p.decisionVersion !== null) ||
      (p.decisionState !== 'pending' && p.decisionVersion === null) ||
      (p.decisionState === 'approved' ? p.approvalVersion !== p.decisionVersion : p.approvalVersion !== null) ||
      (p.decisionState === 'remanded' ? typeof p.reason !== 'string' || !validManualReviewReason(p.reason) : p.reason !== null)) {
      return held;
    }
    const { sourceRevision, viewGrantVersion, approveGrantVersion, modeVersion, policyVersion, decisionVersion } = p;
    return {
      state: 'ready',
      view: { workDate: p.workDate, workerLabel: p.workerLabel, intervals, workedSeconds: p.workedSeconds, decisionState: p.decisionState },
      confirm: p.decisionState === 'pending' ? {
        organizationId: scope.organizationId, caseId, workDate: p.workDate, scopeFingerprint: scope.fingerprint,
        sourceRevision, viewGrantVersion, approveGrantVersion, modeVersion, policyVersion, decisionVersion,
        requestId: prior?.requestId ?? randomUUID(),
      } : null,
    };
  } catch { return denied; }
}

function unchanged(before: Confirmation, after: Confirmation) {
  return before.sourceRevision === after.sourceRevision && before.viewGrantVersion === after.viewGrantVersion &&
    before.approveGrantVersion === after.approveGrantVersion && before.modeVersion === after.modeVersion &&
    before.policyVersion === after.policyVersion && before.decisionVersion === after.decisionVersion;
}

export async function confirmManualInitialReview(pin: Confirmation, input: unknown, ports: ManualReviewPorts): Promise<ReviewOutcome> {
  if (!ports.permitted()) return 'denied';
  const command = commandShape.safeParse(input);
  if (!command.success) return 'held';
  let sent = false;
  try {
    const fresh = await readManualInitialReview(pin.caseId, ports, pin);
    if (!ports.permitted() || fresh.state === 'denied') return 'denied';
    if (fresh.state !== 'ready') return 'held';
    if (!fresh.confirm || !unchanged(pin, fresh.confirm)) return 'changed';
    const { organizationId, caseId, requestId, sourceRevision, viewGrantVersion, approveGrantVersion,
      modeVersion, policyVersion, decisionVersion } = fresh.confirm;
    sent = true;
    const result = writeReply.safeParse(await ports.writeCase({
      organizationId, caseId, requestId, sourceRevision, viewGrantVersion, approveGrantVersion, modeVersion, policyVersion,
      decisionVersion, operation: command.data.action, reason: command.data.action === 'remand' ? command.data.reason : null,
    }));
    if (!result.success || !ports.permitted() ||
      workspace(await ports.readWorkspace())?.fingerprint !== pin.scopeFingerprint || !ports.permitted()) return 'unknown';
    if (result.data.status !== 'confirmed') return result.data.status;
    const expected = command.data.action === 'approve' ? 'approved' : 'remanded';
    return result.data.decisionState === expected ? expected : 'unknown';
  } catch { return sent ? 'unknown' : 'denied'; }
}

// Opt-in preview only. Bind every read to the same session, including closed cases without a confirmation.
export async function readDailyApprovalPreview(workDate: string, ports: ManualReviewReadPorts, pending: PendingReviewPorts) {
  const permitted = () => ports.permitted() && pending.permitted();
  if (!permitted() || !isManualWorkDate(workDate)) return denied;
  try {
    const scope = workspace(await ports.readWorkspace());
    if (!scope || !permitted()) return denied;
    const scoped: ManualReviewReadPorts = {
      permitted,
      listCases: input => ports.listCases(input),
      readCase: input => ports.readCase(input),
      async readWorkspace() {
        const value = await ports.readWorkspace();
        return workspace(value)?.fingerprint === scope.fingerprint ? value : null;
      },
    };
    const queue = await readManualReviewQueue(workDate, scoped);
    if (queue.state !== 'ready') return queue;
    const items: { caseId: string; view: InitialReviewDisplay; confirm: Confirmation | null }[] = [];
    for (const item of queue.cases) {
      const detail = await readManualInitialReview(item.caseId, scoped);
      if (detail.state !== 'ready') return detail;
      if (detail.view.workDate !== workDate || detail.view.workerLabel !== item.workerLabel) return held;
      items.push({ caseId: item.caseId, view: detail.view, confirm: detail.confirm });
    }
    const fresh = await readManualReviewQueue(workDate, scoped);
    if (fresh.state !== 'ready') return fresh;
    if (fresh.cases.length !== items.length || fresh.cases.some((row, index) =>
      row.caseId !== items[index].caseId || row.workerLabel !== items[index].view.workerLabel)) return held;
    // The historical queue also contains pending submissions from sealed periods.
    // Only the exact-day workbench can admit them for an initial decision.
    if (items.some(item => item.confirm)) {
      const candidates = await readPendingReviewPage({
        ...pending, permitted,
        async readWorkspace() {
          const value = await pending.readWorkspace();
          return workspace(value)?.fingerprint === scope.fingerprint ? value : null;
        },
      }, { month: workDate.slice(0, 7), workDate });
      if (!candidates || candidates.nextCaseId || !permitted()) return held;
      const initial = new Set<string>();
      for (const row of candidates.cases) {
        const item = items.find(entry => entry.caseId === row.caseId);
        if (!item || item.view.workerLabel !== row.workerLabel) return held;
        if (row.kind === 'initial') {
          if (!item.confirm) return held;
          initial.add(row.caseId);
        }
      }
      for (const item of items) if (!initial.has(item.caseId)) item.confirm = null;
    }
    return { state: 'ready', items } as const;
  } catch { return denied; }
}
