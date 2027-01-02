// @vitest-environment jsdom
import { beforeEach,afterEach,expect,it,vi } from 'vitest';
import { cleanup,fireEvent,render,screen,waitFor,within } from '@testing-library/react';
import { ConfirmProvider } from '@/components/ui/ConfirmProvider';
import type { InternalReview,WorkPeriod,WorkStaff } from '@/features/attendance/work/contract';
import type { WorkOperations } from '@/features/attendance/work/WorkOperations';
import { BulkRosterActions, PeriodOverview } from './PeriodOverview';

const id=(n:number)=>'28800000-0000-4000-8000-'+String(n).padStart(12,'0');
const staff=(n:number):WorkStaff=>({
  id:id(n),name:'同名',from:null,until:null,mine:false,group:null,manage:true,review:false,limits:[],punch:null,period:null,
  days:['2026-12-30','2026-12-31','2027-01-01'].map((workDate,i)=>({
    workDate,pin:String(n).repeat(64),status:'held',reason:i===0?'pending':'unconfirmed',workedSeconds:null,
    sources:[],intervals:[],plans:[],lots:[],pending:[],history:[],
  })),
});
const review=(n:number):InternalReview=>({
  id:id(100+n),staffId:id(n),name:'同名',pin:'f'.repeat(64),status:'pending',hours:1,
  startAt:'2026-12-29T23:00:00Z',endAt:'2026-12-30T00:00:00Z',review:true,resubmit:false,history:[],
});
const operations:WorkOperations={run:vi.fn(),check:vi.fn(),busy:false,disabled:false,unknown:false,results:[],error:null};
beforeEach(()=>{
  vi.mocked(operations.run).mockResolvedValue(true);
  render(<ConfirmProvider>
    <BulkRosterActions roster={[staff(1),staff(2),{...staff(3),manage:false,review:true,days:[]}]}
      reviews={[review(3)]} start="2026-12-30" end="2027-01-02" today="2027-01-01" operations={operations}/>
  </ConfirmProvider>);
  fireEvent.click(screen.getByText('複数職員の非勤務・内勤承認'));
});
afterEach(()=>{cleanup();vi.resetAllMocks();});

it('requires a staff and a day and confirms only elapsed, unconfirmed dates for that staff',async()=>{
  expect(screen.queryByText('未確認日を選択')).toBeNull();
  fireEvent.click(screen.getByLabelText('同名（00000002）'));
  fireEvent.click(screen.getByRole('button',{name:'未確認日を選択'}));
  expect(screen.getByRole('textbox',{name:'非勤務の理由',description:/打刻がある場合は必須/})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'選択した日を非勤務にする'}));
  const dialog=await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('2026-12-30〜2027-01-01');
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
  expect(dialog.textContent).toContain('同名（00000002）');
  expect(dialog.textContent).toContain('12/31');
  expect(operations.run).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button',{name:'非勤務を確定'}));
  await waitFor(()=>expect(operations.run).toHaveBeenCalledTimes(1));
  expect(vi.mocked(operations.run).mock.calls[0][0].map(t=>t.mutation)).toEqual([
    expect.objectContaining({operation:'event',staff:id(2),date:'2026-12-31',employee:false,
      command:{kind:'nonwork',verb:'submit',reason:''}}),
  ]);
});

it('keeps a review-only actor out of attendance confirmation and discloses the selected original in the dialog',async()=>{
  fireEvent.click(screen.getByLabelText('同名（00000003）'));
  expect(screen.queryByText('未確認日を選択')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'承認待ちを選択'}));
  expect(screen.getByRole('textbox',{name:'差戻し理由',description:/差し戻す場合のみ/})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'選択した申請を承認'}));
  const dialog=await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('同名（00000003）');
  expect(dialog.textContent).toContain('2026-12-30 08:00:00');
  fireEvent.click(within(dialog).getByRole('button',{name:'キャンセル'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(operations.run).not.toHaveBeenCalled();
});

it('keeps an internal item requiring break review separate from direct bulk approval',async()=>{
  cleanup();
  render(<ConfirmProvider><BulkRosterActions roster={[staff(1)]}
    reviews={[{...review(1),hours:0.5}]} start="2026-12-30" end="2027-01-02"
    today="2027-01-01" operations={operations}/></ConfirmProvider>);
  fireEvent.click(screen.getByText('複数職員の非勤務・内勤承認'));
  fireEvent.click(screen.getByLabelText('同名（00000001）'));
  fireEvent.click(screen.getByRole('button',{name:'承認待ちを選択'}));
  expect((screen.getByRole('button',{name:'選択した申請を承認'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/休憩・実績の個別確認が必要な内勤が含まれます/)).toBeTruthy();
  expect(operations.run).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox',{name:'差戻し理由'}),{target:{value:'休憩を確認してください'}});
  fireEvent.click(screen.getByRole('button',{name:'選択した申請を差し戻す'}));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'選択分を差し戻す'}));
  await waitFor(()=>expect(operations.run).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({mutation:expect.objectContaining({
    operation:'internal',staff:id(1),record:review(1).id,command:{verb:'remand',reason:'休憩を確認してください'},
  })})]));
});

it('points a held period to the exact existing comparison date, without claiming closure',()=>{
  cleanup();
  const onDay=vi.fn();
  const period:WorkPeriod={pin:'f'.repeat(64),status:'held',reason:'prior_week',checkDate:'2026-12-15',
    officeOnly:false,workedSeconds:null,dailySeconds:null,additionalWeeklySeconds:null,overtimeSeconds:null,
    over60Seconds:null,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0,history:[]};
  render(<ConfirmProvider><PeriodOverview period={period} staff={staff(1)} start="2026-12-16"
    end="2027-01-16" operations={operations} enabled canConfigure={false} onDay={onDay} reason="" onReasonChange={()=>{}}/></ConfirmProvider>);
  expect(screen.getByText('締め前の確認が必要')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'勤務を締める'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'2026-12-15 の勤務を確認'}));
  expect(onDay).toHaveBeenCalledExactlyOnceWith('2026-12-15');
  expect(operations.run).not.toHaveBeenCalled();
});
