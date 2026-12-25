import { describe, expect, it, vi } from 'vitest';
import { readHolidayCalendarEntry, readHolidayCalendarWorkbench, sendHolidayCalendarAction, type HolidayCalendarPorts } from './holidayCalendarWorkbench';
const org = '35000000-0000-4000-8000-000000000001', actor = '35000000-0000-4000-8000-000000000002',
  session = '35000000-0000-4000-8000-000000000003', proposalId = '35000000-0000-4000-8000-000000000004',
  reviewId = '35000000-0000-4000-8000-000000000005';
const scope = { organizationId:org, actorId:actor, sessionId:session };
const range = { from:'2027-01-31',until:'2027-02-02' };
const days = ['2027-01-31','2027-02-01'].map((day,i) => ({day,basis:'rule_designation',evidenceRef:'合成',
  statutoryHoliday:i===0,scheduledHoliday:false,publicHoliday:false,officeHoliday:false,specialPremiumDay:false}));
const current = days.map(d => ({day:d.day,version:null,row:null,recordedAt:null,confirmedAt:null,adjustment:null}));
const common = {grantVersion:4,workerLabel:'合成職員',officeLabel:'合成事業所',current,ruleStatus:'resolved',ruleVersion:2,calendarStatus:'held',scheduleStatus:'held',scheduleVersions:[]};
const propose = {...common,action:'propose',headPin:'a'.repeat(64),schedulePin:null};
const confirm = {...common,action:'confirm',proposalId,reviewId,proposedAt:'2099-01-01T00:00:00Z',expiresAt:'2099-01-01T00:30:00Z',
  reason:'合成確認',days,adjustments:[],approvedSchedulePins:[],canReauthenticateWithPassword:true};
const input={range,days,adjustments:[],reason:'合成確認'};
const ports=(card:unknown=propose) => ({
  permitted:vi.fn(()=>true),workspace:vi.fn(async():Promise<unknown>=>scope),admission:vi.fn(async():Promise<unknown>=>range),
  read:vi.fn(async():Promise<unknown>=>({...range,cards:[card]})),propose:vi.fn(async():Promise<unknown>=>'proposed'),
  proof:vi.fn(async():Promise<unknown>=>'a'.repeat(43)),confirm:vi.fn(async():Promise<unknown>=>'confirmed'),
}) satisfies HolidayCalendarPorts;
function form(intent:'propose'|'confirm', data:unknown=input) {
  const f=new FormData();f.set('intent',intent);
  if(intent==='propose')f.set('payload',JSON.stringify(data));else f.set('password','synthetic');
  return f;
}
describe('holiday authorized workbench',()=>{
  it('returns no root or workbench when feature OFF or workspace changed',async()=>{
    const p=ports();p.permitted.mockReturnValue(false);
    expect(await readHolidayCalendarEntry(p)).toBeNull();expect(p.workspace).not.toHaveBeenCalled();
    p.permitted.mockReturnValue(true);expect(await readHolidayCalendarEntry(p)).toEqual({...range,workspace:scope});
    p.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,sessionId:actor});
    expect(await readHolidayCalendarWorkbench(p,range)).toBeNull();
  });
  it('rejects malformed/changed range and response, omits grant and raw head pin',async()=>{
    const p=ports();
    expect(await readHolidayCalendarWorkbench(p,{...range,until:'2027-02-02\n'})).toBeNull();
    const r=await readHolidayCalendarWorkbench(p,range);
    expect(r?.entries[0].view).not.toHaveProperty('grantVersion');
    expect(r?.entries[0].view).not.toHaveProperty('headPin');
    p.read.mockResolvedValueOnce({...range,cards:[propose]}).mockResolvedValueOnce({...range,cards:[{...propose,headPin:'b'.repeat(64)}]});
    expect(await readHolidayCalendarWorkbench(p,range)).toBeNull();
  });
  it('only proposes a complete explicit human candidate; never confirms it',async()=>{
    const p=ports(); const pin=(await readHolidayCalendarWorkbench(p,range))!.entries[0].pin!;
    expect(await sendHolidayCalendarAction(p,pin,'idle',form('propose',{...input,days:days.slice(1)}))).toBe('invalid');
    expect(p.propose).not.toHaveBeenCalled();
    expect(await sendHolidayCalendarAction(p,pin,'idle',form('propose'))).toBe('proposed');
    expect(p.propose).toHaveBeenCalledWith({...range,organizationId:org,grantVersion:4,headPin:propose.headPin,input});
    expect(p.confirm).not.toHaveBeenCalled();
    expect(await sendHolidayCalendarAction(p,pin,'proposed',form('propose'))).toBe('proposed');
    expect(p.propose).toHaveBeenCalledTimes(1);
  });
  it('held rule displays no write path and unauthorized action never dispatches',async()=>{
    const p=ports({...common,ruleStatus:'held',ruleVersion:null,action:'none'});
    expect((await readHolidayCalendarWorkbench(p,range))?.entries[0].pin).toBeNull();
    const q=ports(); const pin=(await readHolidayCalendarWorkbench(q,range))!.entries[0].pin!;
    expect(await sendHolidayCalendarAction(q,pin,'idle',form('confirm'))).toBe('held');
    expect(q.confirm).not.toHaveBeenCalled();
  });
  it('reauthenticates the exact independent case then rechecks scope and head',async()=>{
    const p=ports(confirm);const pin=(await readHolidayCalendarWorkbench(p,range))!.entries[0].pin!;
    p.proof.mockImplementationOnce(async()=>{p.read.mockResolvedValue({...range,cards:[{...confirm,reviewId:actor}]});return 'a'.repeat(43);});
    expect(await sendHolidayCalendarAction(p,pin,'idle',form('confirm'))).toBe('held');
    expect(p.confirm).not.toHaveBeenCalled();
    p.read.mockResolvedValue({...range,cards:[confirm]});
    expect(await sendHolidayCalendarAction(p,pin,'idle',form('confirm'))).toBe('confirmed');
    expect(p.proof).toHaveBeenLastCalledWith('synthetic',{organizationId:org,decisionId:proposalId,reviewId});
    expect(p.confirm).toHaveBeenCalledTimes(1);
  });
  it('accepts masked pair in current history only and rejects contradictory current readiness',async()=>{
    const h={...current[0],version:7,recordedAt:'2027-01-01T00:00:00Z',confirmedAt:'2027-01-01T00:05:00Z',row:days[0],
      adjustment:{kind:'predesignated_substitute',role:'original',decidedAt:'2027-01-01T00:00:00Z'}};
    const p=ports({...common,action:'none',current:[h,current[1]]});
    expect((await readHolidayCalendarWorkbench(p,range))?.entries[0].view.current[0].adjustment).toEqual(h.adjustment);
    p.read.mockResolvedValue({...range,cards:[{...common,action:'none',calendarStatus:'current',current:[h,current[1]]}]});
    expect(await readHolidayCalendarWorkbench(p,range)).toBeNull();
  });
  it('shift-designation proposal requires exact displayed native roster pin; fixed designation remains independent',async()=>{
    const shifted={...input,days:[{...days[0],basis:'shift_designation'},days[1]]};
    const p=ports();const noPin=(await readHolidayCalendarWorkbench(p,range))!.entries[0].pin!;
    expect(await sendHolidayCalendarAction(p,noPin,'idle',form('propose',shifted))).toBe('held');
    expect(p.propose).not.toHaveBeenCalled();
    const roster={...propose,scheduleStatus:'current',schedulePin:'b'.repeat(64),scheduleVersions:days.map((d,i)=>({day:d.day,version:i+1}))};
    p.read.mockResolvedValue({...range,cards:[roster]});
    const exact=(await readHolidayCalendarWorkbench(p,range))!.entries[0].pin!;
    expect(await sendHolidayCalendarAction(p,exact,'idle',form('propose',shifted))).toBe('proposed');
    expect(p.propose).toHaveBeenLastCalledWith({...range,organizationId:org,grantVersion:4,headPin:propose.headPin,schedulePin:roster.schedulePin,input:shifted});
    p.read.mockResolvedValue({...range,cards:[{...roster,schedulePin:'c'.repeat(64),scheduleVersions:[{day:days[0].day,version:3},{day:days[1].day,version:2}]}]});
    expect(await sendHolidayCalendarAction(p,exact,'idle',form('propose',shifted))).toBe('held');
    expect(await sendHolidayCalendarAction(p,exact,'idle',form('propose',input))).toBe('proposed');
    expect(p.propose).toHaveBeenCalledTimes(2);
  });
  it('shift-designation confirmation rejected without matching sealed approval-day version',async()=>{
    const shifted=[{...days[0],basis:'shift_designation'},days[1]];
    const p=ports({...confirm,days:shifted});
    expect(await readHolidayCalendarWorkbench(p,range)).toBeNull();
    p.read.mockResolvedValue({...range,cards:[{...confirm,days:shifted,scheduleStatus:'current',
      scheduleVersions:days.map((d,i)=>({day:d.day,version:i+1})),approvedSchedulePins:[{day:days[0].day,version:1}]}]});
    expect((await readHolidayCalendarWorkbench(p,range))?.entries[0].view.approvedSchedulePins).toEqual([{day:days[0].day,version:1}]);
  });
  it('root final admission after sibling reads hides a late revocation',async()=>{
    const p=ports();
    expect(await readHolidayCalendarEntry(p,async()=>{p.admission.mockResolvedValue(null);})).toBeNull();
    expect(p.admission).toHaveBeenCalledTimes(2);
  });
  it('expired candidate never renders an independent confirm action',async()=>{
    const p=ports({...confirm,proposedAt:'2000-01-01T00:00:00Z',expiresAt:'2000-01-01T00:30:00Z'});
    const r=await readHolidayCalendarWorkbench(p,range);
    expect(r?.entries[0].view.action).toBe('none');
    expect(r?.entries[0].view).not.toHaveProperty('days');
    expect(r?.entries[0].pin).toBeNull();
  });
  it('ambiguous dispatch is unknown and never automatically retried',async()=>{
    const p=ports();const pin=(await readHolidayCalendarWorkbench(p,range))!.entries[0].pin!;
    p.propose.mockRejectedValue(new Error('synthetic unknown'));
    expect(await sendHolidayCalendarAction(p,pin,'idle',form('propose'))).toBe('unknown');
    expect(await sendHolidayCalendarAction(p,pin,'unknown',form('propose'))).toBe('unknown');
    expect(p.propose).toHaveBeenCalledTimes(1);
  });
});
