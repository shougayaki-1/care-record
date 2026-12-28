import 'server-only';

import { z } from 'zod';
import { calendarRange } from '@/features/attendance-v2/holidays/holidayCalendarContract';
import { pinWorkspace, workspaceSchema } from './admin/identity/additional/additionalIdentityWeb';

type CurrentTaskStage='prepare'|'sign'|'review'|'start'|'approve'|'apply';
type TaskWithStage=Readonly<{stage:CurrentTaskStage;expiresAt:string}>;
type ScopedTasks=Readonly<{workspace:string;tasks:readonly (TaskWithStage & Readonly<{stage:'prepare'|'sign'|'review'|'apply'}>)[]}>;
type ScopedSetupTasks=Readonly<{workspace:string;tasks:readonly (TaskWithStage & Readonly<{kind:'manual-issue'|'manual-revoke'|'payroll-setup';stage:'review'|'apply'}>)[]}>;
type ScopedOfficeSourceTasks=Readonly<{workspace:string;tasks:readonly (TaskWithStage & Readonly<{stage:'start'|'approve'|'apply'}>)[]}>;
type ScopedOfficeGrantTasks=Readonly<{workspace:string;tasks:readonly (TaskWithStage & Readonly<{stage:'review'|'apply'}>)[]}>;
export type RootTaskPhase='prepare'|'start'|'sign'|'review'|'apply';
type ScopedOfficeDirectory=Readonly<{workspace:string;page:Readonly<{status:'offices';offices:readonly unknown[]}>|Readonly<{status:'ready'}>}>;
type ScopedDay=Readonly<{workspace:unknown;day:string}>;
type ScopedMonth=Readonly<{workspace:unknown;month:string}>;
type ScopedExternal=Readonly<{workspace:unknown;ownDate:string|null;adminDate:string|null}>;
type ScopedCalendarRange=Readonly<{workspace:unknown;from:string;until:string}>;
type ScopedCalculation=Readonly<{workspace:string;available:true;deadline:number}>;
type ScopedRuleHistory=Readonly<{workspace:string;expiresAt:number}>;
type ScopedRuleChoice=Readonly<{workspace:string;proposalUntil:number|null;confirmationUntil:number|null}>;
type ScopedPayrollChoice=Readonly<{workspace:string;proposalUntil:number|null;confirmationUntil:number|null;selected:boolean}>;
type ChoicePhases=Readonly<{propose:boolean;confirm:boolean;selected:boolean}>;
const noChoice=():ChoicePhases=>({propose:false,confirm:false,selected:false});
const section11Empty=()=>({
  assignedClose:false,
  externalOwnDay:null as string|null,externalAdminDay:null as string|null,
  visitDutyOwnDay:null as string|null,visitDutyAdminDay:null as string|null,
  calendarRange:null as Readonly<{from:string;until:string}>|null,calendarOwnMonth:null as string|null,
  payrollSource:noChoice(),payrollItemMaster:noChoice(),payrollValueEvidence:noChoice(),
  workerBinding:[] as RootTaskPhase[],ordinaryRule:{propose:false,confirm:false},calculationCandidate:false,ordinaryRuleHistory:false,payrollCandidate:false,allocationClaims:false,allocationValuePolicies:false,
});
export type AdditionalEntryPorts=Readonly<{
  permitted:()=>boolean;
  setupPayrollPermitted:()=>boolean;
  payrollPermitted:()=>boolean;
  workspace:()=>Promise<unknown>;
  identity:()=>Promise<ScopedTasks|null>;
  setup:()=>Promise<ScopedSetupTasks|null>;
  officeSource:()=>Promise<ScopedOfficeSourceTasks|null>;
  officePrepare:()=>Promise<ScopedOfficeDirectory|null>;
  officeGrant:()=>Promise<ScopedOfficeGrantTasks|null>;
  schedule:()=>Promise<ScopedDay|null>;
  pendingReview:(otherRootReads:Promise<unknown>)=>Promise<ScopedMonth|null>;
  assignedClose:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedCalculation|null>;
  payroll:()=>Promise<ScopedMonth|null>;
  externalWork:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedExternal|null>;
  visitDuty:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedExternal|null>;
  ordinaryRuleHistory:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedRuleHistory|null>;
  calendar:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedCalendarRange|null>;
  ownCalendar:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedMonth|null>;
  payrollSourcePermitted:()=>boolean;
  payrollItemMasterPermitted:()=>boolean;
  calculationPermitted:()=>boolean;
  calculation:()=>Promise<ScopedCalculation|null>;
  payrollCandidatePermitted:()=>boolean;
  payrollCandidate:()=>Promise<ScopedCalculation|null>;
  payrollValueEvidencePermitted:()=>boolean;
  payrollValueEvidence:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedPayrollChoice|null>;
  allocationClaimPermitted:()=>boolean;
  allocationClaims:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedCalculation|null>;
  allocationValuePolicyPermitted:()=>boolean;
  allocationValuePolicies:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedCalculation|null>;
  workerBinding:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedOfficeGrantTasks|null>;
  ordinaryRule:(beforeFinal:()=>Promise<unknown>)=>Promise<ScopedRuleChoice|null>;
  payrollSource:()=>Promise<ScopedPayrollChoice|null>;
  payrollItemMaster:()=>Promise<ScopedPayrollChoice|null>;
}>;

const month=z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u);
const day=z.iso.date();
const noTaskPhases=()=>({identity:[] as RootTaskPhase[],setup:[] as RootTaskPhase[],officeSource:[] as RootTaskPhase[],officeGrant:[] as RootTaskPhase[]});
const empty=()=>({identity:false,setup:false,officeSource:false,officePrepare:false,officeGrant:false,taskPhases:noTaskPhases(),scheduleDay:null as string|null,pendingMonth:null as string|null,payrollMonth:null as string|null,section11:section11Empty()});
const safe=async<T>(probe:()=>Promise<T|null>):Promise<T|null>=>{try{return await probe();}catch{return null;}};

/** Native domain admissions remain independent. Only the existing current
 * selector is shared, never inferred permission. Project fixed navigation
 * bits/date values after a common principal and feature switch recheck. */
export async function readAdditionalRootEntries(p:AdditionalEntryPorts,otherRootReads?:Promise<unknown>){
  if(!p.permitted())return empty();
  try{
    const w=workspaceSchema.safeParse(await p.workspace());
    if(!w.success||!p.permitted())return empty();
    const pin=pinWorkspace(w.data);
    const setupPay=p.setupPayrollPermitted(),pay=p.payrollPermitted();
    const sourcePay=p.payrollSourcePermitted(),itemPay=p.payrollItemMasterPermitted(),calculate=p.calculationPermitted(),payrollCandidateOn=p.payrollCandidatePermitted(),payrollValueEvidenceOn=p.payrollValueEvidencePermitted(),allocationClaimsOn=p.allocationClaimPermitted(),allocationValuePoliciesOn=p.allocationValuePolicyPermitted();
    // New independent domain's final native read awaits only legacy reads.
    // The pending-review #571 admission waits all sibling results instead.
    const legacyOnly=()=>Promise.resolve(otherRootReads);
    const afterLegacy=async<T>(enabled:()=>boolean,probe:()=>Promise<T|null>)=>{
      await legacyOnly();
      return p.permitted()&&enabled()?probe():null;
    };
    const others=Promise.all([
      safe(p.identity),safe(p.setup),safe(p.officeSource),safe(p.officePrepare),safe(p.officeGrant),safe(p.schedule),pay?safe(p.payroll):null,
      safe(()=>p.workerBinding(legacyOnly)),safe(()=>p.ordinaryRule(legacyOnly)),
      safe(()=>p.externalWork(legacyOnly)),safe(()=>p.calendar(legacyOnly)),safe(()=>p.ownCalendar(legacyOnly)),
      sourcePay?safe(()=>afterLegacy(p.payrollSourcePermitted,p.payrollSource)):null,
      itemPay?safe(()=>afterLegacy(p.payrollItemMasterPermitted,p.payrollItemMaster)):null,
      calculate?safe(()=>afterLegacy(p.calculationPermitted,p.calculation)):null,
      safe(()=>p.visitDuty(legacyOnly)),safe(()=>p.ordinaryRuleHistory(legacyOnly)),
      payrollCandidateOn?safe(()=>afterLegacy(p.payrollCandidatePermitted,p.payrollCandidate)):null,
      payrollValueEvidenceOn?safe(()=>p.payrollValueEvidence(legacyOnly)):null,
      allocationClaimsOn?safe(()=>p.allocationClaims(legacyOnly)):null,
      allocationValuePoliciesOn?safe(()=>p.allocationValuePolicies(legacyOnly)):null,
      safe(()=>p.assignedClose(legacyOnly)),
    ]);
    // Pending month performs its second native admission only after all
    // siblings settle (not a scope-only check). Start its first read in
    // parallel; avoid a third native probe and never wait on itself.
    const barrier=Promise.all([others,otherRootReads]).then(()=>undefined);
    const [[identity,setup,officeSource,officePrepare,officeGrant,schedule,payroll,workerBinding,ordinaryRule,external,calendar,ownCalendar,payrollSource,payrollItemMaster,calculation,visitDuty,ordinaryRuleHistory,payrollCandidate,payrollValueEvidence,allocationClaims,allocationValuePolicies,assignedClose],pending]=await Promise.all([
      others,safe(()=>p.pendingReview(barrier)),
    ]);
    await barrier;
    const final=workspaceSchema.safeParse(await p.workspace());
    if(!final.success||pinWorkspace(final.data)!==pin||!p.permitted())return empty();
    const same=(input:unknown)=>{const v=workspaceSchema.safeParse(input);return v.success&&pinWorkspace(v.data)===pin;};
    const now=Date.now();
    const phaseOrder:readonly RootTaskPhase[]=['prepare','start','sign','review','apply'];
    // A visible stage comes only from the first currently authorized native
    // task page. Absence is not proof of completion or incomplete setup.
    // Reduce to fixed phase bits; never forward task IDs, labels, kind counts
    // or dates. All task deadlines must still be current at final projection.
    function phases(result:Readonly<{workspace:string;tasks:readonly TaskWithStage[]}>|null,allowed:readonly CurrentTaskStage[]):RootTaskPhase[]{
      if(result?.workspace!==pin||!result.tasks.length||result.tasks.some(t=>!allowed.includes(t.stage)||
        !Number.isFinite(Date.parse(t.expiresAt))||Date.parse(t.expiresAt)<=now))return [];
      const received=new Set(result.tasks.map(t=>t.stage==='approve'?'review':t.stage));
      return phaseOrder.filter(x=>received.has(x));
    }
    const taskPhases={
      identity:phases(identity,['prepare','sign','review','apply']),
      setup:setup&&p.setupPayrollPermitted()===setupPay
        ?phases({workspace:setup.workspace,tasks:setup.tasks.filter(t=>setupPay||t.kind==='manual-issue'||t.kind==='manual-revoke')},['review','apply']):[],
      officeSource:phases(officeSource,['start','approve','apply']),
      officeGrant:phases(officeGrant,['review','apply']),
    };
    const actualDay=day.safeParse(schedule?.day), pendingMonth=month.safeParse(pending?.month), payrollMonth=month.safeParse(payroll?.month);
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
    const completedDay=(v:unknown)=>{
      const d=day.safeParse(v);
      return d.success&&d.data<today?d.data:null;
    };
    const admittedRange=calendarRange.safeParse(calendar&&{from:calendar.from,until:calendar.until});
    const ownMonth=month.safeParse(ownCalendar?.month);
    const liveDeadline=(deadline:number|null)=>typeof deadline==='number'&&Number.isFinite(deadline)&&deadline>now;
    const stage=(v:ScopedPayrollChoice|null,allowed:boolean):ChoicePhases=>{
      if(!allowed||!v||v.workspace!==pin||typeof v.selected!=='boolean')return noChoice();
      return {propose:liveDeadline(v.proposalUntil),confirm:liveDeadline(v.confirmationUntil),selected:v.selected};
    };
    const section11={
      assignedClose:assignedClose?.workspace===pin&&assignedClose.available===true&&liveDeadline(assignedClose.deadline),
      calculationCandidate:calculate&&p.calculationPermitted()&&calculation?.workspace===pin&&calculation.available===true&&liveDeadline(calculation.deadline),
      ordinaryRuleHistory:ordinaryRuleHistory?.workspace===pin&&liveDeadline(ordinaryRuleHistory.expiresAt),
      payrollCandidate:payrollCandidateOn&&p.payrollCandidatePermitted()&&payrollCandidate?.workspace===pin&&payrollCandidate.available===true&&liveDeadline(payrollCandidate.deadline),
      workerBinding:phases(workerBinding,['review','apply']),
      ordinaryRule:ordinaryRule?.workspace===pin?{propose:liveDeadline(ordinaryRule.proposalUntil),confirm:liveDeadline(ordinaryRule.confirmationUntil)}:{propose:false,confirm:false},
      externalOwnDay:external&&same(external.workspace)?completedDay(external.ownDate):null,
      externalAdminDay:external&&same(external.workspace)?completedDay(external.adminDate):null,
      visitDutyOwnDay:visitDuty&&same(visitDuty.workspace)?completedDay(visitDuty.ownDate):null,
      visitDutyAdminDay:visitDuty&&same(visitDuty.workspace)?completedDay(visitDuty.adminDate):null,
      calendarRange:calendar&&same(calendar.workspace)&&admittedRange.success?admittedRange.data:null,
      calendarOwnMonth:ownCalendar&&same(ownCalendar.workspace)&&ownMonth.success?ownMonth.data:null,
      payrollSource:stage(payrollSource,sourcePay&&p.payrollSourcePermitted()),
      payrollItemMaster:stage(payrollItemMaster,itemPay&&p.payrollItemMasterPermitted()),
      payrollValueEvidence:stage(payrollValueEvidence,payrollValueEvidenceOn&&p.payrollValueEvidencePermitted()),
      allocationClaims:allocationClaimsOn&&p.allocationClaimPermitted()&&allocationClaims?.workspace===pin&&allocationClaims.available===true&&liveDeadline(allocationClaims.deadline),
      allocationValuePolicies:allocationValuePoliciesOn&&p.allocationValuePolicyPermitted()&&allocationValuePolicies?.workspace===pin&&allocationValuePolicies.available===true&&liveDeadline(allocationValuePolicies.deadline),
    };
    return {
      section11,
      identity:taskPhases.identity.length>0,
      setup:taskPhases.setup.length>0,
      officeSource:taskPhases.officeSource.length>0,
      officePrepare:officePrepare?.workspace===pin&&officePrepare.page.status==='offices'&&officePrepare.page.offices.length>0,
      officeGrant:taskPhases.officeGrant.length>0,
      taskPhases,
      scheduleDay:schedule&&actualDay.success&&same(schedule.workspace)?actualDay.data:null,
      pendingMonth:pending&&pendingMonth.success&&same(pending.workspace)?pendingMonth.data:null,
      payrollMonth:pay&&p.payrollPermitted()&&payroll&&payrollMonth.success&&same(payroll.workspace)?payrollMonth.data:null,
    };
  }catch{return empty();}
}
