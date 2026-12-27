import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import {
  verificationCard, verificationDownload, verifiedCalculation, type VerificationCard, type VerificationReceipt,
} from './payrollVerification';

type AuthoritativeScope = Readonly<{ organizationId: string; caseId: string }>;
type Write = AuthoritativeScope & Readonly<{
  stage: VerificationCard['stage']; pin: string; token: string; requestId: string;
}>;
type Ports = Readonly<{
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  read: (scope: AuthoritativeScope) => Promise<unknown>;
  proof: (password: string, scope: { organizationId: string; decisionId: string; reviewId: string }) => Promise<{ token: string }>;
  apply: (args: Write) => Promise<unknown>;
}>;

const expectedSuccess = { review: 'reviewed', finalize: 'finalized', release: 'released', issue: 'issued' } as const;
const status = z.strictObject({ status: z.enum(['held','reviewed','finalized','released','issued']) });
export type PayrollVerificationResult =
  | Readonly<{ status: z.infer<typeof status>['status'] | 'unknown' }>
  | Readonly<{ status: 'download'; csv: string; receipt?: VerificationReceipt }>;

type Pin = Readonly<{ workspace: string; caseId: string; digest: string; deadline: number }>;
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;

export function payrollVerificationHandler(p: Ports) {
  async function workspace() {
    if (!p.permitted()) return null;
    const w = workspaceSchema.safeParse(await p.workspace());
    return w.success && p.permitted() ? { key: pinWorkspace(w.data), organizationId: w.data.organizationId } : null;
  }

  // Pin the entire strictly parsed native response in the server closure by
  // digest only. A change of session, authority, stage, any interval, amount,
  // material or proof invalidates the operation before any disclosure.
  async function observe(caseId: string, expected?: Pin) {
    if (!z.uuid().safeParse(caseId).success || (expected && expected.deadline <= Date.now())) return null;
    const current = await workspace();
    if (!current || !p.permitted() || (expected && expected.workspace !== current.key)) return null;
    const scope = { organizationId: current.organizationId, caseId };
    const parsed = verificationCard.safeParse(await p.read(scope));
    if (!parsed.success || !p.permitted() || parsed.data.candidate.frame.caseId !== caseId) return null;
    const card = parsed.data;
    const deadline = Date.parse(card.deadline);
    const digest = createHash('sha256').update(JSON.stringify(card)).digest('hex');
    if (deadline <= Date.now() || (expected && (expected.caseId !== caseId || expected.digest !== digest
      || expected.deadline !== deadline))) return null;
    const calculated = verifiedCalculation(card);
    if (!calculated || (await workspace())?.key !== current.key || !p.permitted() || deadline <= Date.now()) return null;
    const pin: Pin = { caseId, digest, workspace: current.key, deadline };
    return { calculated, scope, card, pin };
  }

  async function read(caseId: string) {
    try {
      const initial = await observe(caseId);
      if (!initial || !p.permitted()) return null;
      const latest = await observe(caseId, initial.pin);
      if (!latest || !p.permitted() || latest.pin.deadline <= Date.now()) return null;
      const { calculated, pin } = latest;
      return { ...calculated, pin, workspace: pin.workspace, deadline: pin.deadline };
    } catch { return null; }
  }

  async function dispatch(pin: Pin, requestId: string, form: FormData): Promise<PayrollVerificationResult> {
    let sent = false;
    try {
      if (!p.permitted() || !z.uuid().safeParse(requestId).success) return held;
      const fresh = await observe(pin.caseId, pin);
      if (!fresh || !p.permitted() || fresh.card.progress !== 'pending') return held;
      const { card, scope } = fresh;
      const { stage } = card;
      const fields = Array.from(form.keys());
      let token = '';
      if (stage !== 'issue' && stage !== 'retrieve') {
        const password = z.string().min(1).max(1024).safeParse(form.get('password'));
        if (fields.length !== 1 || fields[0] !== 'password' || !password.success
          || !card.proofActionId || !card.reviewId || !card.canReauthenticateWithPassword || Date.now() >= pin.deadline) return held;
        const proof = await p.proof(password.data, {
          organizationId: scope.organizationId, decisionId: card.proofActionId, reviewId: card.reviewId,
        });
        if (!p.permitted() || !z.string().length(43).regex(/^[A-Za-z0-9_-]+$/u).safeParse(proof.token).success
          || !await observe(pin.caseId, pin)) return held;
        token = proof.token;
      } else if (fields.length) return held;
      if (!p.permitted() || Date.now() >= pin.deadline) return held;
      sent = true;
      const result = await p.apply({ ...scope, stage, pin: card.pin, token, requestId });
      if (!p.permitted() || (await workspace())?.key !== pin.workspace || !p.permitted() || Date.now() >= pin.deadline) return unknown;
      const receipt = status.safeParse(result);
      if (receipt.success) {
        if (receipt.data.status === 'held') return held;
        return stage !== 'retrieve' && receipt.data.status === expectedSuccess[stage] ? receipt.data : unknown;
      }
      // After a retrieval event, the same authorized issuance must still be
      // live for this actor. An interrupted dispatch is never retried here.
      if (stage !== 'retrieve' || !await observe(pin.caseId, pin) || !p.permitted() || Date.now() >= pin.deadline) return unknown;
      const download = verificationDownload(card, result);
      return download === null ? unknown : { status: 'download', ...download };
    } catch { return sent ? unknown : held; }
  }
  return { read, dispatch };
}
