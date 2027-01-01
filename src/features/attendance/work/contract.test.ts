import { describe,expect,it } from 'vitest';
import { workMutation,workQuery } from './contract';
import { clock,clockSeconds,dateShift,duration,jstInput,monthRange } from './format';

const staff='28800000-0000-4000-8000-000000000021';
const request='28800000-0000-4000-8000-000000000071';
const event={operation:'event',pin:'a'.repeat(64),request,staff,date:'2026-12-31',employee:true};
const accepts = (command:unknown)=>workMutation.safeParse({...event,command}).success;

describe('JST dates, partial work and original precision',()=>{
  it('keeps midnight, 24:00 and second precision independent of local browser time',()=>{
    expect(jstInput('2026-12-31T14:59:59Z')).toBe('2026-12-31T23:59:59');
    expect(jstInput('2026-12-31T15:00:00Z')).toBe('2027-01-01T00:00:00');
    for (const second of [0,1,60,3599,3601,86399,86400]) expect(clockSeconds(clock(second))).toBe(second);
    expect(clockSeconds('24:00:01')).toBeNaN();
    expect(duration(3601)).toBe('1時間1秒');
    expect(duration(-91)).toBe('−1分31秒');
    expect(duration(0)).toBe('0分');
    expect(duration(null)).toBe('未確認');
  });
  it('produces a half-open period even in leap months and across a year',()=>{
    expect(monthRange('2026-12',1)).toEqual({start:'2027-01-01',end:'2027-02-01'});
    expect(dateShift('2028-03-01',-1)).toBe('2028-02-29');
    const q={start:'2026-12-01',end:'2027-02-01',employee:false,selected:staff,group:'',page:0,filter:''};
    expect(workQuery.safeParse(q).success).toBe(true);
    expect(workQuery.safeParse({...q,end:'2027-02-02'}).success).toBe(false);
    expect(workQuery.safeParse({...q,start:q.end}).success).toBe(false);
  });
  it('accepts true corrections and rejects implicit changes to the source or the amount of time',()=>{
    const cmd={kind:'work',verb:'submit',start:82800,end:86400,reason:'勤務終了後に申し送り'};
    expect(accepts(cmd)).toBe(true);
    expect(accepts({...cmd,end:0})).toBe(false);
    expect(accepts({...cmd,reason:'  '})).toBe(false);
    expect(accepts({...cmd,eventId:staff})).toBe(false);
    expect(accepts({...cmd,approved:true})).toBe(false);
    expect(accepts({...cmd,start:0,end:1,continuityId:staff})).toBe(true);
    expect(accepts({...cmd,start:3600,end:21600,continuityPin:event.pin})).toBe(true);
    expect(accepts({...cmd,start:3600,end:21600,separateDuty:true})).toBe(true);
    expect(accepts({...cmd,kind:'break',continuityPin:event.pin})).toBe(false);
    expect(accepts({...cmd,continuityPin:event.pin,separateDuty:true})).toBe(false);
    expect(accepts({...cmd,continuityPin:staff})).toBe(false);
    const continued={...cmd,start:0,end:21600,continueAtMidnight:true};
    expect(accepts(continued)).toBe(true);
    expect(accepts({...continued,start:1})).toBe(false);
    expect(accepts({...continued,separateDuty:true})).toBe(false);
    expect(accepts({...continued,continuityId:staff})).toBe(false);
    expect(accepts({...continued,continuityPin:event.pin})).toBe(false);
    expect(accepts({...continued,previousStaff:staff})).toBe(false);
    expect(accepts({verb:'remand',eventId:staff,reason:''})).toBe(false);
  });
  it('keeps an explicit none declaration distinct from missing external information',()=>{
    const cmd={kind:'external',verb:'submit'};
    expect(accepts({...cmd,intervals:[]})).toBe(true);
    expect(accepts(cmd)).toBe(false);
    const line={startSecond:8,endSecond:86400,scheduledStatus:'scheduled',contractOrder:'unknown'};
    expect(accepts({...cmd,intervals:[line]})).toBe(true);
    expect(accepts({...cmd,intervals:[{...line,endSecond:8}]})).toBe(false);
    expect(accepts({...cmd,intervals:[{...line,staffName:'private'}]})).toBe(false);
    expect(accepts({...cmd,intervals:[],verb:'resubmit',eventId:staff})).toBe(false);
  });
  it('requires a specific employee and two distinct days for any paired holiday change',()=>{
    const valid=(command:unknown)=>workMutation.safeParse({operation:'settings',request,pin:event.pin,command}).success;
    const pair={kind:'holiday_pair',effectiveFrom:'2027-01-03',replacement:'2027-01-04',staffId:staff,reason:'振替'};
    expect(valid({...pair,action:'predesignated_substitute'})).toBe(true);
    expect(valid({...pair,action:'restore',replacement:pair.effectiveFrom})).toBe(false);
    expect(valid({...pair,action:'retroactive_rest',staffId:undefined})).toBe(false);
    expect(valid({...pair,action:'restore',reason:' '})).toBe(false);
    expect(valid({...pair,action:'predesignated_substitute',decidedAt:'2026-12-01'})).toBe(false);
  });
  it('requires a confirmed target or check and rejects mismatched leave limits',()=>{
    const valid=(command:unknown)=>workMutation.safeParse({operation:'settings',request,pin:event.pin,command}).success;
    const term={staffId:staff,effectiveFrom:'2026-12-01',until:'2027-01-01'};
    const limit={...term,kind:'limit',general:false};
    expect(valid(limit)).toBe(false);
    expect(valid({...limit,cap:0})).toBe(true);
    expect(valid({...limit,target:36000,holdExcess:true})).toBe(false);
    expect(valid({...limit,cap:0,holdExcess:true})).toBe(true);
    expect(valid({...limit,general:true,holdExcess:true})).toBe(true);
    expect(valid({...limit,cap:1800,holdExcess:'true'})).toBe(false);
    expect(valid({...limit,run:4,until:'2027-01-02'})).toBe(false);
    const leave={...term,kind:'grant',type:'statutory',label:'年次有給休暇',paid:true,dayMinutes:480,minutes:960,hourly:480};
    expect(valid(leave)).toBe(true);
    expect(valid({...leave,paid:false})).toBe(false);
    expect(valid({...leave,hourly:966})).toBe(false);
  });
});
