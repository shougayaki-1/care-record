import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';
import { computeOrdinaryHourlyLine, renderIssuedOrdinaryPayrollCsv } from './ordinaryPayroll';

const id = z.uuid();
const value = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const amount = z.strictObject({ confirmedWorkedSeconds: value, hourlyYen: value, grossYen: value });
const workspace = z.strictObject({ organizationId: id, actorId: id, sessionId: z.string().min(1).max(512) });
const decision = z.strictObject({
  stage: z.enum(['review','finalize','release']), proofActionId: id, reviewId: id,
  canReauthenticateWithPassword: z.boolean(), expiresAt: z.iso.datetime({offset:true}),
});
const pins = {
  periodStart: z.string().refine(s=>s.endsWith('-01') && isPrivilegeJstDate(s)),
  attendanceCloseVersion: value, rateRevision: value,
};
const reply = z.discriminatedUnion('status', [
  z.strictObject({ status:z.literal('denied') }),
  z.strictObject({ status:z.literal('held') }),
  z.strictObject({ status:z.literal('historical'), ...pins, ...amount.shape }),
  z.strictObject({ status:z.enum(['unfinalized','finalized']), caseId:id, ...pins,
    amount:amount.nullable(), decision:decision.nullable(), canIssue:z.boolean(), downloadableIssuanceId:id.nullable(),
    revisionAvailable:z.literal(true).optional(), adjustmentAvailable:z.literal(true).optional() }),
]);
const statusOnly = z.strictObject({status:z.enum(['denied','held','reviewed','finalized','released','issued'])});
const retrieved = z.strictObject({status:z.literal('retrieved'),caseId:id,issuanceId:id,recordId:id,
  confirmedWorkedSeconds:value,grossYen:value,templateRevision:z.string()});
type Workspace = z.infer<typeof workspace>;
type Current = Extract<z.infer<typeof reply>, {caseId:string}>;
type Historical = Extract<z.infer<typeof reply>, {status:'historical'}>;
type Stage = z.infer<typeof decision>['stage'];
type Ref = Readonly<{organizationId:string;caseId:string}>;
type Pin = Readonly<{ current:Current; workspace:Workspace }>;
type CurrentView = Readonly<Pick<Current,'status'|'periodStart'|'attendanceCloseVersion'|'rateRevision'|'amount'|'canIssue'> & {
  stage:Stage|null;canConfirm:boolean;canRetrieve:boolean;revisionAvailable?:true;adjustmentAvailable?:true;
}>;
export type OrdinaryPayrollView = Readonly<{status:'held'}> | Readonly<Historical> | CurrentView;
export type OrdinaryPayrollActionReply =
  Readonly<{status:z.infer<typeof statusOnly>['status']|'unknown'}> | Readonly<{status:'download';csv:string}>;

type Ports = Readonly<{
  permitted:()=>boolean;
  workspace:()=>Promise<unknown>;
  read:(ref:Ref)=>Promise<unknown>;
  proof:(password:string, binding:{organizationId:string;decisionId:string;reviewId:string})=>Promise<{token:string}>;
  confirm:(args:Ref&{stage:Stage;reviewId:string;token:string})=>Promise<unknown>;
  issue:(args:Ref&{requestId:string})=>Promise<unknown>;
  retrieve:(args:Ref&{requestId:string;issuanceId:string})=>Promise<unknown>;
}>;
function same(a:Workspace,b:Workspace) {
  return a.actorId===b.actorId && a.organizationId===b.organizationId && a.sessionId===b.sessionId;
}
function exact(data:z.infer<typeof amount>) {
  const total = computeOrdinaryHourlyLine(data.confirmedWorkedSeconds,data.hourlyYen);
  return total.state==='calculated' && total.grossYen===data.grossYen;
}
export function ordinaryPayrollWeb(ports:Ports) {
  async function read(caseId:unknown,expected?:Workspace) {
    const denied = {view:{status:'denied'}} as const;
    try {
      const parsed = id.safeParse(caseId);
      if (!parsed.success || !ports.permitted()) return denied;
      const current = workspace.safeParse(await ports.workspace());
      if (!current.success || !ports.permitted() || (expected && !same(current.data,expected))) return denied;
      const data = reply.safeParse(await ports.read({caseId:parsed.data,organizationId:current.data.organizationId}));
      if (!data.success || data.data.status==='denied' || !ports.permitted()) return denied;
      const after = workspace.safeParse(await ports.workspace());
      if (!after.success || !same(after.data,current.data) || !ports.permitted()) return denied;
      // No older amount or issue/download affordance after the workspace
      // round-trip. Re-enter the real native permission/evidence gate and make
      // sure it approves the exact same view. No further awaited operation
      // precedes returning that sensitive snapshot.
      const fresh = reply.safeParse(await ports.read({caseId:parsed.data,organizationId:after.data.organizationId}));
      if (!fresh.success || !ports.permitted() || fresh.data.status==='denied'
        || JSON.stringify(fresh.data)!==JSON.stringify(data.data)) return denied;
      const row = fresh.data;
      if (row.status==='held') return {view:row} as const;
      if (row.status==='historical') return exact(row)?{view:row} as const:denied;
      if (row.caseId!==parsed.data || (row.amount && !exact(row.amount))
        || (row.status==='unfinalized' && (!row.amount || row.canIssue || row.downloadableIssuanceId || row.decision?.stage==='release'))
        || (row.status==='finalized' && row.decision && row.decision.stage!=='release')
        || (row.revisionAvailable && !row.amount)
        || (row.adjustmentAvailable && row.status!=='finalized')
        || ((row.revisionAvailable || row.adjustmentAvailable) && (row.canIssue || row.downloadableIssuanceId || row.decision?.stage==='release'))
        || (row.decision && (!row.amount || (row.decision.stage==='finalize')!==(row.caseId===row.decision.proofActionId)))) return denied;
      const view:CurrentView = {
        status:row.status,periodStart:row.periodStart,attendanceCloseVersion:row.attendanceCloseVersion,rateRevision:row.rateRevision,
        amount:row.amount,stage:row.decision?.stage??null,
        canConfirm:!!row.decision?.canReauthenticateWithPassword && Date.parse(row.decision.expiresAt)>Date.now(),
        canIssue:row.canIssue,canRetrieve:row.downloadableIssuanceId!==null,
        ...(row.revisionAvailable ? {revisionAvailable:true as const} : {}),
        ...(row.adjustmentAvailable ? {adjustmentAvailable:true as const} : {}),
      };
      return {view,pin:{current:row,workspace:after.data}} as const;
    } catch { return denied; }
  }
  async function dispatch(pin:Pin,operation:'confirm'|'issue'|'retrieve',requestId:string,form:FormData):Promise<OrdinaryPayrollActionReply> {
    if (!ports.permitted() || !id.safeParse(requestId).success) return {status:'denied'};
    const {current,workspace:expected} = pin;
    const stable = async () => {
      const check = await read(current.caseId,expected);
      return 'pin' in check && check.pin && JSON.stringify(check.pin.current)===JSON.stringify(current);
    };
    const ref = {caseId:current.caseId,organizationId:expected.organizationId};
    let invoked = false;
    try {
      if (!await stable() || !ports.permitted()) return {status:'held'};
      let raw:unknown;
      if (operation==='confirm') {
        const password = z.string().min(1).max(1024).safeParse(form.get('password'));
        const stage = current.decision;
        if (form.getAll('password').length!==1 || !password.success || !stage?.canReauthenticateWithPassword ||
          Date.parse(stage.expiresAt)<=Date.now()) return {status:'denied'};
        const proof = await ports.proof(password.data,{organizationId:ref.organizationId,decisionId:stage.proofActionId,reviewId:stage.reviewId});
        if (!/^[A-Za-z0-9_-]{43}$/.test(proof.token) || !ports.permitted() || !await stable()
          || !ports.permitted() || Date.parse(stage.expiresAt)<=Date.now()) return {status:'held'};
        invoked=true;
        raw=await ports.confirm({...ref,stage:stage.stage,reviewId:stage.reviewId,token:proof.token});
      } else if (operation==='issue') {
        if (!current.canIssue) return {status:'denied'};
        invoked=true;
        raw=await ports.issue({...ref,requestId});
      } else {
        if (!current.downloadableIssuanceId) return {status:'denied'};
        invoked=true;
        raw=await ports.retrieve({...ref,requestId,issuanceId:current.downloadableIssuanceId});
      }
      const after = workspace.safeParse(await ports.workspace());
      if (!after.success || !same(after.data,expected) || !ports.permitted()) return {status:'unknown'};
      const status = statusOnly.safeParse(raw);
      if (status.success) {
        const result = status.data.status;
        if (result==='denied' || result==='held') return status.data;
        const expectedStatus = operation==='issue'?'issued':operation==='confirm' && current.decision
          ? ({review:'reviewed',finalize:'finalized',release:'released'}as const)[current.decision.stage]:null;
        return result===expectedStatus?status.data:{status:'unknown'};
      }
      const receipt=retrieved.safeParse(raw);
      if (operation!=='retrieve' || !receipt.success || receipt.data.caseId!==current.caseId ||
        receipt.data.issuanceId!==current.downloadableIssuanceId || !await stable() || !ports.permitted()) return {status:'unknown'};
      const {recordId,confirmedWorkedSeconds,grossYen,templateRevision}=receipt.data;
      if (current.amount && (confirmedWorkedSeconds!==current.amount.confirmedWorkedSeconds || grossYen!==current.amount.grossYen))
        return {status:'unknown'};
      const csv=renderIssuedOrdinaryPayrollCsv({recordId,confirmedWorkedSeconds,grossYen,templateRevision});
      return csv===null?{status:'unknown'}:{status:'download',csv};
    } catch { return {status:invoked?'unknown':'held'}; }
  }
  return {read,dispatch};
}
