import { describe,expect,it,vi } from 'vitest';
import { payrollValueWeb,type PayrollValuePorts } from './payrollValueWeb';

const id=(n:number)=>'c0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const w={organizationId:id(1),actorId:id(2),sessionId:id(3)};
const caseId=id(4),actionId=id(5);
const card={caseId,workerLabel:'架空職員',stage:'propose',sourceKind:'internal',sourceFamily:'legacy-manual',from:'2026-07-01',until:'2026-08-01',replacesPrior:false,expiresAt:'2099-01-01T00:00:00Z'};
const base={label:'基本給',kind:'base-pay',method:'contract-hourly',amountYen:null,proposedBps:null,premiumCategory:null,creditCategory:null};
const premium={label:'設定時間外率',kind:'statutory-premium',method:'category-rate',amountYen:null,proposedBps:0,premiumCategory:'ordinary-overtime',creditCategory:null};
const statutoryRates=[
  {category:'ordinary-overtime',requiredBps:2500,proposedBps:0},
  {category:'over60',requiredBps:5000,proposedBps:null},
  {category:'holiday',requiredBps:3500,proposedBps:null},
  {category:'night',requiredBps:2500,proposedBps:null},
];
const ready={status:'ready',...card,actionId,canReauthenticateWithPassword:true,items:[base,premium],statutoryRates,roundingMode:'none',hourlyYen:1600};
const make=()=>{
  const p={
    permitted:vi.fn(()=>true),workspace:vi.fn<()=>Promise<unknown>>().mockResolvedValue(w),
    list:vi.fn<PayrollValuePorts['list']>().mockResolvedValue({status:'ready',tasks:[card]}),
    read:vi.fn<PayrollValuePorts['read']>().mockResolvedValue(ready),
    proof:vi.fn<PayrollValuePorts['proof']>().mockResolvedValue({token:'z'.repeat(43)}),
    submit:vi.fn<PayrollValuePorts['submit']>().mockResolvedValue({status:'proposed'}),
  } satisfies PayrollValuePorts;
  return {p,web:payrollValueWeb(p)};
};
const pw=()=>{const f=new FormData();f.append('password','synthetic only');return f;};
describe('payroll evidence protected native Web boundary',()=>{
  it('feature OFF touches none of the workspace or source ports',async()=>{
    const {p,web}=make();p.permitted.mockReturnValue(false);
    expect(await web.readInbox()).toBeNull();expect(await web.load(caseId)).toBeNull();
    expect(p.workspace).not.toHaveBeenCalled();expect(p.list).not.toHaveBeenCalled();expect(p.read).not.toHaveBeenCalled();
  });
  it('re-samples the live list after other reads and rejects monetary list fields',async()=>{
    const {p,web}=make();let registered=()=>{};
    const wait=new Promise<void>(r=>{registered=r;});
    const run=web.readInbox(()=>wait);
    await vi.waitFor(()=>expect(p.list).toHaveBeenCalledTimes(1));
    p.list.mockResolvedValue({status:'ready',tasks:[{...card,hourlyYen:1600}]});
    registered();
    expect(await run).toBeNull();expect(p.list).toHaveBeenCalledTimes(2);
  });
  it('only loads the exact authorized case and separates zero/null without exposing the action or dataset in its pin',async()=>{
    const {p,web}=make();
    expect(await web.load(id(99))).toBeNull();
    const v=await web.load(caseId);
    expect(p.read).toHaveBeenLastCalledWith({caseId,organizationId:w.organizationId});
    expect(v?.view).toMatchObject({canAct:true,hourlyYen:1600,statutoryRates});
    expect(JSON.stringify(v?.view)).not.toContain(actionId);
    expect(v?.pin).toMatchObject({actionId,snapshot:expect.stringMatching(/^[a-f0-9]{64}$/u)});
    expect(JSON.stringify(v?.pin)).not.toContain('1600');
  });
  it('holds mismatched statutory categories and unsupported metadata before suggesting confirmation',async()=>{
    const {p,web}=make();
    for(const next of [
      {...ready,items:[base,{...premium,premiumCategory:null}]},
      {...ready,items:[base,{...premium,proposedBps:1}]},
      {...ready,statutoryRates:statutoryRates.map(x=>x.category==='night'?{...x,requiredBps:3000}:x)},
      {...ready,statutoryRates:statutoryRates.map(x=>x.category==='night'?statutoryRates[0]:x)},
      {...ready,roundingMode:'unspecified'},
    ]){
      p.read.mockResolvedValue(next);
      expect(await web.load(caseId)).toBeNull();
    }
  });
  it('presents the selected terminal rule for either source but rejects policy drift and private details',async()=>{
    const {p,web}=make();
    const evidence={...ready,roundingMode:'confirmed-final-yen-ceiling'};
    for(const sourceKind of ['internal','external-confirmed']){
      p.read.mockResolvedValue({...evidence,sourceKind});
      expect((await web.load(caseId))?.view).toMatchObject({sourceKind,roundingMode:evidence.roundingMode});
    }
    p.read.mockResolvedValue({...evidence,roundingPin:'a'.repeat(64)});
    expect(await web.load(caseId)).toBeNull();
    p.read.mockResolvedValue(evidence);
    const result=await web.load(caseId);if(!result?.pin)throw Error('missing pin');
    p.proof.mockImplementationOnce(async()=>{
      p.read.mockResolvedValue({...evidence,roundingMode:'documented-final-held'});
      return {token:'z'.repeat(43)};
    });
    expect(await web.submit(result.pin,pw())).toEqual({status:'held'});
    expect(p.submit).not.toHaveBeenCalled();
  });
  it('only sends a pinned verified stage; another stage status from the transport is not reported as success',async()=>{
    const {p,web}=make();const v=await web.load(caseId);if(!v?.pin)throw Error('missing pin');
    const form=pw();form.append('caseId',id(8));form.append('stage','confirm');
    expect(await web.submit(v.pin,form)).toEqual({status:'proposed'});
    expect(p.proof).toHaveBeenCalledWith('synthetic only',{organizationId:w.organizationId,decisionId:caseId,reviewId:actionId});
    expect(p.submit).toHaveBeenCalledExactlyOnceWith({organizationId:w.organizationId,caseId,stage:'propose',actionId,token:'z'.repeat(43)});
    p.submit.mockResolvedValue({status:'selected'});
    expect(await web.submit(v.pin,form)).toEqual({status:'unknown'});
  });
  it('independent confirmation routes a distinct stage and supports selected read without any write pin',async()=>{
    const {p,web}=make();
    p.read.mockResolvedValue({...ready,stage:'confirm'});p.submit.mockResolvedValue({status:'selected'});
    const v=await web.load(caseId);if(!v?.pin)throw Error('missing pin');
    expect(await web.submit(v.pin,pw())).toEqual({status:'selected'});
    expect(p.submit).toHaveBeenCalledWith(expect.objectContaining({stage:'confirm'}));
    p.read.mockResolvedValue({...ready,stage:'selected',actionId:null,expiresAt:null,canReauthenticateWithPassword:false});
    expect(await web.load(caseId)).toMatchObject({view:{stage:'selected',canAct:false},pin:null});
  });
  it('does not dispatch if the authenticated workspace or the exact evidence changes after reauth',async()=>{
    const {p,web}=make();const v=await web.load(caseId);if(!v?.pin)throw Error('missing pin');
    p.proof.mockImplementationOnce(async()=>{p.read.mockResolvedValue({...ready,hourlyYen:1601});return {token:'z'.repeat(43)};});
    expect(await web.submit(v.pin,pw())).toEqual({status:'held'});
    expect(p.submit).not.toHaveBeenCalled();
    p.workspace.mockResolvedValue({...w,sessionId:id(7)});
    expect(await web.submit(v.pin,pw())).toEqual({status:'held'});
    expect(p.proof).toHaveBeenCalledTimes(1);
  });
  it('does not retry on uncertain submit transport',async()=>{
    const {p,web}=make();const v=await web.load(caseId);if(!v?.pin)throw Error('missing pin');
    p.submit.mockRejectedValueOnce(Error('uncertain synthetic transport'));
    expect(await web.submit(v.pin,pw())).toEqual({status:'unknown'});
    expect(p.submit).toHaveBeenCalledTimes(1);
  });
});
