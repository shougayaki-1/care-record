import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pinWorkspace, readWorkspacePin, workspaceSchema } from '../additional/additionalIdentityWeb';
import type { WorkerBindingPorts } from '../../permissions/worker-bindings/workerBindingWeb';

export const kindLabel = {
  manual: '勤務申告', correction: '勤怠訂正', visit: '訪問勤務', outside: '外部勤務', nonwork: '非勤務',
  attendance: '月締め', payroll: '給与計算', verification: '給与照合', 'external-payroll': '外部給与',
  sealed: '確定記録', publication: '本人への公開', authority: '担当権限', comparison: '照合結果',
};
export const stageLabel = {
  approved: '承認', remanded: '差戻し', approve: '承認', remand: '差戻し', reject: '却下',
  confirmed: '確認', returned: '差戻し', finalize: '確定', reopen: '締め解除', review: '審査',
  release: '公開', adjust: '調整明細', issue: '発行', retrieve: '取得', withdraw: '公開停止',
  grant: '付与', revoke: '失効',
};
export const decisionLabel = {
  'request-reapproval': '再審査を依頼', 'hold-disclosure': '再公開を保留し開示先を確認',
  'recheck-access': '権限を再評価',
};
const date = z.iso.date();
const item = z.strictObject({
  kind: z.enum(Object.keys(kindLabel) as (keyof typeof kindLabel)[]), stage: z.enum(Object.keys(stageLabel) as (keyof typeof stageLabel)[]),
  from: date, until: date, actedOn: date, subject: z.boolean(), operator: z.boolean(),
  decision: z.enum(['request-reapproval', 'hold-disclosure', 'recheck-access']),
}).refine(row => {
  const disclosure = ['release', 'adjust', 'issue', 'retrieve', 'withdraw'].includes(row.stage);
  const expected = row.kind === 'authority' ? 'recheck-access' : disclosure ? 'hold-disclosure' : 'request-reapproval';
  return row.from < row.until && (row.subject || row.operator) && row.decision === expected;
});
const ticketSchema = z.strictObject({
  from: date, until: date.nullable(), caseId: z.uuid(), reviewId: z.uuid(),
  pin: z.string().regex(/^[a-f0-9]{64}$/), canConfirm: z.boolean(), items: z.array(item),
}).refine(t => t.caseId !== t.reviewId && (!t.until || t.from < t.until)
  && t.items.every(row => !row.subject || ((!t.until || row.from < t.until) && row.until > t.from)));

type Scope = { organizationId: string; caseId: string; reviewId: string; pin: string };
export type ImpactPorts = Pick<WorkerBindingPorts, 'permitted' | 'readWorkspace' | 'readCase' | 'proof'> & {
  refer(scope: Scope, token: string): Promise<unknown>;
};
export type ImpactOutcome = 'idle' | 'referred' | 'held' | 'unknown';
type Binding = Readonly<{ caseId: string; workspace: string; digest: string }>;

export async function readImpact(ports: ImpactPorts, value: unknown, expected?: Binding) {
  try {
    if (!ports.permitted()) return null;
    const id = z.uuid().safeParse(value);
    if (!id.success) return null;
    const who = workspaceSchema.safeParse(await ports.readWorkspace());
    if (!who.success || !ports.permitted()) return null;
    const workspace = pinWorkspace(who.data);
    if (expected && (expected.caseId !== id.data || expected.workspace !== workspace)) return null;
    const scope = { organizationId: who.data.organizationId, caseId: id.data };
    const read = ticketSchema.safeParse(await ports.readCase(scope));
    if (!read.success || read.data.caseId !== id.data) return null;
    const digest = createHash('sha256').update(JSON.stringify(read.data)).digest('hex');
    if (expected && digest !== expected.digest) return null;
    if (await readWorkspacePin(ports) !== workspace || !ports.permitted()) return null;
    return {
      scope: { ...scope, reviewId: read.data.reviewId, pin: read.data.pin },
      binding: { caseId: id.data, workspace, digest },
      ticket: read.data,
    };
  } catch { return null; }
}

export async function referImpact(ports: ImpactPorts, binding: Binding, prior: ImpactOutcome, form: FormData): Promise<ImpactOutcome> {
  if (prior !== 'idle') return prior;
  if (!ports.permitted() || form.getAll('intent').length !== 1 || form.get('intent') !== 'refer-impact'
      || form.getAll('password').length !== 1) return 'held';
  const password = z.string().min(1).max(1024).safeParse(form.get('password'));
  if (!password.success) return 'held';
  let dispatched = false;
  try {
    const before = await readImpact(ports, binding.caseId, binding);
    if (!before?.ticket.canConfirm) return 'held';
    const { organizationId, caseId, reviewId } = before.scope;
    const proof = await ports.proof(password.data, { organizationId, decisionId: caseId, reviewId });
    if (typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof) || !ports.permitted()) return 'held';
    const after = await readImpact(ports, binding.caseId, binding);
    if (!after?.ticket.canConfirm || !ports.permitted()) return 'held';
    dispatched = true;
    const outcome = await ports.refer(after.scope, proof);
    if (await readWorkspacePin(ports) !== binding.workspace || !ports.permitted()) return 'unknown';
    return outcome === 'referred' || outcome === 'held' ? outcome : 'unknown';
  } catch { return dispatched ? 'unknown' : 'held'; }
}
