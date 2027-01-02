// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { WorkDay, WorkEvent, WorkStaff } from '@/features/attendance/work/contract';
import type { WorkOperations } from '@/features/attendance/work/WorkOperations';
import { DayDetails } from './DayDetails';

const id = (n:number) => '38800000-0000-4000-8000-'+String(n).padStart(12,'0');
const pin = 'f'.repeat(64);
const today = '2027-01-16';
const staff:WorkStaff = {id:id(1),name:'合成職員',mine:false,group:'',manage:true,review:true,
  from:null,until:null,days:[],period:null,punch:null,limits:[]};
const ready:WorkDay = {workDate:'2027-01-15',status:'ready',reason:null,workedSeconds:7200,
  plans:[[32400,39600]],intervals:[[32400,39600]],history:[],sources:[],lots:[],pending:[],pin};
const operations:WorkOperations = {run:vi.fn(),check:vi.fn(),disabled:false,busy:false,unknown:false,results:[],error:null};
function show(day:WorkDay,employee=false) {
  return render(<DayDetails day={day} staff={staff} employee={employee} approval enabled today={today}
    operations={operations} reviews={[]} returnHref="/app/attendance-v2/work" onSource={()=>{}}/>);
}
const disclosure=(name:string)=>screen.getByText(name,{selector:'summary'}).closest('details')!;
beforeEach(()=>{vi.mocked(operations.run).mockResolvedValue(true);});
afterEach(()=>{cleanup();vi.resetAllMocks();});

it('keeps a confirmed day calm and opens the ordinary supplement only on request',()=>{
  show(ready);
  expect(screen.getByText(/この日の実績は確認済みです/)).toBeTruthy();
  const manual=disclosure('勤務の補完・訂正');
  const leave=disclosure('休暇を申請・確認');
  expect(manual.open).toBe(false);
  expect(leave.open).toBe(false);
  expect(operations.run).not.toHaveBeenCalled();
  manual.open=true;
  const form=within(manual);
  fireEvent.change(form.getByLabelText(/^開始時刻/),{target:{value:'11:00:00'}});
  fireEvent.change(form.getByLabelText(/^終了時刻/),{target:{value:'11:15:00'}});
  fireEvent.change(form.getByLabelText(/^補完・訂正の理由/),{target:{value:'研修の15分'}});
  fireEvent.click(form.getByRole('button',{name:'勤務を追加'}));
  expect(operations.run).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({mutation:expect.objectContaining({
    operation:'event',staff:staff.id,date:ready.workDate,pin,employee:false,
    command:{verb:'submit',eventId:undefined,kind:'work',start:39600,end:40500,reason:'研修の15分'},
  })})]);
});

const leavePending:WorkEvent={id:id(2),previous:null,kind:'leave',state:'pending',actor:'職員',at:'2027-01-15T08:00:00Z',
  reason:'休暇申請',start:32400,end:39600,seconds:0,mine:false,active:true,unit:'day',leaveId:id(3),minutes:240};

it('does not require a future ordinary day to be confirmed, but a real future application remains actionable',()=>{
  const future:WorkDay={...ready,workDate:'2027-01-20',status:'held',reason:'planned',workedSeconds:null,intervals:[]};
  show(future);
  expect(screen.getByText(/これからの勤務日です/)).toBeTruthy();
  expect(screen.queryByText('勤務がなかった日を確定')).toBeNull();
  expect(screen.queryByText('勤務の補完・訂正')).toBeNull();
  expect(disclosure('休暇を申請・確認').open).toBe(false);
  expect(operations.run).not.toHaveBeenCalled();
  cleanup();
  show({...future,reason:'pending',pending:[leavePending.id],history:[leavePending]});
  const request=screen.getByRole('group',{name:'休暇 承認待ち'});
  expect(screen.queryByText(/これからの勤務日です/)).toBeNull();
  expect(screen.getByText('承認待ちの申請を確認してください。')).toBeTruthy();
  fireEvent.click(within(request).getByRole('button',{name:'申請を承認'}));
  expect(operations.run).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({mutation:expect.objectContaining({
    operation:'event',staff:staff.id,date:future.workDate,pin,command:{verb:'approve',eventId:leavePending.id},
  })})]);
});

it('requires a reason when confirming a past nonwork day that has an actual punch',()=>{
  const punched:WorkEvent={...leavePending,kind:'clock-in',state:'confirmed',unit:null,leaveId:null,minutes:null,start:32400,end:null};
  show({...ready,status:'held',reason:'unconfirmed',workedSeconds:null,intervals:[],history:[punched]});
  const details=disclosure('勤務がなかった日を確定');
  expect(details.open).toBe(false);
  details.open=true;
  const form=within(details);
  const action=form.getByRole('button',{name:'この日を非勤務にする'}) as HTMLButtonElement;
  expect(action.disabled).toBe(true);
  fireEvent.change(form.getByLabelText(/^非勤務の理由/),{target:{value:'誤打刻を確認した'}});
  fireEvent.click(action);
  expect(operations.run).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({mutation:expect.objectContaining({
    operation:'event',staff:staff.id,date:ready.workDate,pin,command:{verb:'submit',kind:'nonwork',reason:'誤打刻を確認した'},
  })})]);
});

const org=id(8);
const own={...staff,mine:true};
const draftBase={kind:'care-record-work-action-v1',organization_id:org,staff_id:staff.id,day:ready.workDate,previous_id:null};
function showCandidate(day:WorkDay,action:'manual'|'leave'){
 render(<DayDetails day={day} staff={own} employee approval enabled today={today}
   operations={operations} reviews={[]} returnHref="/app/attendance-v2/me/work" onSource={()=>{}}
   prefill={{organizationId:org,staffId:staff.id,action}}/>);
}
function pasteWorkCandidate(value:unknown){
 fireEvent.change(screen.getByLabelText('勤務・休暇の入力候補JSON'),{target:{value:JSON.stringify(value)}});
 fireEvent.click(screen.getByRole('button',{name:'候補を確認'}));
}
it('own supplement candidate only fills existing form after explicit review and normal save',()=>{
 showCandidate(ready,'manual');
 const value={...draftBase,action:'manual',work_kind:'work',start:39600,end:40500,reason:'合成研修'};
 pasteWorkCandidate(value);
 expect(operations.run).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'この候補を入力に反映する'}));
 expect(operations.run).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'勤務を申請'}));
 expect(operations.run).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({mutation:expect.objectContaining({
   operation:'event',staff:staff.id,date:ready.workDate,pin,employee:true,
   command:{verb:'submit',eventId:undefined,kind:'work',start:39600,end:40500,reason:'合成研修'},
 })})]);
});
it('rejects cross-staff and dirty supplement forms without overwriting',()=>{
 showCandidate(ready,'manual');
 const value={...draftBase,action:'manual',work_kind:'work',start:39600,end:40500,reason:'合成研修'};
 pasteWorkCandidate({...value,staff_id:org});
 expect(screen.queryByRole('button',{name:'この候補を入力に反映する'})).toBeNull();
 fireEvent.change(screen.getByLabelText(/^補完・訂正の理由/),{target:{value:'既存入力'}});
 pasteWorkCandidate(value);
 expect(screen.queryByRole('button',{name:'この候補を入力に反映する'})).toBeNull();
 expect(screen.getByDisplayValue('既存入力')).toBeTruthy();
 expect(operations.run).not.toHaveBeenCalled();
});
it('own leave candidate selects only a real eligible lot and never autoconfirms',()=>{
 const lot={id:id(5),label:'年次有給休暇',paid:true,valid_from:'2027-01-01',expires:'2027-12-31',day_minutes:480,
   full_day:true,half_boundary:240,remaining:4800,hourly:300,required:null,due:null};
 showCandidate({...ready,lots:[lot]},'leave');
 pasteWorkCandidate({...draftBase,action:'leave',leave_id:lot.id,unit:'hour',start:36000,end:39600,reason:''});
 fireEvent.click(screen.getByRole('button',{name:'この候補を入力に反映する'}));
 expect(operations.run).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'休暇を申請'}));
 expect(operations.run).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({mutation:expect.objectContaining({
  employee:true,date:ready.workDate,pin,command:{verb:'submit',eventId:undefined,kind:'leave',leaveId:lot.id,unit:'hour',start:36000,end:39600,reason:''}
 })})]);
});
