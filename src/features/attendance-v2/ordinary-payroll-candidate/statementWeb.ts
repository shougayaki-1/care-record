import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { verificationWorkspace, type AssignmentGuard } from './payrollVerificationInbox';
import { verificationDownload } from './payrollVerification';
import { statementCard, statementStage, type StatementCard, type StatementResult } from './statement';

type Scope = { organizationId: string; caseId: string };
type Ports = {
  permitted(): boolean;
  multi(): boolean;
  workspace(): Promise<unknown>;
  read(scope: Scope): Promise<unknown>;
  proof(password: string, scope: { organizationId: string; decisionId: string; reviewId: string }): Promise<{ token: string }>;
  apply(input: Scope & { stage: StatementCard['stage']; requestId: string; pin: string; token: string }): Promise<unknown>;
};
type Binding = { caseId: string; digest: string; workspace: string; deadline: number };
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;
const recorded = z.strictObject({ status: z.literal('recorded'), stage: statementStage, published: z.boolean() });

export function statementHandler(p: Ports) {
  async function observe(caseId: string, prior?: Binding, guard?: AssignmentGuard) {
    if (!p.permitted() || !z.uuid().safeParse(caseId).success || (prior && prior.deadline <= Date.now())) return null;
    const actor = await verificationWorkspace(p, guard);
    if (!actor || (prior && prior.workspace !== actor.key) || !p.permitted()) return null;
    const scope = { organizationId: actor.organizationId, caseId };
    const parsed = statementCard.safeParse(await p.read(scope));
    if (!parsed.success || parsed.data.caseId !== caseId || !p.permitted()) return null;
    const card = parsed.data;
    const deadline = Date.parse(card.deadline);
    const digest = createHash('sha256').update(JSON.stringify(card)).digest('hex');
    if ((prior && (prior.caseId !== caseId || prior.digest !== digest || prior.deadline !== deadline))
      || (await verificationWorkspace(p, guard))?.key !== actor.key || !p.permitted() || deadline <= Date.now()
      || (card.detail.calculation === 'multirate' && !p.multi())) return null;
    return { scope, card, binding: { caseId, digest, workspace: actor.key, deadline } };
  }

  async function read(caseId: string, guard?: AssignmentGuard) {
    try {
      const first = await observe(caseId, undefined, guard);
      const latest = first && await observe(caseId, first.binding, guard);
      if (!latest || !p.permitted() || latest.binding.deadline <= Date.now()) return null;
      const { stage, progress, publish, canReauthenticateWithPassword, detail, worker, correction } = latest.card;
      return { detail, worker, binding: latest.binding, action: { stage, progress, publish, canReauthenticateWithPassword, correction } };
    } catch { return null; }
  }

  async function submit(binding: Binding, requestId: string, form: FormData): Promise<StatementResult> {
    let dispatched = false;
    try {
      if (!p.permitted() || !z.uuid().safeParse(requestId).success) return held;
      const current = await observe(binding.caseId, binding);
      if (!current || current.card.progress !== 'pending') return held;
      const { card, scope } = current;
      let token = '';
      if (card.decisionId && card.reviewId) {
        const password = z.string().min(1).max(1024).safeParse(form.get('password'));
        if (Array.from(form.keys()).length !== 1 || !password.success || !card.canReauthenticateWithPassword) return held;
        const proof = await p.proof(password.data, {
          organizationId: scope.organizationId, decisionId: card.decisionId, reviewId: card.reviewId,
        });
        if (!/^[A-Za-z0-9_-]{43}$/u.test(proof.token) || !await observe(binding.caseId, binding)) return held;
        token = proof.token;
      } else if (Array.from(form.keys()).length) return held;
      if (!p.permitted() || (card.detail.calculation === 'multirate' && !p.multi()) || binding.deadline <= Date.now()) return held;
      dispatched = true;
      const raw = await p.apply({ ...scope, requestId, pin: card.pin, stage: card.stage, token });
      if ((await verificationWorkspace(p))?.key !== binding.workspace || !p.permitted() || binding.deadline <= Date.now()
        || (card.detail.calculation === 'multirate' && !p.multi())) return unknown;
      if (z.strictObject({ status: z.literal('held') }).safeParse(raw).success) return held;
      if (card.stage !== 'retrieve') {
        const result = recorded.safeParse(raw);
        return result.success && result.data.stage === card.stage && result.data.published === card.publish ? result.data : unknown;
      }
      if (!await observe(binding.caseId, binding) || !p.permitted() || binding.deadline <= Date.now()) return unknown;
      const { seal, worked, gross, daily, weekly, over60 } = card.detail;
      const verified = verificationDownload({
        stage: card.stage, progress: card.progress, kind: card.correction?.kind ?? 'initial', pin: card.pin, outputPin: card.outputPin,
        outputSummary: card.summary ?? undefined, candidate: { frame: { caseId: scope.caseId, sealVersion: seal } },
        amount: { workedSeconds: worked, grossYen: gross, dailySeconds: daily, additionalWeeklySeconds: weekly, over60Seconds: over60 },
      }, raw);
      if (verified && card.correction?.kind === 'adjustment') {
        const result = z.object({ document: z.object({
          documentKind: z.literal('ordinary-adjustment-nonpayment-v1'), revisedRecordId: z.uuid(),
        }) }).safeParse(raw);
        return result.success
          ? { status: 'download', csv: verified.csv, recordId: result.data.document.revisedRecordId } : unknown;
      }
      return verified?.receipt
        ? { status: 'download', csv: verified.csv, recordId: verified.receipt.recordId } : unknown;
    } catch { return dispatched ? unknown : held; }
  }
  return { read, submit };
}
