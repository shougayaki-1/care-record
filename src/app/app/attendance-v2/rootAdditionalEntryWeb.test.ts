import { describe,expect,it,vi } from 'vitest';
import { pinWorkspace } from './admin/identity/additional/additionalIdentityWeb';
import { readAdditionalRootEntries,type AdditionalEntryPorts } from './rootAdditionalEntryWeb';

const uuid=(n:number)=>'21400000-5000-4000-8000-'+String(n).padStart(12,'0');
const w={organizationId:uuid(1),actorId:uuid(2),sessionId:uuid(3)}, secret=uuid(99);
const taskPhases={identity:[],setup:[],officeSource:[],officeGrant:[]};
const expiry=()=>new Date(Date.now()+60000).toISOString();
const noChoice={propose:false,confirm:false,selected:false};
const section11={calculationCandidate:false,ordinaryRuleHistory:false,payrollCandidate:false,allocationClaims:false,allocationValuePolicies:false,assignedClose:false,externalOwnDay:null,externalAdminDay:null,visitDutyOwnDay:null,visitDutyAdminDay:null,calendarRange:null,calendarOwnMonth:null,payrollSource:noChoice,payrollItemMaster:noChoice,payrollValueEvidence:noChoice,workerBinding:[],ordinaryRule:{propose:false,confirm:false}};
const empty={section11,identity:false,setup:false,officeSource:false,officePrepare:false,officeGrant:false,taskPhases,scheduleDay:null,pendingMonth:null,payrollMonth:null};
function make(){
  return {
    permitted:vi.fn(()=>true),setupPayrollPermitted:vi.fn(()=>true),payrollPermitted:vi.fn(()=>true),workspace:vi.fn<()=>Promise<unknown>>().mockResolvedValue(w),
    identity:vi.fn<AdditionalEntryPorts['identity']>().mockResolvedValue({workspace:pinWorkspace(w),tasks:[{...{caseId:secret,label:'private'},stage:'review',expiresAt:expiry()}]}),
    setup:vi.fn<AdditionalEntryPorts['setup']>().mockResolvedValue({workspace:pinWorkspace(w),tasks:[{kind:'manual-issue',stage:'apply',expiresAt:expiry()}]}),
    officeSource:vi.fn<AdditionalEntryPorts['officeSource']>().mockResolvedValue(null),
    officePrepare:vi.fn<AdditionalEntryPorts['officePrepare']>().mockResolvedValue(null),
    officeGrant:vi.fn<AdditionalEntryPorts['officeGrant']>().mockResolvedValue(null),
    schedule:vi.fn<AdditionalEntryPorts['schedule']>().mockResolvedValue({workspace:w,day:'2026-07-01'}),
    pendingReview:vi.fn<AdditionalEntryPorts['pendingReview']>().mockResolvedValue({workspace:w,month:'2026-06'}),
    assignedClose:vi.fn<AdditionalEntryPorts['assignedClose']>().mockResolvedValue(null),
    payroll:vi.fn<AdditionalEntryPorts['payroll']>().mockResolvedValue({workspace:w,month:'2026-05'}),
    workerBinding:vi.fn<AdditionalEntryPorts['workerBinding']>().mockResolvedValue(null),
    ordinaryRule:vi.fn<AdditionalEntryPorts['ordinaryRule']>().mockResolvedValue(null),
    externalWork:vi.fn<AdditionalEntryPorts['externalWork']>().mockResolvedValue(null),
    visitDuty:vi.fn<AdditionalEntryPorts['visitDuty']>().mockResolvedValue(null),
    ordinaryRuleHistory:vi.fn<AdditionalEntryPorts['ordinaryRuleHistory']>().mockResolvedValue(null),
    calendar:vi.fn<AdditionalEntryPorts['calendar']>().mockResolvedValue(null),
    ownCalendar:vi.fn<AdditionalEntryPorts['ownCalendar']>().mockResolvedValue(null),
    payrollSourcePermitted:vi.fn(()=>true),payrollItemMasterPermitted:vi.fn(()=>true),
    payrollSource:vi.fn<AdditionalEntryPorts['payrollSource']>().mockResolvedValue(null),
    payrollItemMaster:vi.fn<AdditionalEntryPorts['payrollItemMaster']>().mockResolvedValue(null),
    calculationPermitted:vi.fn(()=>true),calculation:vi.fn<AdditionalEntryPorts['calculation']>().mockResolvedValue(null),
    payrollCandidatePermitted:vi.fn(()=>true),payrollCandidate:vi.fn<AdditionalEntryPorts['payrollCandidate']>().mockResolvedValue(null),
    payrollValueEvidencePermitted:vi.fn(()=>true),payrollValueEvidence:vi.fn<AdditionalEntryPorts['payrollValueEvidence']>().mockResolvedValue(null),
    allocationClaimPermitted:vi.fn(()=>true),allocationClaims:vi.fn<AdditionalEntryPorts['allocationClaims']>().mockResolvedValue(null),
    allocationValuePolicyPermitted:vi.fn(()=>true),
    allocationValuePolicies:vi.fn<AdditionalEntryPorts['allocationValuePolicies']>().mockResolvedValue(null),
  } satisfies AdditionalEntryPorts;
}
describe('shared root additional scoped projection',()=>{
  it('projects the active closing ticket admission only in the original session before its deadline', async () => {
    const p=make();
    const receipt={workspace:pinWorkspace(w),available:true as const,deadline:Date.now()+60_000};
    p.assignedClose.mockResolvedValue(receipt);
    expect((await readAdditionalRootEntries(p)).section11.assignedClose).toBe(true);
    p.assignedClose.mockResolvedValue({...receipt,workspace:pinWorkspace({...w,sessionId:uuid(10)})});
    expect((await readAdditionalRootEntries(p)).section11.assignedClose).toBe(false);
    p.assignedClose.mockResolvedValue({...receipt,deadline:Date.now()});
    expect((await readAdditionalRootEntries(p)).section11.assignedClose).toBe(false);
    p.assignedClose.mockClear();
    p.permitted.mockReturnValue(false);
    await readAdditionalRootEntries(p);
    expect(p.assignedClose).not.toHaveBeenCalled();
  });
  it('admits an allocation inbox only from its current dedicated workspace/expiry receipt',async()=>{
    const p=make();
    p.allocationClaims.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:Date.now()+60000});
    expect((await readAdditionalRootEntries(p)).section11).toMatchObject({allocationClaims:true,payrollCandidate:false});
    p.allocationClaims.mockResolvedValue({workspace:pinWorkspace({...w,sessionId:uuid(8)}),available:true,deadline:Date.now()+60000});
    expect((await readAdditionalRootEntries(p)).section11.allocationClaims).toBe(false);
    p.allocationClaims.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:Date.now()-1});
    expect((await readAdditionalRootEntries(p)).section11.allocationClaims).toBe(false);
    p.allocationClaimPermitted.mockReturnValue(false);p.allocationClaims.mockClear();
    expect((await readAdditionalRootEntries(p)).section11.allocationClaims).toBe(false);
    expect(p.allocationClaims).not.toHaveBeenCalled();
  });
  it('admits variable policy root only for its independent scope, current workspace and deadline',async()=>{
    const p=make();p.allocationValuePolicies.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:Date.now()+60000});
    expect((await readAdditionalRootEntries(p)).section11.allocationValuePolicies).toBe(true);
    p.allocationValuePolicies.mockResolvedValue({workspace:'another',available:true,deadline:Date.now()+60000});
    expect((await readAdditionalRootEntries(p)).section11.allocationValuePolicies).toBe(false);
    p.allocationValuePolicies.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:Date.now()-1});
    expect((await readAdditionalRootEntries(p)).section11.allocationValuePolicies).toBe(false);
    p.allocationValuePolicyPermitted.mockReturnValue(false);p.allocationValuePolicies.mockClear();
    expect((await readAdditionalRootEntries(p)).section11.allocationValuePolicies).toBe(false);expect(p.allocationValuePolicies).not.toHaveBeenCalled();
  });
  it('never reads when V2 OFF',async()=>{const p=make();p.permitted.mockReturnValue(false);expect(await readAdditionalRootEntries(p)).toEqual(empty);expect(p.workspace).not.toHaveBeenCalled();expect(p.identity).not.toHaveBeenCalled();expect(p.setup).not.toHaveBeenCalled();expect(p.officeSource).not.toHaveBeenCalled();expect(p.officePrepare).not.toHaveBeenCalled();expect(p.officeGrant).not.toHaveBeenCalled();expect(p.schedule).not.toHaveBeenCalled();expect(p.pendingReview).not.toHaveBeenCalled();expect(p.payroll).not.toHaveBeenCalled();expect(p.workerBinding).not.toHaveBeenCalled();expect(p.ordinaryRule).not.toHaveBeenCalled();expect(p.externalWork).not.toHaveBeenCalled();expect(p.visitDuty).not.toHaveBeenCalled();expect(p.ordinaryRuleHistory).not.toHaveBeenCalled();expect(p.payrollCandidate).not.toHaveBeenCalled();expect(p.payrollValueEvidence).not.toHaveBeenCalled();expect(p.allocationClaims).not.toHaveBeenCalled();expect(p.allocationValuePolicies).not.toHaveBeenCalled();expect(p.calendar).not.toHaveBeenCalled();expect(p.ownCalendar).not.toHaveBeenCalled();expect(p.payrollSource).not.toHaveBeenCalled();expect(p.payrollItemMaster).not.toHaveBeenCalled();});
  it('projects only the fixed navigation bits and dates from real adapter-shaped admissions',async()=>{const p=make();const r=await readAdditionalRootEntries(p);expect(r).toEqual({section11,identity:true,setup:true,officeSource:false,officePrepare:false,officeGrant:false,taskPhases:{...taskPhases,identity:['review'],setup:['apply']},scheduleDay:'2026-07-01',pendingMonth:'2026-06',payrollMonth:'2026-05'});expect(JSON.stringify(r)).not.toContain(secret);expect(JSON.stringify(r)).not.toContain('private');expect(JSON.stringify(r)).not.toContain(w.sessionId);});
  it('keeps other admitted links when one domain fails or has no tasks',async()=>{const p=make();p.identity.mockRejectedValue(Error('held'));p.setup.mockResolvedValue({workspace:pinWorkspace(w),tasks:[]});expect(await readAdditionalRootEntries(p)).toEqual({section11,identity:false,setup:false,officeSource:false,officePrepare:false,officeGrant:false,taskPhases,scheduleDay:'2026-07-01',pendingMonth:'2026-06',payrollMonth:'2026-05'});});
  it.each(['actorId','organizationId','sessionId'] as const)('never combines parallel admissions when final %s changes',async key=>{const p=make();p.workspace.mockResolvedValueOnce(w).mockResolvedValue({...w,[key]:uuid(4)});expect(await readAdditionalRootEntries(p)).toEqual(empty);});
  it('waits later legacy root reads before final current scope recheck',async()=>{
    const p=make();let finish:()=>void=()=>{};const legacy=new Promise<void>(resolve=>{finish=resolve;});
    const read=readAdditionalRootEntries(p,legacy);await vi.waitFor(()=>expect(p.pendingReview).toHaveBeenCalled());
    expect(p.workspace).toHaveBeenCalledTimes(1);p.workspace.mockResolvedValue({...w,sessionId:uuid(7)});finish();
    expect(await read).toEqual(empty);
  });
  it('rejects independent adapter results bound to a different actor, workspace or session even if outer scope remains stable',async()=>{const p=make();p.identity.mockResolvedValue({workspace:pinWorkspace({...w,actorId:uuid(4)}),tasks:[{stage:'review',expiresAt:expiry()}]});p.setup.mockResolvedValue({workspace:pinWorkspace({...w,sessionId:uuid(4)}),tasks:[{kind:'manual-issue',stage:'apply',expiresAt:expiry()}]});p.schedule.mockResolvedValue({workspace:{...w,organizationId:uuid(4)},day:'2026-07-01'});p.pendingReview.mockResolvedValue({workspace:{...w,actorId:uuid(4)},month:'2026-06'});p.payroll.mockResolvedValue({workspace:{...w,sessionId:uuid(4)},month:'2026-05'});expect(await readAdditionalRootEntries(p)).toEqual(empty);});
  it('does not query payroll verification if its switch is OFF; separate setup switch remains independent',async()=>{const p=make();p.payrollPermitted.mockReturnValue(false);p.setupPayrollPermitted.mockReturnValue(false);const r=await readAdditionalRootEntries(p);expect(r.payrollMonth).toBeNull();expect(r.setup).toBe(true);expect(p.payroll).not.toHaveBeenCalled();});
  it('does not admit a payroll-only setup receipt when its outer switch is OFF despite a transient inner ON',async()=>{
    const p=make();p.setupPayrollPermitted.mockReturnValue(false);
    p.setup.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{kind:'payroll-setup',stage:'review',expiresAt:expiry()}]});
    expect((await readAdditionalRootEntries(p)).setup).toBe(false);
  });
  it('suppresses payroll and setup if either feature switch changes during parallel reads',async()=>{const p=make();p.payrollPermitted.mockReturnValueOnce(true).mockReturnValue(false);p.setupPayrollPermitted.mockReturnValueOnce(true).mockReturnValue(false);const r=await readAdditionalRootEntries(p);expect(r.payrollMonth).toBeNull();expect(r.setup).toBe(false);expect(r.identity).toBe(true);});
  it('drops every additional receipt if V2 becomes OFF while awaiting reads',async()=>{const p=make();p.identity.mockImplementation(async()=>{p.permitted.mockReturnValue(false);return null;});expect(await readAdditionalRootEntries(p)).toEqual(empty);});
  it('rejects malformed date/month values instead of constructing an uncontrolled internal URL',async()=>{const p=make();p.schedule.mockResolvedValue({workspace:w,day:'2026-02-31'});p.pendingReview.mockResolvedValue({workspace:w,month:'2026-06?next=/'});p.payroll.mockResolvedValue({workspace:w,month:'2026-06\n'});const r=await readAdditionalRootEntries(p);expect(r.scheduleDay).toBeNull();expect(r.pendingMonth).toBeNull();expect(r.payrollMonth).toBeNull();});
  it('projects each dedicated office admission independently on the same scope, never its labels or target IDs',async()=>{
    const p=make();const expiry=new Date(Date.now()+60000).toISOString();
    const card={expiresAt:expiry,caseId:secret,label:'private'};
    p.officeSource.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{...card,stage:'approve'}]});
    p.officePrepare.mockResolvedValue({workspace:pinWorkspace(w),page:{status:'offices',offices:[card]}});
    p.officeGrant.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{...card,stage:'review'}]});
    const result=await readAdditionalRootEntries(p);
    expect(result).toMatchObject({officeSource:true,officePrepare:true,officeGrant:true});
    expect(JSON.stringify(result)).not.toContain(secret);expect(JSON.stringify(result)).not.toContain('private');
    p.officeGrant.mockRejectedValue(Error('held'));
    expect(await readAdditionalRootEntries(p)).toMatchObject({officeSource:true,officePrepare:true,officeGrant:false});
  });
  it('rejects cross-scope, empty, and non-directory office receipts independently',async()=>{
    const p=make(); const expiry=new Date(Date.now()+60000).toISOString();
    p.officeSource.mockResolvedValue({workspace:pinWorkspace({...w,sessionId:uuid(9)}),tasks:[{expiresAt:expiry,stage:'start'}]});
    p.officePrepare.mockResolvedValue({workspace:pinWorkspace(w),page:{status:'ready'}});
    p.officeGrant.mockResolvedValue({workspace:pinWorkspace(w),tasks:[]});
    expect(await readAdditionalRootEntries(p)).toMatchObject({officeSource:false,officePrepare:false,officeGrant:false});
  });
  it('drops office actions that expire while other root reads are still settling',async()=>{
    const p=make();const now=Date.now(), expiry=new Date(now+1000).toISOString();
    vi.spyOn(Date,'now').mockReturnValue(now);
    try{
      p.officeSource.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{expiresAt:expiry,stage:'start'}]});
      p.officeGrant.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{expiresAt:expiry,stage:'review'}]});
      let finish:()=>void=()=>{};const legacy=new Promise<void>(resolve=>{finish=resolve;});
      const read=readAdditionalRootEntries(p,legacy);
      await vi.waitFor(()=>expect(p.officeSource).toHaveBeenCalled());
      vi.mocked(Date.now).mockReturnValue(now+1001);finish();
      expect(await read).toMatchObject({officeSource:false,officeGrant:false});
    }finally{vi.restoreAllMocks();}
  });
  it('waits all other domain and legacy reads before the pending admission second live probe',async()=>{
    const p=make();let finishDomain:()=>void=()=>{},finishLegacy:()=>void=()=>{};
    const domain=new Promise<void>(resolve=>{finishDomain=resolve;});
    const legacy=new Promise<void>(resolve=>{finishLegacy=resolve;});
    p.officeSource.mockImplementation(async()=>{await domain;return null;});
    let second=false;
    p.pendingReview.mockImplementation(async barrier=>{await barrier;second=true;return null;});
    const result=readAdditionalRootEntries(p,legacy);
    await vi.waitFor(()=>expect(p.pendingReview).toHaveBeenCalledTimes(1));
    finishLegacy();await Promise.resolve();expect(second).toBe(false);
    finishDomain();expect(await result).toMatchObject({pendingMonth:null,identity:true});
    expect(second).toBe(true);
  });
  it('reduces only the current domain stages to fixed phase labels, no duplicate or unauthorized payroll phase',async()=>{
    const p=make(),at=expiry();
    p.setupPayrollPermitted.mockReturnValue(false);
    p.identity.mockResolvedValue({workspace:pinWorkspace(w),tasks:['apply','prepare','sign','review','review'].map(stage=>({stage:stage as 'apply'|'prepare'|'sign'|'review',expiresAt:at}))});
    p.setup.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{kind:'manual-issue',stage:'apply',expiresAt:at},{kind:'payroll-setup',stage:'review',expiresAt:at}]});
    p.officeSource.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{stage:'approve',expiresAt:at},{stage:'start',expiresAt:at}]});
    p.officeGrant.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{stage:'apply',expiresAt:at}]});
    const r=await readAdditionalRootEntries(p);
    expect(r.taskPhases).toEqual({identity:['prepare','sign','review','apply'],setup:['apply'],officeSource:['start','review'],officeGrant:['apply']});
    expect(JSON.stringify(r)).not.toContain(at);expect(JSON.stringify(r)).not.toContain('payroll-setup');
  });
  it('never exposes stale or malformed task phases and does not invent applied/missing states from empty results',async()=>{
    const p=make();
    p.identity.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{stage:'prepare',expiresAt:new Date(Date.now()-100).toISOString()}]});
    p.setup.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{kind:'manual-issue',stage:'apply',expiresAt:'invalid'}]});
    p.officeSource.mockResolvedValue({workspace:pinWorkspace(w),tasks:[]});
    p.officeGrant.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{stage:'apply',expiresAt:expiry()}]});
    const r=await readAdditionalRootEntries(p);
    expect(r).toMatchObject({identity:false,setup:false,officeSource:false,officeGrant:true,taskPhases:{...taskPhases,officeGrant:['apply']}});
    expect(JSON.stringify(r)).not.toContain('applied');expect(JSON.stringify(r)).not.toContain('missing');
  });
});

describe('§11 actual adapter root projection',()=>{
  const until=()=>Date.now()+60000;
  it('only projects exact admitted scope and finite phase deadlines; no private data',async()=>{
    const p=make(),d=until();
    p.workerBinding.mockResolvedValue({workspace:pinWorkspace(w),tasks:[{stage:'review',expiresAt:expiry()}]});
    p.ordinaryRule.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:d,confirmationUntil:null});
    p.externalWork.mockResolvedValue({workspace:w,ownDate:'2026-06-01',adminDate:'2026-06-02'});
    p.calendar.mockResolvedValue({workspace:w,from:'2026-06-01',until:'2026-07-01'});
    p.ownCalendar.mockResolvedValue({workspace:w,month:'2026-06'});
    p.payrollSource.mockResolvedValue({...{caseId:secret},workspace:pinWorkspace(w),proposalUntil:d,confirmationUntil:null,selected:true});
    p.payrollItemMaster.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:null,confirmationUntil:d,selected:false});
    const r=await readAdditionalRootEntries(p);
    expect(r.section11).toEqual({calculationCandidate:false,ordinaryRuleHistory:false,payrollCandidate:false,allocationClaims:false,allocationValuePolicies:false,assignedClose:false,externalOwnDay:'2026-06-01',externalAdminDay:'2026-06-02',visitDutyOwnDay:null,visitDutyAdminDay:null,calendarRange:{from:'2026-06-01',until:'2026-07-01'},calendarOwnMonth:'2026-06',
      payrollSource:{propose:true,confirm:false,selected:true},payrollItemMaster:{propose:false,confirm:true,selected:false},payrollValueEvidence:noChoice,workerBinding:['review'],ordinaryRule:{propose:true,confirm:false}});
    expect(JSON.stringify(r)).not.toContain(secret);expect(JSON.stringify(r)).not.toContain(pinWorkspace(w));
  });
  it('rejects disjoint scopes, malformed or out-of-range date values and future external dates',async()=>{
    const p=make(),other={...w,sessionId:uuid(6)},d=until();
    p.workerBinding.mockResolvedValue({workspace:pinWorkspace(other),tasks:[{stage:'apply',expiresAt:expiry()}]});
    p.ordinaryRule.mockResolvedValue({workspace:pinWorkspace(other),proposalUntil:d,confirmationUntil:d});
    p.externalWork.mockResolvedValue({workspace:w,ownDate:'2099-01-01',adminDate:'2026-06-01?next=/'});
    p.calendar.mockResolvedValue({workspace:w,from:'2026-06-01',until:'2028-07-01'});
    p.ownCalendar.mockResolvedValue({workspace:other,month:'2026-06'});
    p.payrollSource.mockResolvedValue({workspace:pinWorkspace(other),proposalUntil:d,confirmationUntil:d,selected:true});
    p.payrollItemMaster.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:Number.NaN,confirmationUntil:Date.now()-10,selected:false});
    expect((await readAdditionalRootEntries(p)).section11).toEqual(section11);
  });
  it('separate payroll feature switches gate admissions; expired action does not fabricate confirmation',async()=>{
    const p=make();p.payrollSourcePermitted.mockReturnValue(false);p.payrollItemMasterPermitted.mockReturnValueOnce(true).mockReturnValue(false);
    p.payrollSource.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:until(),confirmationUntil:until(),selected:true});
    p.payrollItemMaster.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:until(),confirmationUntil:until(),selected:true});
    const r=await readAdditionalRootEntries(p);expect(r.section11.payrollSource).toEqual(noChoice);expect(r.section11.payrollItemMaster).toEqual(noChoice);
    expect(p.payrollSource).not.toHaveBeenCalled();expect(p.payrollItemMaster).not.toHaveBeenCalled();
    const q=make(),now=Date.now();q.ordinaryRule.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:now-10,confirmationUntil:now+60000});
    q.payrollSource.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:now-10,confirmationUntil:now+60000,selected:false});
    const active=(await readAdditionalRootEntries(q)).section11;
    expect(active.ordinaryRule).toEqual({propose:false,confirm:true});expect(active.payrollSource).toEqual({propose:false,confirm:true,selected:false});
  });
  it('dual-read callbacks wait legacy only, pending final waits every sibling, no circular barrier',async()=>{
    const p=make();let finishLegacy:()=>void=()=>{},finishCalendar:()=>void=()=>{},pendingFinal=false,externalFinal=false;
    const legacy=new Promise<void>(r=>{finishLegacy=r;}),calendarTail=new Promise<void>(r=>{finishCalendar=r;});
    p.externalWork.mockImplementation(async callback=>{await callback();externalFinal=true;return null;});
    p.calendar.mockImplementation(async callback=>{await callback();await calendarTail;return null;});
    p.pendingReview.mockImplementation(async barrier=>{await barrier;pendingFinal=true;return null;});
    const result=readAdditionalRootEntries(p,legacy);
    await vi.waitFor(()=>expect(p.pendingReview).toHaveBeenCalledTimes(1));
    expect(externalFinal).toBe(false);expect(p.payrollSource).not.toHaveBeenCalled();
    finishLegacy();await vi.waitFor(()=>expect(externalFinal).toBe(true));
    expect(pendingFinal).toBe(false);expect(p.payrollSource).toHaveBeenCalledTimes(1);
    finishCalendar();expect((await result).section11).toEqual(section11);expect(pendingFinal).toBe(true);
  });
});

describe('second-wave formal calculation navigation',()=>{
 it('only projects actual independent read permission, scope and live deadline',async()=>{
   const p=make();p.calculation.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:Date.now()+60000});
   expect((await readAdditionalRootEntries(p)).section11.calculationCandidate).toBe(true);
   p.calculation.mockResolvedValue({workspace:pinWorkspace({...w,sessionId:uuid(12)}),available:true,deadline:Date.now()+60000});
   expect((await readAdditionalRootEntries(p)).section11.calculationCandidate).toBe(false);
   p.calculation.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:Date.now()-1});
   expect((await readAdditionalRootEntries(p)).section11.calculationCandidate).toBe(false);
 });
 it('separate flag off does not invoke calculation admission',async()=>{
   const p=make();p.calculationPermitted.mockReturnValue(false);
   expect((await readAdditionalRootEntries(p)).section11.calculationCandidate).toBe(false);expect(p.calculation).not.toHaveBeenCalled();
 });
});


describe('independently admitted visit-duty entries',()=>{
  it('separates the own and reviewer routes and only projects valid completed days in the pinned scope',async()=>{
    const p=make();
    p.visitDuty.mockResolvedValue({workspace:w,ownDate:'2026-06-01',adminDate:null});
    expect((await readAdditionalRootEntries(p)).section11).toMatchObject({visitDutyOwnDay:'2026-06-01',visitDutyAdminDay:null});
    p.visitDuty.mockResolvedValue({workspace:w,ownDate:'2026-06-01?next=/',adminDate:'2026-06-02'});
    expect((await readAdditionalRootEntries(p)).section11).toMatchObject({visitDutyOwnDay:null,visitDutyAdminDay:'2026-06-02'});
    p.visitDuty.mockResolvedValue({workspace:w,ownDate:'2099-01-02',adminDate:'2026-02-31'});
    expect((await readAdditionalRootEntries(p)).section11).toMatchObject({visitDutyOwnDay:null,visitDutyAdminDay:null});
    p.visitDuty.mockResolvedValue({workspace:{...w,sessionId:uuid(6)},ownDate:'2026-06-01',adminDate:'2026-06-02'});
    expect((await readAdditionalRootEntries(p)).section11).toMatchObject({visitDutyOwnDay:null,visitDutyAdminDay:null});
  });
  it('waits for legacy reads before the fresh native admission, without making that admission wait on pending review',async()=>{
    const p=make();
    let settleLegacy:()=>void=()=>{},settleNative:()=>void=()=>{},nativeFinal=false,pendingFinal=false;
    const legacy=new Promise<void>(resolve=>{settleLegacy=resolve;});
    const native=new Promise<void>(resolve=>{settleNative=resolve;});
    p.visitDuty.mockImplementation(async beforeFinal=>{
      await beforeFinal();nativeFinal=true;await native;
      return {workspace:w,ownDate:null,adminDate:'2026-06-02'};
    });
    p.pendingReview.mockImplementation(async barrier=>{await barrier;pendingFinal=true;return null;});
    const result=readAdditionalRootEntries(p,legacy);
    await vi.waitFor(()=>expect(p.visitDuty).toHaveBeenCalledTimes(1));
    expect(nativeFinal).toBe(false);
    settleLegacy();
    await vi.waitFor(()=>expect(nativeFinal).toBe(true));
    expect(pendingFinal).toBe(false);
    settleNative();
    expect((await result).section11.visitDutyAdminDay).toBe('2026-06-02');
    expect(pendingFinal).toBe(true);
  });
});


it('offers only a scoped live rule-history read; proposal/confirmation or stale scope do not imply this grant',async()=>{
  const p=make();
  p.ordinaryRule.mockResolvedValue({workspace:pinWorkspace(w),proposalUntil:Date.now()+60000,confirmationUntil:null});
  expect((await readAdditionalRootEntries(p)).section11.ordinaryRuleHistory).toBe(false);
  p.ordinaryRuleHistory.mockResolvedValue({workspace:pinWorkspace(w),expiresAt:Date.now()-1});
  expect((await readAdditionalRootEntries(p)).section11.ordinaryRuleHistory).toBe(false);
  p.ordinaryRuleHistory.mockResolvedValue({workspace:pinWorkspace({...w,organizationId:uuid(6)}),expiresAt:Date.now()+60000});
  expect((await readAdditionalRootEntries(p)).section11.ordinaryRuleHistory).toBe(false);
  p.ordinaryRule.mockResolvedValue(null);
  p.ordinaryRuleHistory.mockResolvedValue({workspace:pinWorkspace(w),expiresAt:Date.now()+60000});
  expect((await readAdditionalRootEntries(p)).section11).toMatchObject({ordinaryRuleHistory:true,ordinaryRule:{propose:false,confirm:false}});
});


it('uses only a current scoped monetary-read receipt, not calculation, selection or export rights',async()=>{
  const p=make();
  const live=Date.now()+60000;
  const monetary={workspace:pinWorkspace(w),available:true as const,deadline:live};
  p.calculation.mockResolvedValue({workspace:pinWorkspace(w),available:true,deadline:live});
  expect((await readAdditionalRootEntries(p)).section11).toMatchObject({calculationCandidate:true,payrollCandidate:false});
  p.payrollCandidate.mockResolvedValue({...monetary,workspace:pinWorkspace({...w,actorId:uuid(6)})});
  expect((await readAdditionalRootEntries(p)).section11.payrollCandidate).toBe(false);
  p.payrollCandidate.mockResolvedValue({...monetary,deadline:Number.NaN});
  expect((await readAdditionalRootEntries(p)).section11.payrollCandidate).toBe(false);
  p.payrollCandidate.mockResolvedValue(monetary);
  expect((await readAdditionalRootEntries(p)).section11.payrollCandidate).toBe(true);
  p.payrollCandidate.mockClear();p.payrollCandidatePermitted.mockReturnValue(false);
  expect((await readAdditionalRootEntries(p)).section11.payrollCandidate).toBe(false);
  expect(p.payrollCandidate).not.toHaveBeenCalled();
});


it('distinguishes independent evidence stages from read-only monetary candidate and does not project raw authority or data',async()=>{
  const p=make();
  p.payrollCandidatePermitted.mockReturnValue(false);
  p.payrollValueEvidence.mockResolvedValue({...{secret},workspace:pinWorkspace(w),proposalUntil:null,confirmationUntil:Date.now()+60000,selected:false});
  const r=await readAdditionalRootEntries(p);
  expect(r.section11).toMatchObject({payrollValueEvidence:{propose:false,confirm:true,selected:false},payrollCandidate:false});
  expect(JSON.stringify(r)).not.toContain(secret);
  p.payrollValueEvidence.mockClear();p.payrollValueEvidencePermitted.mockReturnValue(false);
  expect((await readAdditionalRootEntries(p)).section11.payrollValueEvidence).toEqual(noChoice);
  expect(p.payrollValueEvidence).not.toHaveBeenCalled();
});

// Two real projection functions, mock-only domain ports. No external requests.
it.runIf(process.env.ENTRY_TIMING === '1')('measures role-specific entry projections and barrier waits (#770)', async () => {
  const { readMonthRevisionEntry } = await import('./admin/closing/monthRevisionEntryWeb');
  for (const role of ['off', 'own', 'review', 'setup']) {
    function fixture(serial: boolean) {
      const p = make();
      const enabled = role !== 'off';
      p.permitted.mockReturnValue(enabled);
      p.identity.mockResolvedValue(null);
      if (role !== 'setup') p.setup.mockResolvedValue(null);
      p.schedule.mockResolvedValue(null);
      p.payroll.mockResolvedValue(null);
      p.ownCalendar.mockResolvedValue(role === 'own' ? { workspace: w, month: '2026-06' } : null);
      const month = {
        permitted: () => enabled,
        readWorkspace: vi.fn(async () => w),
        readEntry: vi.fn(async () => role === 'review' ? { status: 'ready', month: '2026-05' } : null),
      };
      return async () => {
        vi.clearAllMocks();
        let wait = 0;
        let finalStart = 0;
        p.workspace.mockImplementation(async () => {
          if (p.workspace.mock.calls.length === 2) finalStart = performance.now();
          return w;
        });
        p.pendingReview.mockImplementation(async barrier => {
          const start = performance.now();
          await barrier;
          wait = performance.now() - start;
          return role === 'review' ? { workspace: w, month: '2026-06' } : null;
        });
        // Serialize just the two independent probe mocks for comparison.
        let prior: Promise<unknown> = Promise.resolve();
        const ports: AdditionalEntryPorts = {
          ...p,
          identity: () => {
            const identity = p.identity();
            if (serial) prior = identity;
            return identity;
          },
          setup: async () => {
            if (serial) await prior;
            return p.setup();
          },
        };
        const start = performance.now();
        const revision = readMonthRevisionEntry(month, new Date('2026-07-01T00:00:00Z'));
        const additional = readAdditionalRootEntries(ports, revision);
        const current = await revision;
        const monthElapsed = performance.now() - start;
        const result = await additional;
        const end = performance.now();
        const calls = Object.fromEntries(Object.entries(p)
          .filter(([name]) => !name.toLowerCase().endsWith('permitted'))
          .map(([name, mock]) => [name, mock.mock.calls.length]));
        calls.monthWorkspace = month.readWorkspace.mock.calls.length;
        calls.monthEntry = month.readEntry.mock.calls.length;
        expect(current).toBe(role === 'review' ? '2026-05' : null);
        expect(result.pendingMonth).toBe(role === 'review' ? '2026-06' : null);
        expect(result.setup).toBe(role === 'setup');
        expect(result.section11.calendarOwnMonth).toBe(role === 'own' ? '2026-06' : null);
        if (!enabled) expect(Object.values(calls).some(Boolean)).toBe(false);
        expect(calls.workspace).toBe(enabled ? 2 : 0);
        expect(calls.monthEntry).toBe(role === 'review' ? 2 : Number(enabled));
        expect(calls.monthWorkspace).toBe(role === 'review' ? 3 : Number(enabled));
        return { result, calls, times: [monthElapsed, wait, finalStart ? end - finalStart : 0, end - start] };
      };
    }
    const control = await fixture(false)();
    expect((await fixture(true)()).result).toEqual(control.result);
    const samples: number[][][] = [[], [], [], []];
    for (let i = 0; i < 30; i++) {
      for (const serial of i % 2 ? [true, false] : [false, true]) {
        const visit = fixture(serial);
        for (const pass of [0, 1]) {
          const sample = await visit();
          expect(sample.result).toEqual(control.result);
          expect(sample.calls).toEqual(control.calls);
          samples[2 * Number(serial) + pass].push(sample.times);
        }
      }
    }
    const timings = samples.map(group => group[0].map((_, index) => {
      const sorted = group.map(row => row[index]).sort((a, b) => a - b);
      return [sorted[14], sorted[28]].map(value => Number(value.toFixed(5)));
    }));
    console.info('entryTiming', JSON.stringify({ role, calls: control.calls, timings }));
  }
}, 30_000);
