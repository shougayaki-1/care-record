import 'server-only';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import { ordinaryCalculationFrameSchema } from '../ordinary-calculation/calculateOrdinaryCandidate';
import {
  calculateOrdinaryPayrollCandidate, ordinaryPayrollMoneySchema, type OrdinaryPayrollCandidateView,
} from './calculateOrdinaryPayrollCandidate';

const caseId = z.uuid();
const date = z.iso.date();
const expiry = z.iso.datetime({ offset: true });
const valuePin = z.string().length(64).regex(/^[a-f0-9]{64}$/u);
const card = z.strictObject({
  caseId, workerLabel: z.string().min(1).max(120).refine(s => s === s.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)),
  periodStart: date, periodEndExclusive: date, expiresAt: expiry,
}).refine(c => c.periodStart < c.periodEndExclusive);
const listReply = z.strictObject({ status: z.literal('ready'), cases: z.array(card).min(1).max(20) })
  .refine(v => new Set(v.cases.map(c => c.caseId)).size === v.cases.length);
const heldReply = z.strictObject({
  status: z.literal('held'), caseId, periodStart: date, periodEndExclusive: date, expiresAt: expiry, valuePin,
  reason: z.enum(['source', 'master', 'value', 'actual', 'rule', 'scope', 'boundary', 'rounding', 'basis', 'credit', 'eligibility', 'overlap', 'versions']),
}).refine(v => v.periodStart < v.periodEndExclusive);
export const readyPayrollCandidateSchema = z.strictObject({
  status: z.literal('ready'), expiresAt: expiry, valuePin, frame: ordinaryCalculationFrameSchema, money: ordinaryPayrollMoneySchema,
});
const readReply = z.union([heldReply, readyPayrollCandidateSchema]);

type Workspace = z.infer<typeof workspaceSchema>;
export type OrdinaryPayrollCandidateCase = Readonly<Omit<z.infer<typeof card>, 'expiresAt'>>;
type Ports = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<unknown>;
  list: (organizationId: string) => Promise<unknown>;
  read: (organizationId: string, id: string) => Promise<unknown>;
}>;
const live = (expiresAt: string) => Date.parse(expiresAt) > Date.now();

export function ordinaryPayrollCandidateReader(p: Ports) {
  async function workspace() {
    if (!p.permitted()) return null;
    const checked = workspaceSchema.safeParse(await p.readWorkspace());
    return checked.success && p.permitted() ? checked.data : null;
  }
  async function same(initial: Workspace) {
    const fresh = await workspace();
    return fresh !== null && pinWorkspace(fresh) === pinWorkspace(initial);
  }
  async function list() {
    try {
      const w = await workspace();
      if (!w) return null;
      const first = listReply.safeParse(await p.list(w.organizationId));
      if (!first.success || !first.data.cases.every(c => live(c.expiresAt)) || !await same(w)) return null;
      const latest = listReply.safeParse(await p.list(w.organizationId));
      if (!latest.success || JSON.stringify(first.data) !== JSON.stringify(latest.data) || !await same(w)
        || !p.permitted() || !latest.data.cases.every(c => live(c.expiresAt))) return null;
      const cases: OrdinaryPayrollCandidateCase[] = latest.data.cases.map(c => ({
        caseId: c.caseId, workerLabel: c.workerLabel, periodStart: c.periodStart, periodEndExclusive: c.periodEndExclusive,
      }));
      return { workspace: pinWorkspace(w), deadline: Math.min(...latest.data.cases.map(c => Date.parse(c.expiresAt))), cases };
    } catch { return null; }
  }
  // Internal-only receipt: use the exact final authorization observation to
  // combine independently protected presentation bits without crossing actors.
  async function readReceipt(id: string): Promise<{view:OrdinaryPayrollCandidateView;workspace:string;deadline:number}|null> {
    if (!caseId.safeParse(id).success) return null;
    try {
      const w = await workspace();
      if (!w) return null;
      const first = readReply.safeParse(await p.read(w.organizationId, id));
      if (!first.success || !live(first.data.expiresAt) || !await same(w)) return null;
      const input = first.data;
      if ((input.status === 'held' ? input.caseId : input.frame.caseId) !== id) return null;
      const result: OrdinaryPayrollCandidateView = input.status === 'held'
        ? { status: 'held', periodStart: input.periodStart, periodEndExclusive: input.periodEndExclusive, reason: input.reason }
        : calculateOrdinaryPayrollCandidate(input.frame, input.money);
      if (!p.permitted()) return null;
      // Do not return stale salary if either the exact amount/source frame,
      // active workspace, scopes, live grant, or native mode changed mid-read.
      const latest = readReply.safeParse(await p.read(w.organizationId, id));
      if (!latest.success || JSON.stringify(input) !== JSON.stringify(latest.data)
        || !await same(w) || !p.permitted() || !live(latest.data.expiresAt)) return null;
      return {view:result,workspace:pinWorkspace(w),deadline:Date.parse(latest.data.expiresAt)};
    } catch { return null; }
  }
  async function read(id: string): Promise<OrdinaryPayrollCandidateView | null> {
    return (await readReceipt(id))?.view??null;
  }
  return { list, read, readReceipt };
}
