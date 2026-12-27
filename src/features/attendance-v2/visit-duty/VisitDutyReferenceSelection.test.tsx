// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {OwnVisitDutyPanel} from './VisitDutyPanels';
import type {VisitDutyVisibleRecord,VisitDutyVisibleSource} from './visitDutyWeb';
import type {VisitDutySubmitCommand} from './visitDutyContract';

afterEach(cleanup);
const source:VisitDutyVisibleSource={status:'observed',intervals:[
 {startSecond:32401,endSecond:36002},
 {startSecond:32401,endSecond:36002}, // duplicate authorized evidence, not another work interval
 {startSecond:33000,endSecond:35000}, // overlapping evidence
 {startSecond:39600,endSecond:43200},
 {startSecond:82800,endSecond:86400},
]};
const current:VisitDutyVisibleRecord={revision:1,kind:'work',intervals:[{kind:'work',category:'service',startSecond:32401,endSecond:36002}],complete:false,status:'pending',eligibleForConfirmation:false,reviewReason:null};
const workDate='2026-06-10';
const view={workDate,source,current:null,previousConfirmed:null,canSubmit:true} as const;
const time=(row:number,side:'開始'|'終了')=>screen.getByLabelText(new RegExp('^区間 '+row+' '+side)) as HTMLInputElement;
const picker=(row:number)=>screen.getByRole('combobox',{name:new RegExp('^区間 '+row+' の参考時刻を転記')});
const option=(index:number)=>screen.getByRole('option',{name:new RegExp('^参考 '+index+'：')});
function choose(row:number,index:number){
 fireEvent.mouseDown(picker(row));
 fireEvent.click(option(index));
}
function add(){fireEvent.click(screen.getByRole('button',{name:'区間を追加（最大32区間）'}));}
function selectKind(name:string){
 fireEvent.mouseDown(screen.getByRole('combobox',{name:'申告の種類'}));
 fireEvent.click(screen.getByRole('option',{name}));
}

describe('initial visit duty reference time selection, existing authorized view only',()=>{
 it('explicit immediate selection transfers seconds only, leaves default classification and requires new attestation',async()=>{
  const submit=vi.fn<(command:VisitDutySubmitCommand)=>Promise<'submitted'>>().mockResolvedValue('submitted');
  render(<OwnVisitDutyPanel view={view} submit={submit}/>);
  const complete=screen.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'}) as HTMLInputElement;
  expect(time(1,'開始').value).toBe('');expect(time(1,'終了').value).toBe('');
  expect(screen.getByRole('combobox',{name:'区間 1 の分類'}).textContent).toBe('提供サービス');
  fireEvent.click(complete);expect(complete.checked).toBe(true);
  choose(1,1);
  expect(time(1,'開始').value).toBe('09:00:01');expect(time(1,'終了').value).toBe('10:00:02');
  await waitFor(()=>expect(document.activeElement).toBe(time(1,'開始')));
  expect(complete.checked).toBe(false);
  expect(screen.getByRole('combobox',{name:'区間 1 の分類'}).textContent).toBe('提供サービス');
  expect(screen.queryByRole('combobox',{name:/参考時刻を転記/})).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText('提供サービス：09:00:01〜10:00:02')).toBeTruthy();
  expect(dialog.getByText('部分申告・未確認あり')).toBeTruthy();
  expect(dialog.queryByText(/提供時間帯以外の申告勤務/)).toBeNull();
  const button=dialog.getByRole('button',{name:'未確認として提出する'}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
  fireEvent.click(button);
  expect(await screen.findByText(/未確認の申告を記録しました/)).toBeTruthy();
  expect(screen.queryByText(/まだ申告されていません|本人の勤務全体の申告がありません/)).toBeNull();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toEqual({requestId:expect.any(String),kind:'work',complete:false,
   intervals:[{kind:'work',category:'service',startSecond:32401,endSecond:36002}]});
 });

 it('requires fresh whole-day confirmation after changing an interval or the row set',()=>{
  const submit=vi.fn();
  render(<OwnVisitDutyPanel view={view} submit={submit}/>);
  choose(1,1);
  const complete=screen.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'}) as HTMLInputElement;
  function checkThenEdit(edit:()=>void){
   fireEvent.click(complete);
   expect(complete.checked).toBe(true);
   edit();
   expect(complete.checked).toBe(false);
  }
  checkThenEdit(()=>fireEvent.change(time(1,'終了'),{target:{value:'10:30:01'}}));
  checkThenEdit(()=>{
   fireEvent.mouseDown(screen.getByRole('combobox',{name:'区間 1 の分類'}));
   fireEvent.click(screen.getByRole('option',{name:'業務としての移動'}));
  });
  checkThenEdit(add);
  checkThenEdit(()=>fireEvent.click(screen.getByRole('button',{name:'区間 2 を削除'})));
  expect(time(1,'終了').value).toBe('10:30:01');
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  expect(within(screen.getByRole('dialog')).getByText('部分申告・未確認あり')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
 });

 it('does not overwrite, duplicate/overlap or implicitly add inter-visit time; only another explicit reference is selectable',()=>{
  render(<OwnVisitDutyPanel view={view} submit={vi.fn()}/>);
  choose(1,1); add();
  fireEvent.mouseDown(picker(2));
  for(const index of [1,2,3])expect(option(index).getAttribute('aria-disabled')).toBe('true');
  expect(option(4).getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(option(4));
  expect(time(1,'開始').value).toBe('09:00:01');expect(time(1,'終了').value).toBe('10:00:02');
  expect(time(2,'開始').value).toBe('11:00:00');expect(time(2,'終了').value).toBe('12:00:00');
  expect(screen.queryByLabelText(/^区間 3 開始/)).toBeNull();
  expect((screen.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'}) as HTMLInputElement).checked).toBe(false);
  add();
  choose(3,5);
  expect(time(3,'開始').value).toBe('23:00:00');
  expect(time(3,'終了').disabled).toBe(true);
  expect((screen.getAllByRole('checkbox',{name:'終了は24:00（翌日の0:00）'})[2] as HTMLInputElement).checked).toBe(true);
 });

 it('never offers transfer to a partially entered row or another category',async()=>{
  render(<OwnVisitDutyPanel view={view} submit={vi.fn()}/>);
  fireEvent.change(time(1,'開始'),{target:{value:'09:15:00'}});
  expect(screen.queryByRole('combobox',{name:/区間 1 の参考時刻を転記/})).toBeNull();
  add();
  fireEvent.mouseDown(picker(2));
  expect(option(4).getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(screen.getByRole('listbox'),{key:'Escape'});
  await waitFor(()=>expect(screen.queryByRole('listbox')).toBeNull());
  fireEvent.mouseDown(screen.getByRole('combobox',{name:'区間 2 の分類'}));
  fireEvent.click(screen.getByRole('option',{name:'業務としての移動'}));
  expect(screen.queryByRole('combobox',{name:/区間 2 の参考時刻を転記/})).toBeNull();
  expect(time(2,'開始').value).toBe('');
  // The typed value is preserved; no automatic completion of the missing end.
  expect(time(1,'開始').value).toBe('09:15:00');expect(time(1,'終了').value).toBe('');
 });

 it('blocks an out-of-order reference, and does not retry an outdated source after explicit submission',async()=>{
  const submit=vi.fn<(command:VisitDutySubmitCommand)=>Promise<'changed'>>().mockResolvedValue('changed');
  render(<OwnVisitDutyPanel view={view} submit={submit}/>);
  choose(1,4);add();
  fireEvent.mouseDown(picker(2));
  expect(option(1).getAttribute('aria-disabled')).toBe('true');
  expect(option(5).getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(option(5));
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
  fireEvent.click(dialog.getByRole('button',{name:'未確認として提出する'}));
  expect(await screen.findByText(/確認中に権限、申告または根拠が変わりました。再送せず/)).toBeTruthy();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'申告内容を確認'})).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('heading',{name:workDate+' の勤務申告の送信状況'}));
  expect(screen.getByRole('link',{name:'現在の状態を確認する'}).getAttribute('href')).toBe('/app/attendance-v2/me/visit-duty?date='+workDate);
 });

 it('partial visible source stays explicitly partial; no-work, read-only, prior revision and no evidence do not offer selection',()=>{
  const {rerender}=render(<OwnVisitDutyPanel key="partial" view={{...view,source:{...source,status:'partial'}}} submit={vi.fn()}/>);
  choose(1,1);
  expect(screen.getByText(/提供記録の根拠に確認できない部分/)).toBeTruthy();
  expect(time(1,'開始').value).toBe('09:00:01');
  selectKind('勤務なしと明示して申告');
  expect(screen.queryByRole('combobox',{name:/参考時刻を転記/})).toBeNull();
  rerender(<OwnVisitDutyPanel key="readonly" view={{...view,canSubmit:false}} submit={vi.fn()}/>);
  expect(screen.queryByRole('combobox',{name:/参考時刻を転記/})).toBeNull();
  rerender(<OwnVisitDutyPanel key="revision" view={{...view,current}} submit={vi.fn()}/>);
  expect(screen.queryByRole('combobox',{name:/参考時刻を転記/})).toBeNull();
  expect(time(1,'開始').value).toBe('09:00:01');
  rerender(<OwnVisitDutyPanel key="empty" view={{...view,source:{...source,intervals:[]}}} submit={vi.fn()}/>);
  expect(screen.queryByRole('combobox',{name:/参考時刻を転記/})).toBeNull();
  expect(time(1,'開始').value).toBe('');
 });
});

describe('manual gap classification in a visit duty draft',()=>{
 it('splits a 90 minute gap into explicitly chosen travel and waiting without altering adjacent visits',async()=>{
  const submit=vi.fn();
  render(<OwnVisitDutyPanel view={view} submit={submit}/>);
  choose(1,1);add();choose(2,4);
  fireEvent.change(time(1,'終了'),{target:{value:'09:30:00'}});
  const complete=screen.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'}) as HTMLInputElement;
  fireEvent.click(complete);
  const insert=(i:number,name:string)=>{
   fireEvent.mouseDown(screen.getByRole('combobox',{name:`区間 ${i} の後に追加（任意）`}));
   fireEvent.click(screen.getByRole('option',{name}));
  };
  insert(1,'業務としての移動');
  await waitFor(()=>expect(document.activeElement).toBe(time(2,'開始')));
  expect(complete.checked).toBe(false);
  expect(time(2,'開始').value).toBe('09:30:00');
  expect(time(2,'終了').value).toBe('11:00:00');
  fireEvent.change(time(2,'終了'),{target:{value:'09:50:00'}});
  insert(2,'業務上の待機');
  expect(time(1,'開始').value).toBe('09:00:01');
  expect(time(4,'開始').value).toBe('11:00:00');
  expect(screen.queryByRole('combobox',{name:/の後に追加/})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText('業務としての移動：09:30:00〜09:50:00')).toBeTruthy();
  expect(dialog.getByText('業務上の待機：09:50:00〜11:00:00')).toBeTruthy();
  expect(dialog.getByText('部分申告・未確認あり')).toBeTruthy();
  expect(dialog.queryByText(/提供時間帯以外の申告勤務/)).toBeNull();
  expect(submit).not.toHaveBeenCalled();
 });
 it('explains the last available interval and stops offering insertion at 32 even with a remaining gap',()=>{
  const submit=vi.fn();
  const intervals=Array.from({length:31},(_,index)=>{
   const startSecond=32400+(index+Math.min(index,2))*600;
   return {kind:'work',category:'internal',startSecond,endSecond:startSecond+600} as const;
  });
  render(<OwnVisitDutyPanel view={{...view,current:{...current,intervals}}} submit={submit}/>);
  expect(screen.getAllByText(/追加できるのはあと1区間です。.*2区間分の空きが必要です/)).toHaveLength(2);
  expect(screen.queryByText(/追加した区間は「この区間を分割」で分けられます/)).toBeNull();
  // Keep accessible-name and label resolution local to the requested row.
  const row=(n:number)=>within(screen.getByText('区間 '+n,{selector:'legend'}).closest('fieldset')!);
  const clock=(n:number,side:string)=>(row(n).getByLabelText(new RegExp('^区間 '+n+' '+side)) as HTMLInputElement).value;
  fireEvent.mouseDown(row(1).getByRole('combobox',{name:'区間 1 の後に追加（任意）'}));
  fireEvent.click(screen.getByRole('option',{name:'業務としての移動'}));
  expect(clock(2,'開始')).toBe('09:10:00');
  expect(clock(2,'終了')).toBe('09:20:00');
  expect(clock(3,'終了')).toBe('09:30:00');
  expect(clock(4,'開始')).toBe('09:40:00');
  expect(screen.queryByText(/の後に追加/, {selector:'label'})).toBeNull();
  expect(screen.queryByText(/先頭に区間を追加/, {selector:'label'})).toBeNull();
  expect((screen.getByText('区間を追加（最大32区間）',{selector:'button'}) as HTMLButtonElement).disabled).toBe(true);
  expect(submit).not.toHaveBeenCalled();
 });
 it('does not offer an insertion for missing, reversed, overlapping or adjacent times',()=>{
  render(<OwnVisitDutyPanel view={view} submit={vi.fn()}/>);
  choose(1,1);add();
  fireEvent.change(time(2,'終了'),{target:{value:'11:00:00'}});
  for(const value of ['','11:30:00','09:59:59','10:00:02']){
   fireEvent.change(time(2,'開始'),{target:{value}});
   expect(screen.queryByRole('combobox',{name:/の後に追加/})).toBeNull();
  }
 });
});

it('compares the visible current version and the edited declaration separately without submitting',async()=>{
 const submit=vi.fn();
 const conflict:VisitDutyVisibleRecord={...current,complete:true,intervals:[
  {kind:'work',category:'service',startSecond:33000,endSecond:36600},
 ]};
 const submitted={...view,source:{...source,intervals:[source.intervals[0]]},current:conflict};
 render(<OwnVisitDutyPanel view={submitted} submit={submit}/>);
 expect(screen.getByText('提供記録のうち、申告した勤務に含まれない時間帯')).toBeTruthy();
 expect(screen.getByText('09:00:01〜09:10:00（日本時間）')).toBeTruthy();
 expect(screen.getByText('提供サービスとして申告したうち、提供記録で確認できない時間帯')).toBeTruthy();
 expect(screen.getByText('10:00:02〜10:10:00（日本時間）')).toBeTruthy();
 fireEvent.change(time(1,'開始'),{target:{value:'09:00:01'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'}));
 fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
 const dialog=within(screen.getByRole('dialog'));
 expect(dialog.queryByText(/申告した勤務に含まれない/)).toBeNull();
 expect(dialog.getByText('10:00:02〜10:10:00（日本時間）')).toBeTruthy();
 expect(dialog.queryByText(/提供時間帯以外の申告勤務/)).toBeNull();
 fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
 fireEvent.click(dialog.getByRole('button',{name:/区間 1 の入力に戻る/}));
 expect(document.activeElement).toBe(time(1,'開始'));
 expect(time(1,'終了').value).toBe('10:10:00');
 fireEvent.click(await screen.findByRole('button',{name:'申告内容を確認'}));
 expect((screen.getByRole('button',{name:'未確認として提出する'}) as HTMLButtonElement).disabled).toBe(true);
 expect(submit).not.toHaveBeenCalled();
});

describe('manual insertion before the first declared interval',()=>{
 const label='先頭に区間を追加（任意）';
 it('keeps the old interval and submits only the explicitly entered preparation after renewed confirmation',async()=>{
  const submit=vi.fn<(command:VisitDutySubmitCommand)=>Promise<'submitted'>>().mockResolvedValue('submitted');
  const original=structuredClone(current);
  const revision={...view,source:{...source,intervals:[source.intervals[0]]},current};
  render(<OwnVisitDutyPanel view={revision} submit={submit}/>);
  const complete=screen.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'}) as HTMLInputElement;
  fireEvent.click(complete);
  fireEvent.mouseDown(screen.getByRole('combobox',{name:label}));
  fireEvent.click(screen.getByRole('option',{name:'準備'}));
  await waitFor(()=>expect(document.activeElement).toBe(time(1,'開始')));
  expect(complete.checked).toBe(false);
  expect(screen.queryByRole('combobox',{name:label})).toBeNull();
  expect(time(1,'開始').value).toBe('');expect(time(1,'終了').value).toBe('');
  expect(time(2,'開始').value).toBe('09:00:01');expect(time(2,'終了').value).toBe('10:00:02');
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.change(time(1,'開始'),{target:{value:'08:50:00'}});
  fireEvent.change(time(1,'終了'),{target:{value:'09:00:01'}});
  fireEvent.click(complete);
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText('準備：08:50:00〜09:00:01')).toBeTruthy();
  expect(dialog.getByRole('heading',{name:'提供時間帯以外の申告勤務（独立確認前）'})).toBeTruthy();
  expect(dialog.getByText('08:50:00〜09:00:01（日本時間） 準備')).toBeTruthy();
  expect(dialog.getByText('提供時間帯以外の申告合計：0時間10分1秒')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
  fireEvent.click(dialog.getByRole('button',{name:'未確認として提出する'}));
  expect(await screen.findByText(/未確認の申告を記録しました/)).toBeTruthy();
  expect(submit).toHaveBeenCalledExactlyOnceWith({requestId:expect.any(String),kind:'work',complete:true,
   intervals:[{kind:'work',category:'preparation',startSecond:31800,endSecond:32401},...original.intervals]});
  expect(current).toEqual(original);
 });
 it('does not offer insertion before midnight, for a missing first start, no-work or read-only access',()=>{
  const {rerender}=render(<OwnVisitDutyPanel view={view} submit={vi.fn()}/>);
  const prepend=()=>screen.queryByRole('combobox',{name:label});
  expect(prepend()).toBeNull();
  fireEvent.change(time(1,'開始'),{target:{value:'00:00:00'}});
  expect(prepend()).toBeNull();
  fireEvent.change(time(1,'開始'),{target:{value:'00:00:01'}});
  expect(prepend()).toBeTruthy();
  selectKind('勤務なしと明示して申告');
  expect(prepend()).toBeNull();
  rerender(<OwnVisitDutyPanel view={{...view,current,canSubmit:false}}/>);
  expect(prepend()).toBeNull();
 });
});

describe('admitted day and unsent visit duty changes',()=>{
 function exitWarned(){
  const event=new Event('beforeunload',{cancelable:true});
  window.dispatchEvent(event);
  return event.defaultPrevented;
 }
 it('keeps the admitted date in the submission dialog and removes the exit warning on a completed submission',async()=>{
  const submit=vi.fn().mockResolvedValue('submitted');
  render(<OwnVisitDutyPanel view={view} submit={submit}/>);
  const day=screen.getByLabelText(/勤務日（日本時間）/);
  fireEvent.change(day,{target:{value:'2026-06-11'}});
  expect(screen.getByText(/表示と操作の対象は2026-06-10のまま/)).toBeTruthy();
  expect(exitWarned()).toBe(false);
  fireEvent.change(day,{target:{value:workDate}});
  expect(screen.queryByText(/表示と操作の対象は/)).toBeNull();
  choose(1,1);
  expect(exitWarned()).toBe(true);
  fireEvent.change(day,{target:{value:'2026-06-11'}});
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText('勤務日：2026-06-10（日本時間）')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
  fireEvent.click(dialog.getByRole('button',{name:'未確認として提出する'}));
  expect(await screen.findByText(/未確認の申告を記録しました/)).toBeTruthy();
  expect(exitWarned()).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole('heading',{name:workDate+' の勤務申告の送信状況'}));
  expect(screen.getByRole('link',{name:'現在の状態を確認する'}).getAttribute('href')).toBe('/app/attendance-v2/me/visit-duty?date='+workDate);
 });
 it('only guards changed entries, restores a clean revision and drops edits after a new admitted day',()=>{
  const submit=vi.fn();
  const {rerender,unmount}=render(<OwnVisitDutyPanel view={{...view,current}} submit={submit}/>);
  expect(exitWarned()).toBe(false);
  fireEvent.change(time(1,'開始'),{target:{value:'08:00:00'}});
  expect(exitWarned()).toBe(true);
  fireEvent.change(time(1,'開始'),{target:{value:'09:00:01'}});
  expect(exitWarned()).toBe(false);
  selectKind('勤務なしと明示して申告');
  expect(exitWarned()).toBe(true);
  rerender(<OwnVisitDutyPanel view={{...view,workDate:'2026-06-11'}} submit={submit}/>);
  expect(time(1,'開始').value).toBe('');
  expect(exitWarned()).toBe(false);
  add();
  expect(exitWarned()).toBe(true);
  unmount();
  expect(exitWarned()).toBe(false);
  expect(submit).not.toHaveBeenCalled();
 });
});

it('uses a newly added row to revise a returned declaration without overwriting the original or its attestation',async()=>{
 const submit=vi.fn<(command:VisitDutySubmitCommand)=>Promise<'submitted'>>().mockResolvedValue('submitted');
 const returned={...current,status:'returned',reviewReason:'source-changed'} as const;
 const original=structuredClone(returned);
 render(<OwnVisitDutyPanel view={{...view,current:returned}} submit={submit}/>);
 add();
 const complete=screen.getByRole('checkbox',{name:/全区間を本人が確認/}) as HTMLInputElement;
 fireEvent.click(complete);
 fireEvent.mouseDown(picker(2));
 expect(option(1).getAttribute('aria-disabled')).toBe('true');
 fireEvent.click(option(4));
 expect(complete.checked).toBe(false);
 expect(time(1,'開始').value).toBe('09:00:01');
 expect(time(2,'開始').value).toBe('11:00:00');
 expect(time(2,'終了').value).toBe('12:00:00');
 fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
 const dialog=within(screen.getByRole('dialog'));
 expect(dialog.getByText('区間 1（変更なし）')).toBeTruthy();
 expect(dialog.getByText('区間 2（追加）')).toBeTruthy();
 expect(submit).not.toHaveBeenCalled();
 fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
 fireEvent.click(dialog.getByRole('button',{name:'未確認として提出する'}));
 expect(await screen.findByText(/未確認の申告を記録しました/)).toBeTruthy();
 expect(submit).toHaveBeenCalledExactlyOnceWith({requestId:expect.any(String),kind:'work',complete:false,
  intervals:[...original.intervals,{kind:'work',category:'service',startSecond:39600,endSecond:43200}]});
 expect(returned).toEqual(original);
});

it('does not offer reference selection on an emptied prior interval',()=>{
 render(<OwnVisitDutyPanel view={{...view,current}} submit={vi.fn()}/>);
 fireEvent.change(time(1,'開始'),{target:{value:''}});
 fireEvent.change(time(1,'終了'),{target:{value:''}});
 expect(screen.queryByRole('combobox',{name:/参考時刻を転記/})).toBeNull();
});

it('distinguishes unsorted visits from overlap and reorders only on explicit request',async()=>{
 const submit=vi.fn().mockResolvedValue('submitted');
 render(<OwnVisitDutyPanel view={view} submit={submit}/>);
 choose(1,4);
 add();
 fireEvent.change(time(2,'開始'),{target:{value:'09:00:01'}});
 fireEvent.change(time(2,'終了'),{target:{value:'10:00:02'}});
 expect(screen.queryByText(/重複する申告があります/)).toBeNull();
 const complete=screen.getByRole('checkbox',{name:/全区間を本人が確認/}) as HTMLInputElement;
 fireEvent.click(complete);
 fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(time(1,'開始').value).toBe('11:00:00');
 fireEvent.click(screen.getByRole('button',{name:'開始時刻順に並べ替える'}));
 expect(complete.checked).toBe(false);
 expect(time(1,'開始').value).toBe('09:00:01');
 expect(time(2,'開始').value).toBe('11:00:00');
 expect(document.activeElement).toBe(time(1,'開始'));
 fireEvent.click(complete);
 fireEvent.click(screen.getByRole('button',{name:'直前の並べ替えを取り消す'}));
 expect(complete.checked).toBe(false);
 expect(time(1,'開始').value).toBe('11:00:00');
 expect(time(2,'開始').value).toBe('09:00:01');
 expect(document.activeElement).toBe(time(2,'開始'));
 expect(screen.queryByRole('button',{name:'直前の並べ替えを取り消す'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'開始時刻順に並べ替える'}));
 expect(submit).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
 const dialog=within(screen.getByRole('dialog'));
 fireEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
 fireEvent.click(dialog.getByRole('button',{name:'未確認として提出する'}));
 await screen.findByText(/未確認の申告を記録しました/);
 expect(submit).toHaveBeenCalledExactlyOnceWith({requestId:expect.any(String),kind:'work',complete:false,
  intervals:[{kind:'work',category:'service',startSecond:32401,endSecond:36002},
   {kind:'work',category:'service',startSecond:39600,endSecond:43200}]});
});

it('retains real overlap and each classification after sorting a revision',()=>{
 const submit=vi.fn();
 render(<OwnVisitDutyPanel view={{...view,current}} submit={submit}/>);
 add();
 fireEvent.change(time(2,'開始'),{target:{value:'08:59'}});
 expect(screen.queryByRole('button',{name:'開始時刻順に並べ替える'})).toBeNull();
 fireEvent.change(time(2,'終了'),{target:{value:'09:00:02'}});
 fireEvent.mouseDown(screen.getByRole('combobox',{name:'区間 2 の分類'}));
 fireEvent.click(screen.getByRole('option',{name:'準備'}));
 fireEvent.click(screen.getByRole('button',{name:'開始時刻順に並べ替える'}));
 expect(screen.getByRole('combobox',{name:'区間 1 の分類'}).textContent).toBe('準備');
 expect(screen.getByText(/重複する申告があります/)).toBeTruthy();
 expect(time(1,'終了').value).toBe('09:00:02');
 expect(time(2,'開始').value).toBe('09:00:01');
 expect(submit).not.toHaveBeenCalled();
});

describe('blocked preview focuses the first field needing correction',()=>{
 const preview=()=>fireEvent.click(screen.getByText('申告内容を確認',{selector:'button'}));
 const attest=()=>fireEvent.click(screen.getByRole('checkbox',{name:/全区間を本人が確認/}));
 it('locates the missing end among 32 intervals and keeps a reversed interval blocked',()=>{
  const intervals=Array.from({length:32},(_,i)=>({...current.intervals[0],startSecond:32400+i*600,endSecond:33000+i*600}));
  const submit=vi.fn();
  render(<OwnVisitDutyPanel view={{...view,current:{...current,intervals}}} submit={submit}/>);
  const row=within(screen.getByText('区間 28',{selector:'legend'}).closest('fieldset')!);
  const end=row.getByLabelText(/^区間 28 終了/);
  fireEvent.change(end,{target:{value:''}});
  expect(end.getAttribute('aria-invalid')).toBe('false');
  preview();
  expect(document.activeElement).toBe(end);
  expect(end.getAttribute('aria-describedby')).toBe(row.getByText(/終了時刻を入力してください/).id);
  fireEvent.change(end,{target:{value:'13:30:00'}});
  preview();
  expect(row.getByText(/終了は開始（13:30:00）より後/)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
 });
 it.each([['10:30:00','空白'],['09:30:00','重複']])('explains the boundary at %s only for complete declarations',(from,reason)=>{
  render(<OwnVisitDutyPanel view={view} submit={vi.fn()}/>);
  choose(1,1);add();
  fireEvent.change(time(2,'開始'),{target:{value:from}});
  fireEvent.change(time(2,'終了'),{target:{value:'12:00:00'}});
  attest();preview();
  expect(document.activeElement).toBe(time(2,'開始'));
  expect(screen.getByText(new RegExp('区間 1 の終了（10:00:02）との間に'+reason))).toBeTruthy();
  attest();preview();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(time(2,'開始').getAttribute('aria-invalid')).toBe('false');
 });
 it('focuses a break at a day boundary without rewriting its classification',()=>{
  render(<OwnVisitDutyPanel view={{...view,current:{...current,intervals:[{...current.intervals[0],category:'break',kind:'break'}]}}} submit={vi.fn()}/>);
  attest();preview();
  expect(document.activeElement).toBe(screen.getByRole('combobox',{name:/区間 1 の分類/}));
  expect(screen.getByText(/最初と最後は勤務区間です/)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
 });
});

it('keeps keyboard editing on the appended row or a surviving neighbor after deletion',()=>{
 const submit=vi.fn();
 render(<OwnVisitDutyPanel view={view} submit={submit}/>);
 add();
 expect(document.activeElement).toBe(time(2,'開始'));
 add();
 const last=time(3,'開始');
 fireEvent.change(last,{target:{value:'13:00:00'}});
 function remove(n:number){
  const button=screen.getByRole('button',{name:'区間 '+n+' を削除'});
  button.focus();
  fireEvent.click(button);
 }
 remove(2);
 expect(document.activeElement).toBe(last);
 expect(time(2,'開始').value).toBe('13:00:00');
 remove(2);
 expect(document.activeElement).toBe(time(1,'開始'));
 expect(submit).not.toHaveBeenCalled();
});

describe('returned declaration preview',()=>{
 const returned={...current,revision:2,complete:true,status:'returned',reviewReason:'classification-unclear',intervals:[
  ...current.intervals,{kind:'work',category:'internal',startSecond:36002,endSecond:39600},
 ]} satisfies VisitDutyVisibleRecord;
 const previousConfirmed={...current,status:'confirmed',complete:true,intervals:[
  {kind:'work',category:'training',startSecond:7200,endSecond:10800},
 ]} satisfies VisitDutyVisibleRecord;
 function preview(){
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  return within(screen.getByRole('dialog'));
 }
 it('pairs edits with the returned row after insertion and excludes the removed interval and old approval from the draft',()=>{
  const submit=vi.fn();
  render(<OwnVisitDutyPanel view={{...view,current:returned,previousConfirmed}} submit={submit}/>);
  fireEvent.click(screen.getByRole('button',{name:'区間 2 を削除'}));
  fireEvent.mouseDown(screen.getByRole('combobox',{name:'先頭に区間を追加（任意）'}));
  fireEvent.click(screen.getByRole('option',{name:'準備'}));
  fireEvent.change(time(1,'開始'),{target:{value:'08:59:00'}});
  fireEvent.change(time(1,'終了'),{target:{value:'09:00:02'}});
  fireEvent.change(time(2,'開始'),{target:{value:'09:00:02'}});
  fireEvent.change(time(2,'終了'),{target:{value:'10:00:03'}});
  fireEvent.mouseDown(screen.getByRole('combobox',{name:'区間 2 の分類'}));
  fireEvent.click(screen.getByRole('option',{name:'業務としての移動'}));
  const dialog=preview();
  expect(dialog.getByText('区間 1（追加）')).toBeTruthy();
  expect(dialog.getByText('区間 2（変更）')).toBeTruthy();
  expect(dialog.getByText('変更前：提供サービス：09:00:01〜10:00:02')).toBeTruthy();
  expect(dialog.getByText('業務としての移動：09:00:02〜10:00:03')).toBeTruthy();
  expect(dialog.getByText('今回の申告から除外：内勤：10:00:02〜11:00:00')).toBeTruthy();
  expect(dialog.getByText('全区間確認ありから部分申告に変更')).toBeTruthy();
  expect(dialog.queryByText(/02:00:00/)).toBeNull();
  expect(submit).not.toHaveBeenCalled();
 });
 it('compares no-work against the submitted intervals even when draft rows remain in memory',()=>{
  render(<OwnVisitDutyPanel view={{...view,current:returned}} submit={vi.fn()}/>);
  selectKind('勤務なしと明示して申告');
  const dialog=preview();
  expect(dialog.getByText('区間申告から勤務なしに変更')).toBeTruthy();
  expect(dialog.getAllByText(/今回の申告から除外/)).toHaveLength(2);
  expect(dialog.queryByText(/変更なし/)).toBeNull();
 });
});

describe('explicit interval split',()=>{
 function openSplit(){
  fireEvent.click(screen.getByRole('button',{name:'区間 1 を分割'}));
  return within(screen.getByRole('dialog'));
 }
 it('requires an interior second and an explicit category, keeps the old edges and submits the exact revision',async()=>{
  const submit=vi.fn().mockResolvedValue('submitted');
  render(<OwnVisitDutyPanel view={{...view,current:{...current,status:'returned',reviewReason:'classification-unclear'}}} submit={submit}/>);
  const complete=screen.getByRole('checkbox',{name:/全区間を本人が確認/}) as HTMLInputElement;
  fireEvent.click(complete);
  const dialog=openSplit();
  const apply=dialog.getByRole('button',{name:'分割を適用'}) as HTMLButtonElement;
  const change=(value:string)=>fireEvent.change(dialog.getByLabelText(/^分割時刻/),{target:{value}});
  change('09:00:02');
  expect(apply.disabled).toBe(true);
  fireEvent.mouseDown(dialog.getByRole('combobox',{name:/後半の分類/}));
  fireEvent.click(screen.getByRole('option',{name:'業務上の待機'}));
  for(const invalid of ['','08:59:59','09:00:01','10:00:02','10:01:00']){
   change(invalid);
   expect(apply.disabled).toBe(true);
  }
  change('09:00:02');
  fireEvent.click(apply);
  expect(complete.checked).toBe(false);
  expect(document.activeElement).toBe(time(2,'開始'));
  expect(screen.queryByRole('button',{name:'区間 1 を分割'})).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  const check=within(screen.getByRole('dialog'));
  expect(check.getByText('変更前：提供サービス：09:00:01〜10:00:02')).toBeTruthy();
  expect(check.getByText('業務上の待機：09:00:02〜10:00:02')).toBeTruthy();
  fireEvent.click(check.getByRole('checkbox',{name:/表示内容を確認/}));
  fireEvent.click(check.getByRole('button',{name:'未確認として提出する'}));
  expect(await screen.findByText(/未確認の申告を記録しました/)).toBeTruthy();
  expect(submit).toHaveBeenCalledExactlyOnceWith({requestId:expect.any(String),kind:'work',complete:false,intervals:[
   {...current.intervals[0],endSecond:32402},{kind:'work',category:'waiting',startSecond:32402,endSecond:36002},
  ]});
 });
 it('discards the pending split if the underlying draft changes, and cancel never changes a row',()=>{
  render(<OwnVisitDutyPanel view={{...view,current}} submit={vi.fn()}/>);
  const end=time(1,'終了');
  const dialog=openSplit();
  fireEvent.change(dialog.getByLabelText(/^分割時刻/),{target:{value:'09:30:00'}});
  fireEvent.change(end,{target:{value:'09:15:00'}});
  expect(screen.queryByRole('dialog')).toBeNull();
  const fresh=openSplit();
  expect((fresh.getByLabelText(/^分割時刻/) as HTMLInputElement).value).toBe('');
  fireEvent.click(fresh.getByRole('button',{name:'キャンセル'}));
  expect(end.value).toBe('09:15:00');
  expect(screen.queryByLabelText(/^区間 2 開始/)).toBeNull();
 });
 it('allows the last split up to 32, preserving an explicit midnight and a selected break',()=>{
  const intervals=Array.from({length:31},(_,i)=>({...current.intervals[0],startSecond:86400-310+i*10,endSecond:86400-300+i*10}));
  render(<OwnVisitDutyPanel view={{...view,current:{...current,intervals}}} submit={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'区間 31 を分割'}));
  const dialog=within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/^分割時刻/),{target:{value:'23:59:59'}});
  fireEvent.mouseDown(dialog.getByRole('combobox',{name:/後半の分類/}));
  fireEvent.click(screen.getByRole('option',{name:/^休憩/}));
  fireEvent.click(dialog.getByRole('button',{name:'分割を適用'}));
  const row=within(screen.getByText('区間 32',{selector:'legend'}).closest('fieldset')!);
  expect((row.getByLabelText(/^区間 32 開始/) as HTMLInputElement).value).toBe('23:59:59');
  expect(row.getByRole('combobox',{name:'区間 32 の分類'}).textContent).toContain('休憩');
  expect((row.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByText('この区間を分割',{selector:'button'})).toBeNull();
 });
});

describe('one-step local duty recovery',()=>{
 it('restores a deleted original with its key and seconds, without attesting or submitting',()=>{
  const submit=vi.fn();
  render(<OwnVisitDutyPanel view={{...view,current:{...current,status:'returned',reviewReason:'classification-unclear'}}} submit={submit}/>);
  add();
  choose(2,4);
  const complete=screen.getByRole('checkbox',{name:/全区間を本人が確認/}) as HTMLInputElement;
  fireEvent.click(complete);
  fireEvent.click(screen.getByRole('button',{name:'区間 1 を削除'}));
  fireEvent.click(screen.getByRole('button',{name:'直前の削除を取り消す'}));
  expect(document.activeElement).toBe(time(1,'開始'));
  expect(time(1,'開始').value).toBe('09:00:01');
  expect(time(1,'終了').value).toBe('10:00:02');
  expect(complete.checked).toBe(false);
  expect(screen.queryByText('直前の削除を取り消す')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  expect(within(screen.getByRole('dialog')).getByText('区間 1（変更なし）')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
 });
 it('drops the recovery when the remaining row changes or the declaration kind switches',()=>{
  render(<OwnVisitDutyPanel view={{...view,current}} submit={vi.fn()}/>);
  add();
  const remove=()=>fireEvent.click(screen.getByRole('button',{name:'区間 2 を削除'}));
  remove();
  fireEvent.change(time(1,'終了'),{target:{value:'10:05:00'}});
  expect(screen.queryByText('直前の削除を取り消す')).toBeNull();
  add();
  remove();
  selectKind('勤務なしと明示して申告');
  selectKind('勤務・休憩の区間を申告');
  expect(screen.queryByText('直前の削除を取り消す')).toBeNull();
  expect(time(1,'終了').value).toBe('10:05:00');
 });
});

it('returns from partial preview to the correct draft row across nested overlaps and a gap',async()=>{
 const submit=vi.fn();
 const intervals=[[32400,36000],[33000,34200],[33600,34500],[36001,38000]]
  .map(([startSecond,endSecond])=>({...current.intervals[0],startSecond,endSecond}));
 render(<OwnVisitDutyPanel view={{...view,current:{...current,intervals}}} submit={submit}/>);
 const preview=()=>{
  fireEvent.click(screen.getByRole('button',{name:'申告内容を確認'}));
  return within(screen.getByRole('dialog'));
 };
 const dialog=preview();
 expect(dialog.getByText('重複：09:10:00〜09:35:00（日本時間）')).toBeTruthy();
 expect(dialog.getByText('空白：10:00:00〜10:00:01（日本時間）')).toBeTruthy();
 fireEvent.click(dialog.getByRole('checkbox'));
 fireEvent.click(dialog.getByRole('button',{name:'区間 2 の開始に戻る'}));
 expect(document.activeElement).toBe(time(2,'開始'));
 await screen.findByRole("button",{name:"申告内容を確認"});
 const again=preview();
 expect((again.getByRole('button',{name:'未確認として提出する'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(again.getByRole('button',{name:'区間 4 の開始に戻る'}));
 expect(document.activeElement).toBe(time(4,'開始'));
 expect(time(4,'開始').value).toBe('10:00:01');
 expect(submit).not.toHaveBeenCalled();
});

describe('explicit multi-visit time copy',()=>{
 const intervals=[source.intervals[0],source.intervals[3],source.intervals[4]];
 const initial={...view,source:{status:'observed' as const,intervals}};
 const button=()=>screen.queryByRole('button',{name:/参考時刻を全/});
 it('copies exact times, leaves gaps, clears confirmation and restores the blank draft',()=>{
  const submit=vi.fn();
  render(<OwnVisitDutyPanel view={initial} submit={submit}/>);
  const complete=screen.getByRole('checkbox',{name:/全区間を本人/}) as HTMLInputElement;
  fireEvent.click(complete);
  fireEvent.click(screen.getByRole('button',{name:'参考時刻を全3件転記'}));
  expect(complete.checked).toBe(false);
  expect(time(1,'開始').value).toBe('09:00:01');
  expect(time(1,'終了').value).toBe('10:00:02');
  expect(time(2,'開始').value).toMatch(/^11:00/);
  expect(time(3,'終了').disabled).toBe(true);
  expect((screen.getAllByRole('checkbox',{name:/終了は24:00/})[2] as HTMLInputElement).checked).toBe(true);
  expect(button()).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'直前の一括転記を取り消す'}));
  expect(time(1,'開始').value).toBe('');
  expect(screen.queryByLabelText(/^区間 2 開始/)).toBeNull();
  fireEvent.change(time(1,'終了'),{target:{value:'10:00'}});
  expect(button()).toBeNull();
  expect(submit).not.toHaveBeenCalled();
 });
 it('never selects a subset from conflicting, partial, oversized or previously declared evidence',()=>{
  for(const candidate of [view,{...initial,current},{...initial,source:{status:'partial' as const,intervals}},
   {...initial,source:{status:'observed' as const,intervals:Array.from({length:33},(_,i)=>({startSecond:i*60,endSecond:i*60+60}))}}]){
   const {unmount}=render(<OwnVisitDutyPanel view={candidate} submit={vi.fn()}/>);
   expect(button()).toBeNull();
   unmount();
  }
 });
});
