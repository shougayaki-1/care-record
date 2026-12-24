import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isPrivilegeJstDate } from '@/features/attendance-v2/privileged-delegation/privilegeScope';

const id = z.uuid();
const day = z.string().refine(isPrivilegeJstDate);
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const scope = z.strictObject({ actorId: id, organizationId: id, sessionId: z.string().min(1).max(512) });
const outcome = z.strictObject({ status: z.enum(['denied', 'held', 'confirmed', 'applied']) });
const readReply = z.union([outcome, z.strictObject({
  status: z.literal('ready'), stage: z.enum(['review', 'apply']), decisionId: id, reviewId: id, reauthDecisionId: id,
  operation: z.enum(['issue', 'revoke']), officeLabel: label, workerLabel: label,
  scopeFrom: day, scopeUntil: day, expiresAt: z.iso.datetime({ offset: true }), canReauthenticateWithPassword: z.boolean(),
}).refine(value => value.scopeFrom < value.scopeUntil &&
  (value.stage === 'review') === (value.reauthDecisionId !== value.decisionId))]);
const reauthProof = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
type Ticket = Extract<z.output<typeof readReply>, { status: 'ready' }>;
type DecisionRef = Readonly<{ organizationId: string; decisionId: string }>;
type ProofRef = Readonly<DecisionRef & { reviewId: string }>;
type Pin = Readonly<{ organizationId: string; workspace: string; ticket: Ticket }>;
export type ManualGrantView = Readonly<Omit<Ticket, 'status' | 'decisionId' | 'reviewId' | 'reauthDecisionId'>>;
export type ManualGrantOutcome = 'review' | z.output<typeof outcome>['status'] | 'unknown';
type ReadResult = Readonly<{ state: z.output<typeof outcome>['status'] }> |
  Readonly<{ state: 'ready'; pin: Pin; view: ManualGrantView }>;

type Ports = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<unknown>;
  readCase: (ref: DecisionRef) => Promise<unknown>;
  issueProof: (password: string, ref: ProofRef) => Promise<{ token: string }>;
  confirmReview: (ref: ProofRef, token: string) => Promise<unknown>;
  apply: (ref: ProofRef, token: string) => Promise<unknown>;
}>;

const denied = { state: 'denied' } as const;
const held = { state: 'held' } as const;
const unverifiedWorker = '対象者（登録名を確認できません）';

function activePin(observed: unknown) {
  const parsed = scope.safeParse(observed);
  if (!parsed.success) return null;
  const { actorId, organizationId, sessionId } = parsed.data;
  const workspace = createHash('sha256').update(JSON.stringify([actorId, organizationId, sessionId])).digest('hex');
  return { organizationId, workspace };
}

export function manualGrantCaseWeb(ports: Ports) {
  async function read(decisionId: unknown, expected?: Pin): Promise<ReadResult> {
    try {
      const parsed = id.safeParse(decisionId);
      if (!parsed.success || !ports.permitted()) return denied;
      const active = activePin(await ports.readWorkspace());
      if (!active || !ports.permitted() || (expected && active.workspace !== expected.workspace)) return denied;
      const parsedReply = readReply.safeParse(await ports.readCase({ organizationId: active.organizationId, decisionId: parsed.data }));
      if (!ports.permitted() || !parsedReply.success || parsedReply.data.status === 'denied') return denied;
      if (activePin(await ports.readWorkspace())?.workspace !== active.workspace || !ports.permitted()) return denied;
      const ticket = parsedReply.data;
      if (ticket.status !== 'ready') return { state: ticket.status };
      if (ticket.decisionId !== parsed.data) return denied;
      const expiresAt = Date.parse(ticket.expiresAt);
      if (ticket.workerLabel === unverifiedWorker || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return held;
      const { stage, operation, officeLabel, workerLabel, scopeFrom, scopeUntil, canReauthenticateWithPassword } = ticket;
      return { state: 'ready', pin: { ...active, ticket }, view: { stage, operation, officeLabel, workerLabel,
        scopeFrom, scopeUntil, expiresAt: ticket.expiresAt, canReauthenticateWithPassword } };
    } catch {
      return denied;
    }
  }

  async function dispatch(pin: Pin, previous: ManualGrantOutcome, form: FormData): Promise<Exclude<ManualGrantOutcome, 'review'>> {
    if (!ports.permitted() || previous !== 'review' ||
        form.getAll('intent').length !== 1 || form.get('intent') !== 'confirm-manual-initial-grant' ||
        form.getAll('password').length !== 1) return 'denied';
    const password = z.string().min(1).max(1024).safeParse(form.get('password'));
    if (!password.success) return 'denied';
    const reachable = async () => {
      const current = await read(pin.ticket.decisionId, pin);
      if (current.state !== 'ready') return current.state;
      // The same strict schema emits the same field order for both views.
      return current.view.canReauthenticateWithPassword && JSON.stringify(current.pin.ticket) === JSON.stringify(pin.ticket)
        ? 'ready' : 'held';
    };

    let dispatched = false;
    try {
      const before = await reachable();
      if (before !== 'ready') return before;
      if (!ports.permitted()) return 'denied';

      const { decisionId, reauthDecisionId, reviewId, stage } = pin.ticket;
      const { organizationId } = pin;
      // The independent reviewer uses a distinct proof action ID. Neither the
      // case route nor any form field supplies this value to the issuer.
      const { token } = await ports.issueProof(password.data, { organizationId, decisionId: reauthDecisionId, reviewId });
      if (!ports.permitted()) return 'denied';
      if (!reauthProof.safeParse(token).success) return 'held';
      const afterProof = await reachable();
      if (afterProof !== 'ready') return afterProof;
      if (!ports.permitted()) return 'denied';

      dispatched = true;
      const execute = stage === 'review' ? ports.confirmReview : ports.apply;
      const result = outcome.safeParse(await execute({ organizationId, decisionId, reviewId }, token));
      if (!ports.permitted() || activePin(await ports.readWorkspace())?.workspace !== pin.workspace ||
          !ports.permitted() || !result.success) return 'unknown';
      if (result.data.status === 'denied' || result.data.status === 'held') return result.data.status;
      const success = stage === 'review' ? 'confirmed' : 'applied';
      return result.data.status === success ? success : 'unknown';
    } catch {
      return dispatched ? 'unknown' : 'held';
    }
  }

  return { read, dispatch };
}
