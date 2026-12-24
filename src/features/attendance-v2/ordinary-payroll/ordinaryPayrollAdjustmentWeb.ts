import 'server-only';

import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';

const identifier = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const signedSeconds = z.number().int().min(-2678400).max(2678400);
const signedYen = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const template = 'ordinary-payroll-adjustment-nonpayment-v1';
const scope = z.strictObject({ organizationId: identifier, actorId: identifier, sessionId: z.string().min(1).max(512) });
const approval = z.strictObject({
  proofActionId: identifier,
  reviewId: identifier,
  expiresAt: z.iso.datetime({ offset: true }),
  periodStart: z.string().refine(s => s.endsWith('-01') && isPrivilegeJstDate(s)),
  priorCloseVersion: version,
  attendanceCloseVersion: version,
  rateRevision: version,
  workedSecondsDifference: signedSeconds,
  grossYenDifference: signedYen,
}).refine(row => row.priorCloseVersion < row.attendanceCloseVersion);
const ready = z.strictObject({
  status: z.literal('ready'),
  caseId: identifier,
  approval: approval.nullable(),
  canIssue: z.boolean(),
  downloadableIssuanceId: identifier.nullable(),
}).refine(row => !row.approval || (!row.canIssue && row.downloadableIssuanceId === null));
const statusOnly = z.strictObject({ status: z.enum(['denied', 'held', 'released', 'issued']) });
const readReply = z.union([
  z.strictObject({ status: z.enum(['denied', 'held']) }),
  ready,
]);
const retrieved = z.strictObject({
  status: z.literal('retrieved'),
  caseId: identifier,
  issuanceId: identifier,
  priorRecordId: identifier,
  revisedRecordId: identifier,
  workedSecondsDifference: signedSeconds,
  grossYenDifference: signedYen,
  templateRevision: z.literal(template),
}).refine(row => row.priorRecordId !== row.revisedRecordId);
type Workspace = z.infer<typeof scope>;
type Current = z.infer<typeof ready>;
type Ref = Readonly<{ organizationId: string; caseId: string }>;
type Pin = Readonly<{ workspace: Workspace; current: Current }>;
type Operation = 'approve' | 'issue' | 'retrieve';

export type OrdinaryAdjustmentView = Readonly<{ status: 'held' }> | Readonly<{
  status: 'ready';
  approval: Omit<z.infer<typeof approval>, 'proofActionId' | 'reviewId' | 'expiresAt'> | null;
  canIssue: boolean;
  canRetrieve: boolean;
}>;
export type OrdinaryAdjustmentActionReply = Readonly<{ status: z.infer<typeof statusOnly>['status'] | 'unknown' }>
  | Readonly<{ status: 'download'; csv: string }>;

type Ports = Readonly<{
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  read: (ref: Ref) => Promise<unknown>;
  proof: (password: string, binding: { organizationId: string; decisionId: string; reviewId: string }) => Promise<{ token: string }>;
  approve: (args: Ref & { reviewId: string; token: string }) => Promise<unknown>;
  issue: (args: Ref & { requestId: string }) => Promise<unknown>;
  retrieve: (args: Ref & { requestId: string; issuanceId: string }) => Promise<unknown>;
}>;

function same(a: Workspace, b: Workspace) {
  return a.organizationId === b.organizationId && a.actorId === b.actorId && a.sessionId === b.sessionId;
}

function render(receipt: z.infer<typeof retrieved>): string {
  return 'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference\r\n'
    + [template, receipt.priorRecordId, receipt.revisedRecordId, receipt.workedSecondsDifference, receipt.grossYenDifference].join(',')
    + '\r\n';
}

export function ordinaryPayrollAdjustmentWeb(ports: Ports) {
  async function read(caseId: unknown, expected?: Workspace) {
    const denied = { view: { status: 'denied' } } as const;
    try {
      const parsed = identifier.safeParse(caseId);
      if (!parsed.success || !ports.permitted()) return denied;
      const entry = scope.safeParse(await ports.workspace());
      if (!entry.success || !ports.permitted() || (expected && !same(entry.data, expected))) return denied;
      const ref = { organizationId: entry.data.organizationId, caseId: parsed.data };
      const first = readReply.safeParse(await ports.read(ref));
      if (!first.success || first.data.status === 'denied' || !ports.permitted()) return denied;
      const after = scope.safeParse(await ports.workspace());
      if (!after.success || !same(after.data, entry.data) || !ports.permitted()) return denied;
      const fresh = readReply.safeParse(await ports.read(ref));
      if (!fresh.success || !ports.permitted() || fresh.data.status === 'denied'
        || JSON.stringify(fresh.data) !== JSON.stringify(first.data)) return denied;
      const current = fresh.data;
      if (current.status !== 'ready') return { view: { status: 'held' } } as const;
      if (current.caseId !== ref.caseId) return denied;
      const a = current.approval;
      const view: OrdinaryAdjustmentView = {
        status: 'ready',
        approval: a && Date.parse(a.expiresAt) > Date.now() ? {
          periodStart: a.periodStart,
          priorCloseVersion: a.priorCloseVersion,
          attendanceCloseVersion: a.attendanceCloseVersion,
          rateRevision: a.rateRevision,
          workedSecondsDifference: a.workedSecondsDifference,
          grossYenDifference: a.grossYenDifference,
        } : null,
        canIssue: current.canIssue,
        canRetrieve: current.downloadableIssuanceId !== null,
      };
      return { view, pin: { workspace: after.data, current } } as const;
    } catch { return denied; }
  }

  async function dispatch(pin: Pin, operation: Operation, requestId: string, form: FormData): Promise<OrdinaryAdjustmentActionReply> {
    if (!ports.permitted() || !identifier.safeParse(requestId).success) return { status: 'denied' };
    const { current, workspace: expected } = pin;
    const ref = { organizationId: expected.organizationId, caseId: current.caseId };
    const stable = async () => {
      const fresh = await read(current.caseId, expected);
      return 'pin' in fresh && !!fresh.pin && JSON.stringify(fresh.pin.current) === JSON.stringify(current);
    };
    let invoked = false;
    try {
      if (!await stable() || !ports.permitted()) return { status: 'held' };
      let raw: unknown;
      if (operation === 'approve') {
        const a = current.approval;
        const password = z.string().min(1).max(1024).safeParse(form.get('password'));
        if (!a || form.getAll('password').length !== 1 || !password.success || Date.parse(a.expiresAt) <= Date.now())
          return { status: 'denied' };
        const proof = await ports.proof(password.data, {
          organizationId: ref.organizationId, decisionId: a.proofActionId, reviewId: a.reviewId,
        });
        if (!/^[A-Za-z0-9_-]{43}$/.test(proof.token) || !ports.permitted() || !await stable()
          || !ports.permitted() || Date.parse(a.expiresAt) <= Date.now()) return { status: 'held' };
        invoked = true;
        raw = await ports.approve({ ...ref, reviewId: a.reviewId, token: proof.token });
      } else if (operation === 'issue') {
        if (!current.canIssue) return { status: 'denied' };
        invoked = true;
        raw = await ports.issue({ ...ref, requestId });
      } else if (operation === 'retrieve') {
        if (!current.downloadableIssuanceId) return { status: 'denied' };
        invoked = true;
        raw = await ports.retrieve({ ...ref, requestId, issuanceId: current.downloadableIssuanceId });
      } else { return { status: 'denied' }; }
      const after = scope.safeParse(await ports.workspace());
      if (!after.success || !same(after.data, expected) || !ports.permitted()) return { status: 'unknown' };
      const returned = statusOnly.safeParse(raw);
      if (returned.success) {
        const s = returned.data.status;
        if (s === 'held' || s === 'denied' || (s === 'released' && operation === 'approve')
          || (s === 'issued' && operation === 'issue')) return returned.data;
        return { status: 'unknown' };
      }
      const receipt = retrieved.safeParse(raw);
      if (operation !== 'retrieve' || !receipt.success || receipt.data.caseId !== current.caseId
        || receipt.data.issuanceId !== current.downloadableIssuanceId || !await stable() || !ports.permitted())
        return { status: 'unknown' };
      return { status: 'download', csv: render(receipt.data) };
    } catch { return { status: invoked ? 'unknown' : 'held' }; }
  }

  return { read, dispatch };
}
