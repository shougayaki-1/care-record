import { describe, expect, it, vi } from 'vitest';
import { ordinaryPayrollWeb } from './ordinaryPayrollWeb';
import { computeOrdinaryHourlyLine, renderIssuedOrdinaryPayrollCsv } from './ordinaryPayroll';
vi.mock('server-only',()=>({}));
const id=(n:number)=>'bab00f00-0000-4000-8000-'+n.toString().padStart(12,'0');
const ids={org:id(1),actor:id(2),caseId:id(3),proof:id(4),review:id(5),issuance:id(6),request:id(7),result:id(8)};
const amount={ confirmedWorkedSeconds:550800,hourlyYen:1600,grossYen:244800 };
const profile={organizationId:ids.org,actorId:ids.actor,sessionId:'isolated-session'};
const data={
  status:'unfinalized',caseId:ids.caseId,periodStart:'2026-06-01',attendanceCloseVersion:21,rateRevision:22,
  amount,decision:{stage:'review',proofActionId:ids.proof,reviewId:ids.review,canReauthenticateWithPassword:true,
    expiresAt:'2099-06-01T03:00:00Z'},canIssue:false,downloadableIssuanceId:null,
};
function setup() {
  const ports={permitted:vi.fn(()=>true),workspace:vi.fn(async()=>profile),read:vi.fn<()=>Promise<unknown>>(async()=>data),
    proof:vi.fn(async()=>({token:'A'.repeat(43)})),confirm:vi.fn(async()=>({status:'reviewed'})),issue:vi.fn(),
    retrieve:vi.fn(async()=>({status:'retrieved',caseId:ids.caseId,issuanceId:ids.issuance,recordId:ids.result,confirmedWorkedSeconds:550800,grossYen:244800,
      templateRevision:'ordinary-payroll-seconds-v1'}))};
  return {web:ordinaryPayrollWeb(ports),ports};
}
describe('ordinary payroll verification',()=>{
  it('uses whole-yen exact arithmetic; never turns fractional or absent work into zero',()=>{
    expect(computeOrdinaryHourlyLine(550800,1600)).toEqual({state:'calculated',...amount});
    expect(computeOrdinaryHourlyLine(550801,1600)).toEqual({state:'held'});
    expect(computeOrdinaryHourlyLine(0,1600)).toEqual({state:'held'});
    expect(renderIssuedOrdinaryPayrollCsv({recordId:ids.result,confirmedWorkedSeconds:550800,grossYen:244800,
      templateRevision:'external-extension'})).toBeNull();
  });
  it('does not load a workspace when off or accept a mismatched numeric total',async()=>{
    const {web,ports}=setup();
    ports.permitted.mockReturnValueOnce(false);
    expect((await web.read(ids.caseId)).view.status).toBe('denied');
    expect(ports.workspace).not.toHaveBeenCalled();
    ports.read.mockResolvedValueOnce({...data,amount:{...amount,grossYen:244801}});
    expect((await web.read(ids.caseId)).view.status).toBe('denied');
  });
  it('excludes proof/session refs from browser view and checks the pin again after proof',async()=>{
    const {web,ports}=setup();
    const state=await web.read(ids.caseId);
    expect(state.view).not.toHaveProperty('decision');
    expect(state.view).not.toHaveProperty('proofActionId');
    expect(state.view).toMatchObject({stage:'review',canConfirm:true,canIssue:false});
    if (!('pin' in state) || !state.pin) throw Error('missing pin');
    const form=new FormData(); form.set('password','synthetic');
    ports.read.mockResolvedValueOnce(data).mockResolvedValueOnce(data).mockResolvedValueOnce({...data,rateRevision:23});
    expect(await web.dispatch(state.pin,'confirm',ids.request,form)).toEqual({status:'held'});
    expect(ports.proof).toHaveBeenCalledTimes(1);
    expect(ports.confirm).not.toHaveBeenCalled();
  });
  it('discards a formerly authorized amount when native read is denied after the workspace await',async()=>{
    const {web,ports}=setup();
    ports.read.mockResolvedValueOnce(data).mockResolvedValueOnce({status:'denied'});
    expect((await web.read(ids.caseId)).view).toEqual({status:'denied'});
  });
  it('discards native bytes after a retrieval when one last read no longer allows that issuance',async()=>{
    const {web,ports}=setup();
    const finalized={...data,status:'finalized',amount:null,decision:null,downloadableIssuanceId:ids.issuance};
    ports.read.mockResolvedValue(finalized);
    const state=await web.read(ids.caseId);
    if (!('pin' in state) || !state.pin) throw Error('missing pin');
    ports.read.mockResolvedValueOnce(finalized).mockResolvedValueOnce(finalized).mockResolvedValue({status:'held'});
    expect(await web.dispatch(state.pin,'retrieve',ids.request,new FormData())).toEqual({status:'unknown'});
    expect(ports.retrieve).toHaveBeenCalledTimes(1);
  });
  it('does not return CSV from a neighboring issuance even without view permission',async()=>{
    const {web,ports}=setup();
    ports.read.mockResolvedValue({...data,status:'finalized',amount:null,decision:null,downloadableIssuanceId:ids.issuance});
    ports.retrieve.mockResolvedValueOnce({status:'retrieved',caseId:ids.caseId,issuanceId:id(99),recordId:ids.result,
      confirmedWorkedSeconds:550800,grossYen:244800,templateRevision:'ordinary-payroll-seconds-v1'});
    const state=await web.read(ids.caseId);
    if (!('pin' in state) || !state.pin) throw Error('missing pin');
    expect(await web.dispatch(state.pin,'retrieve',ids.request,new FormData())).toEqual({status:'unknown'});
  });
  it('keeps the one attempt uncertain on a dispatched failure; never retries',async()=>{
    const {web,ports}=setup();
    const state=await web.read(ids.caseId);
    if (!('pin' in state) || !state.pin) throw Error('missing pin');
    const form=new FormData(); form.set('password','synthetic');
    ports.confirm.mockRejectedValueOnce(new Error('synthetic transport unavailable'));
    expect(await web.dispatch(state.pin,'confirm',ids.request,form)).toEqual({status:'unknown'});
    expect(ports.confirm).toHaveBeenCalledTimes(1);
  });
  it('requires retrieval permission independently of issue, and emits only the fixed CSV',async()=>{
    const {web,ports}=setup();
    ports.read.mockResolvedValue({...data,status:'finalized',amount:null,decision:null,downloadableIssuanceId:ids.issuance});
    const state=await web.read(ids.caseId);
    if (!('pin' in state) || !state.pin) throw Error('missing pin');
    expect(await web.dispatch(state.pin,'issue',ids.request,new FormData())).toEqual({status:'denied'});
    expect(ports.issue).not.toHaveBeenCalled();
    expect(await web.dispatch(state.pin,'retrieve',ids.request,new FormData())).toEqual({
      status:'download',csv:'record_id,worked_seconds,gross_yen\r\n'+ids.result+',550800,244800\r\n',
    });
    expect(ports.retrieve).toHaveBeenCalledTimes(1);
  });

  it('shows the revised comparison after the native guard without enabling full-gross issuance',async()=>{
    const {web,ports}=setup();
    const revised={...data,status:'finalized',attendanceCloseVersion:23,decision:null,
      amount:{confirmedWorkedSeconds:554400,hourlyYen:1600,grossYen:246400},
      revisionAvailable:true,adjustmentAvailable:true};
    ports.read.mockResolvedValue(revised);
    const state=await web.read(ids.caseId);
    expect(state.view).toMatchObject({status:'finalized',revisionAvailable:true,adjustmentAvailable:true,canIssue:false,canRetrieve:false});
    if (!('pin' in state) || !state.pin) throw Error('missing pin');
    expect(await web.dispatch(state.pin,'issue',ids.request,new FormData())).toEqual({status:'denied'});
    expect(ports.issue).not.toHaveBeenCalled();
    ports.read.mockResolvedValue({...revised,canIssue:true});
    expect((await web.read(ids.caseId)).view).toEqual({status:'denied'});
  });
  it('keeps comparison figures hidden from adjustment-only authorities',async()=>{
    const {web,ports}=setup();
    const revised={...data,status:'finalized',decision:null,amount:null,adjustmentAvailable:true};
    ports.read.mockResolvedValue(revised);
    expect((await web.read(ids.caseId)).view).toMatchObject({status:'finalized',amount:null,adjustmentAvailable:true});
    ports.read.mockResolvedValue({...revised,revisionAvailable:true});
    expect((await web.read(ids.caseId)).view).toEqual({status:'denied'});
  });
});
