import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isPrivilegeJstDate } from '@/features/attendance-v2/privileged-delegation/privilegeScope';

const id = z.uuid().regex(/^[0-9a-f-]+$/);
const day = z.string().refine(isPrivilegeJstDate);
const label = z.string().min(1).max(120).refine(x => x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
const status = z.strictObject({ status: z.enum(['denied', 'held', 'confirmed', 'applied']) });
const ticket = z.strictObject({
  status: z.literal('ready'), stage: z.enum(['review', 'apply']), caseId: id, reviewId: id,
  operation: z.enum(['attendance-view-detail', 'attendance-approve', 'attendance-finalize', 'ordinary-one-stage',
    'attendance-view-own', 'attendance-request-own-correction', 'attendance-reopen', 'payroll-export-formal', 'payroll-retrieve-output']),
  action: z.enum(['issue', 'revoke-grant']),
  scopeFrom: day, scopeUntil: day, validFrom: day, validUntil: day, expiresAt: z.iso.datetime({ offset: true }), canReauthenticateWithPassword: z.boolean(),
  officeLabel: label, workerLabel: label.nullable(), targetLabel: label.nullable(),
}).refine(t => t.scopeFrom < t.scopeUntil && t.validFrom < t.validUntil
  && (t.stage === 'review' ? t.reviewId !== t.caseId : t.reviewId === t.caseId)
  && (!t.operation.startsWith('payroll-') || t.action === 'revoke-grant')
  && (t.operation === 'ordinary-one-stage'
    ? t.action === 'issue' && t.workerLabel === null && t.targetLabel === null
    : t.workerLabel !== null && t.targetLabel !== null));
const reply = z.union([ticket, status]);
const active = z.strictObject({ actorId: id, organizationId: id, sessionId: id });
const passwordSchema = z.string().min(1).max(1024);
const proofSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
type Ticket = z.output<typeof ticket>;
type Terminal = z.output<typeof status>['status'];
export type OrdinaryApprovalCaseOutcome = 'ready' | 'unknown' | Terminal;
export type OrdinaryApprovalView = Readonly<Omit<Ticket, 'status' | 'caseId' | 'reviewId'>>;
type CaseRef = Readonly<{ organizationId: string; caseId: string }>;
type ConfirmRef = Readonly<CaseRef & { reviewId: string }>;
type Pin = Readonly<{ caseId: string; workspace: string; binding: string }>;

export type OrdinaryApprovalPorts = Readonly<{
  enabled: () => boolean;
  readWorkspace: () => Promise<unknown>;
  readCase: (scope: CaseRef) => Promise<unknown>;
  proof: (password: string, binding: Readonly<{ organizationId: string; decisionId: string; reviewId: string }>) => Promise<unknown>;
  confirmReview: (scope: ConfirmRef, proof: string) => Promise<unknown>;
  apply: (scope: ConfirmRef, proof: string) => Promise<unknown>;
}>;

const denied = { state: 'denied' } as const;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function ordinaryApprovalCaseWeb(ports: OrdinaryApprovalPorts) {
  async function workspace() {
    if (!ports.enabled()) return null;
    const parsed = active.safeParse(await ports.readWorkspace());
    if (!ports.enabled() || !parsed.success) return null;
    const { organizationId, actorId, sessionId } = parsed.data;
    return { organizationId, pin: digest([actorId, organizationId, sessionId]) };
  }

  async function load(caseRef: unknown, previous?: Pin) {
    if (!ports.enabled()) return denied;
    const caseId = id.safeParse(caseRef);
    if (!caseId.success || (previous && previous.caseId !== caseId.data)) return denied;
    const current = await workspace();
    if (!current || (previous && current.pin !== previous.workspace)) return denied;
    const scope = { organizationId: current.organizationId, caseId: caseId.data };
    async function inspect() {
      const out = reply.safeParse(await ports.readCase(scope));
      if (!ports.enabled() || !out.success || (out.data.status === 'ready' && (out.data.caseId !== scope.caseId
        || !Number.isFinite(Date.parse(out.data.expiresAt)) || Date.parse(out.data.expiresAt) <= Date.now()))) return null;
      return out.data;
    }

    const first = await inspect();
    if (!first || first.status === 'denied' || (await workspace())?.pin !== current.pin) return denied;
    const binding = digest(first);
    if (previous && binding !== previous.binding) return { state: 'held' } as const;
    // State, role, operation, intervals and signed labels may change while
    // resolving the active workspace. Only expose the identical latest ticket.
    const last = await inspect();
    if (!last || digest(last) !== binding || !ports.enabled()) return denied;
    if (last.status !== 'ready') return { state: last.status } as const;
    return { state: 'ready', scope, ticket: last, pin: { caseId: scope.caseId, workspace: current.pin, binding } } as const;
  }

  async function read(caseId: unknown) {
    try {
      const current = await load(caseId);
      if (current.state !== 'ready') return current;
      const { stage, operation, action, scopeFrom, scopeUntil, validFrom, validUntil, expiresAt,
        officeLabel, workerLabel, targetLabel, canReauthenticateWithPassword } = current.ticket;
      const view: OrdinaryApprovalView = { stage, operation, action, scopeFrom, scopeUntil, validFrom, validUntil, expiresAt,
        officeLabel, workerLabel, targetLabel, canReauthenticateWithPassword };
      return { state: 'ready', view, pin: current.pin } as const;
    } catch { return denied; }
  }

  async function dispatch(pin: Pin, prior: OrdinaryApprovalCaseOutcome, form: FormData): Promise<Exclude<OrdinaryApprovalCaseOutcome, 'ready'>> {
    if (prior !== 'ready') return prior === 'unknown' ? 'unknown' : 'denied';
    if (!ports.enabled() || form.getAll('intent').length !== 1 || form.get('intent') !== 'confirm-ordinary-approval-case'
      || form.getAll('password').length !== 1) return 'denied';
    const password = passwordSchema.safeParse(form.get('password'));
    if (!password.success) return 'denied';
    let dispatched = false;
    try {
      const start = await load(pin.caseId, pin);
      if (!ports.enabled() || start.state !== 'ready' || !start.ticket.canReauthenticateWithPassword) return 'held';
      const proof = proofSchema.safeParse(await ports.proof(password.data, {
        organizationId: start.scope.organizationId, decisionId: start.scope.caseId, reviewId: start.ticket.reviewId,
      }));
      if (!ports.enabled() || !proof.success) return 'held';
      const fresh = await load(pin.caseId, pin);
      if (!ports.enabled() || fresh.state !== 'ready' || !fresh.ticket.canReauthenticateWithPassword) return 'held';

      const reviewing = fresh.ticket.stage === 'review';
      dispatched = true;
      const execute = reviewing ? ports.confirmReview : ports.apply;
      const result = status.safeParse(await execute({ ...fresh.scope, reviewId: fresh.ticket.reviewId }, proof.data));
      if (!ports.enabled() || (await workspace())?.pin !== pin.workspace || !result.success) return 'unknown';
      if (result.data.status === 'denied' || result.data.status === 'held') return result.data.status;
      return result.data.status === (reviewing ? 'confirmed' : 'applied') ? result.data.status : 'unknown';
    } catch {
      return dispatched ? 'unknown' : 'held';
    }
  }

  return { read, dispatch };
}
