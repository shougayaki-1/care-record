import 'server-only';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import { calculateOrdinaryCandidate, ordinaryCalculationFrameSchema, type OrdinaryCalculationView, type OrdinaryCalculationFrame } from './calculateOrdinaryCandidate';

const id=z.uuid(), date=z.iso.date(), expiry=z.iso.datetime({offset:true});
const framePin=z.string().length(64).regex(/^[a-f0-9]{64}$/u);
const caseCard=z.strictObject({
  caseId:id,workerLabel:z.string().min(1).max(120).refine(s=>s===s.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)),
  periodStart:date,periodEndExclusive:date,expiresAt:expiry,
}).refine(x=>x.periodStart<x.periodEndExclusive);
const listReply=z.strictObject({status:z.literal('ready'),cases:z.array(caseCard).min(1).max(20)})
  .refine(x=>new Set(x.cases.map(c=>c.caseId)).size===x.cases.length);
const heldReply=z.strictObject({status:z.literal('held'),caseId:id,periodStart:date,periodEndExclusive:date, expiresAt:expiry,framePin,
  reason:z.enum(['actual','coverage','external','rule','calendar','schedule','boundary','period','versions'])})
  .refine(x=>x.periodStart<x.periodEndExclusive);
const readyReply=z.strictObject({status:z.literal('ready'),expiresAt:expiry,frame:ordinaryCalculationFrameSchema});
const readReply=z.union([heldReply,readyReply]);
type ReadIssue = 'read-failed' | 'stale' | 'contradictory';
type Observation = { reason: ReadIssue; workspace: string };
type Workspace=z.infer<typeof workspaceSchema>;
type Case=z.infer<typeof caseCard>;
export type OrdinaryCalculationCase=Omit<Case,'expiresAt'>;
export type BeforeTimeRecheck = (
  workspace: string, period: Pick<OrdinaryCalculationView, 'periodStart' | 'periodEndExclusive'>,
  matchesTimeFrame: (frame: OrdinaryCalculationFrame) => boolean,
) => Promise<void>;
type Ports=Readonly<{
  permitted:()=>boolean;readWorkspace:()=>Promise<unknown>;
  list:(organizationId:string)=>Promise<unknown>;
  read:(organizationId:string,caseId:string)=>Promise<unknown>;
}>;
const live=(expiresAt:string)=>Number.isFinite(Date.parse(expiresAt))&&Date.parse(expiresAt)>Date.now();
function visible({caseId,workerLabel,periodStart,periodEndExclusive}:Case):OrdinaryCalculationCase {
  return {caseId,workerLabel,periodStart,periodEndExclusive};
}
export function ordinaryCalculationReader(p:Ports){
  async function workspace(){const w=workspaceSchema.safeParse(await p.readWorkspace());return w.success&&p.permitted()?w.data:null;}
  async function same(w:Workspace){const fresh=await workspace();return !!fresh&&pinWorkspace(fresh)===pinWorkspace(w);}
  async function list() {
    if(!p.permitted())return null;
    try {
      const w=await workspace();if(!w)return null;
      const first=listReply.safeParse(await p.list(w.organizationId));
      if(!first.success||!first.data.cases.every(c=>live(c.expiresAt))||!await same(w))return null;
      const second=listReply.safeParse(await p.list(w.organizationId));
      if(!second.success||JSON.stringify(second.data)!==JSON.stringify(first.data)
        ||!await same(w)||!p.permitted()||!second.data.cases.every(c=>live(c.expiresAt)))return null;
      return {workspace:pinWorkspace(w),deadline:Math.min(...second.data.cases.map(c=>Date.parse(c.expiresAt))),
        cases:second.data.cases.map(visible)};
    }catch{return null;}
  }
  async function readReceipt(caseId:string, beforeFinal?: BeforeTimeRecheck, observe?: (issue: Observation) => void):Promise<{view:OrdinaryCalculationView;workspace:string;deadline:number}|null>{
    if(!p.permitted()||!id.safeParse(caseId).success)return null;
    try{
      const w=await workspace();if(!w)return null;
      const attempt = async () => {
        // A denial is opaque. Only a known read fault or inconsistent data may
        // yield a notice. Neither is an admission to the calculation.
        const mark = (reason: ReadIssue) => observe?.({ reason, workspace: pinWorkspace(w) });
        let raw: unknown;
        try { raw = await p.read(w.organizationId,caseId); }
        catch { mark('read-failed'); return null; }
        if (raw === null || raw === undefined || (typeof raw === 'object' && 'status' in raw && raw.status === 'denied')) return null;
        const parsed = readReply.safeParse(raw);
        if (!parsed.success) { mark('contradictory'); return null; }
        return parsed.data;
      };
      const current = await attempt();
      if(!current||!live(current.expiresAt)||!await same(w))return null;
      const a=current;
      if((a.status==='held'?a.caseId:a.frame.caseId)!==caseId)return null;
      // Run the existing arithmetic only on the exact first authenticated
      // native projection; discard every output if any subsequent pin drifts.
      const result:OrdinaryCalculationView=a.status==='held'
        ? {status:'held',reason:a.reason,periodStart:a.periodStart,periodEndExclusive:a.periodEndExclusive}
        : calculateOrdinaryCandidate(a.frame);
      if(!p.permitted())return null;
      // Only the explicit recheck nests a separate admission. Compare the
      // entire native time reply, including its pin, after that read.
      if (beforeFinal) {
        await beforeFinal(pinWorkspace(w), { periodStart: result.periodStart, periodEndExclusive: result.periodEndExclusive },
          frame => a.status === 'ready' && JSON.stringify(a.frame) === JSON.stringify(frame));
        if (!await same(w) || !live(a.expiresAt)) return null;
      }
      const final=await attempt();
      if(!final||!await same(w)||!p.permitted()||!live(a.expiresAt)||!live(final.expiresAt))return null;
      if(JSON.stringify(final)!==JSON.stringify(a)){
        if ((final.status==='held'?final.caseId:final.frame.caseId) === caseId) {
          observe?.({reason:'stale',workspace:pinWorkspace(w)});
        }
        return null;
      }
      return {view:result,workspace:pinWorkspace(w),deadline:Date.parse(final.expiresAt)};
    }catch{return null;}
  }
  async function read(caseId:string):Promise<OrdinaryCalculationView|null>{
    return (await readReceipt(caseId))?.view??null;
  }
  // The diagnostic projection is only for this page. It can never be reused
  // as a navigation, payroll, approval or cross-screen receipt.
  async function readPage(caseId: string) {
    const notices: Observation[] = [];
    const receipt = await readReceipt(caseId, undefined, issue => notices.push(issue));
    if (receipt) return receipt;
    const issue = notices[0];
    if (!issue || !p.permitted()) return null;
    const admitted = await list();
    const card = admitted?.cases.find(c => c.caseId === caseId);
    if (!admitted || !card || admitted.workspace !== issue.workspace || admitted.deadline <= Date.now() || !p.permitted()) return null;
    return { issue: issue.reason, periodStart: card.periodStart, periodEndExclusive: card.periodEndExclusive };
  }
  return {list,read,readReceipt,readPage};
}
