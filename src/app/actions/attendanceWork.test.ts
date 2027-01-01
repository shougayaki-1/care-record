import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readActionResult } from '@/utils/actionResult';
import { ExpectedActionError } from '@/utils/errors';
import type { WorkMutation } from '@/features/attendance/work/contract';

const state = vi.hoisted(() => ({rpc:vi.fn(),role:vi.fn()}));
vi.mock('@/utils/supabase/auth',()=>({
  assertOrgRole:state.role,createSessionClient:async()=>({rpc:state.rpc}),
}));
import { findWorkReceipts, readWork, saveWork } from './attendanceWork';

const id = (n:number)=>'28800000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=id(1);
const first='a'.repeat(64);
const changed='b'.repeat(64);
const ok = (data:unknown)=>({error:null,data});
const decide = (n:number,staff=id(4),date='2026-12-31',pin=first):WorkMutation=>({
  operation:'event',request:id(n),pin,staff,date,employee:false,command:{verb:'approve',eventId:id(n+10)},
});
const query = {employee:false,start:'2026-12-31',end:'2027-01-02',group:'',selected:'',filter:'',page:0};

beforeEach(()=>{
  vi.resetAllMocks();
  state.role.mockResolvedValue({userId:id(2)});
});

describe('attendance action and immutable selection',()=>{
  it('passes the next confirmed day pin only for the original staff, day and displayed revision',async()=>{
    state.rpc.mockResolvedValueOnce(ok({status:'applied',nextPin:changed}))
      .mockResolvedValue(ok({status:'applied'}));
    const jobs=[decide(10),decide(11,id(5)),decide(12,id(4),'2027-01-01'),
      decide(13,id(4),'2026-12-31','c'.repeat(64)),decide(14)];
    await expect(readActionResult(saveWork(org,jobs))).resolves.toHaveLength(5);
    expect(state.role).toHaveBeenCalledWith(org);
    expect(state.rpc.mock.calls.map(([,args])=>args.p_pin)).toEqual([first,first,first,'c'.repeat(64),changed]);
    expect(state.rpc.mock.calls.map(([,args])=>args.p_request)).toEqual(jobs.map(job=>job.request));
    expect(state.rpc.mock.calls[4][1]).toMatchObject({p_staff:id(4),p_as_employee:false,p_command:{eventId:id(24)}});
  });
  it('keeps individual denials and stale selections local and stops after an unknown result',async()=>{
    state.rpc.mockResolvedValueOnce({data:null,error:{code:'42501',message:'private name'}})
      .mockResolvedValueOnce(ok({status:'stale'}))
      .mockResolvedValueOnce(ok({status:'held',reason:'pending'}))
      .mockResolvedValueOnce(ok({status:'already'}))
      .mockRejectedValueOnce(new Error('connection lost'));
    const jobs=Array.from({length:6},(_,i)=>decide(i+10));
    const rows = await readActionResult(saveWork(org,jobs));
    expect(rows).toEqual([{status:'denied'},{status:'stale'},{status:'held',reason:'pending'},
      {status:'already'},{status:'unknown'},{status:'unsent'}]);
    expect(state.rpc).toHaveBeenCalledTimes(5);
    state.rpc.mockResolvedValueOnce(ok([{request:id(14),id:id(90)}]));
    await expect(readActionResult(findWorkReceipts(org,[id(14)]))).resolves.toEqual([{request:id(14),id:id(90)}]);
    expect(state.rpc).toHaveBeenLastCalledWith('read_attendance_work_receipts',{p_org:org,p_requests:[id(14)]});
  });
  it('rejects malformed or repeated keys and a lost membership before any write',async()=>{
    const job=decide(20);
    expect(await saveWork(org,[job,job])).toMatchObject({ok:false,error:{code:'VALIDATION_ERROR'}});
    expect(await saveWork(org,[{...job,pin:'bad'}])).toMatchObject({ok:false,error:{code:'VALIDATION_ERROR'}});
    state.role.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN','所属を確認してください。'));
    expect(await saveWork(org,[job])).toMatchObject({ok:false,error:{code:'FORBIDDEN'}});
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('omits source review data when there is only attendance management access',async()=>{
    state.rpc.mockResolvedValueOnce(ok({enabled:true,manualApproval:true,canConfigure:false,count:1,groups:[],
      staff:[{id:id(4),name:'同名',group:null,mine:false,manage:true,review:false,from:null,until:null,punch:null,
        period:null,days:[{workDate:query.start,status:'held',reason:'pending',workedSeconds:3611,pin:first}]}]}));
    const result=await readActionResult(readWork(org,query));
    expect(result.reviews).toEqual([]);
    expect(result.staff[0].days[0]).toMatchObject({workedSeconds:3611,sources:[],history:[]});
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it('requests only employee originals in the personal view and does not expand the returned scope',async()=>{
    state.rpc.mockResolvedValueOnce(ok({enabled:true,manualApproval:true,canConfigure:false,count:1,groups:[],
      staff:[{id:id(4),name:'同名',group:null,mine:true,manage:false,review:false,from:null,until:null,punch:null,
        period:null,days:[]}]})).mockResolvedValueOnce(ok([4,5].map(n=>({
        id:id(100+n),staffId:id(n),name:'同名',pin:first,startAt:'2026-12-31T14:30:00Z',endAt:'2026-12-31T15:30:00Z',
        hours:1,status:'pending',review:false,resubmit:false,history:[],
      }))));
    const result=await readActionResult(readWork(org,{...query,employee:true}));
    expect(state.rpc).toHaveBeenLastCalledWith('read_attendance_internal',{
      p_org:org,p_start:query.start,p_end:query.end,p_author_only:true,
    });
    expect(result.reviews.map(r=>r.staffId)).toEqual([id(4)]);
  });
});
