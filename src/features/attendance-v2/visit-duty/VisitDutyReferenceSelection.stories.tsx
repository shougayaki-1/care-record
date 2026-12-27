import type {Meta,StoryObj} from '@storybook/nextjs-vite';
import {expect,fireEvent,fn,userEvent,waitFor,within} from 'storybook/test';
import {OwnVisitDutyPanel} from './VisitDutyPanels';

const meta={
 title:'Attendance V2/Visit duty reference selection',
 component:OwnVisitDutyPanel,
 args:{
  view:{workDate:'2026-06-10',source:{status:'partial',intervals:[
    {startSecond:32401,endSecond:36002},
    {startSecond:33000,endSecond:35000},
    {startSecond:39600,endSecond:43200},
  ]},current:null,previousConfirmed:null,canSubmit:true},
  submit:fn(async()=> 'submitted' as const),
 },
 parameters:{layout:'fullscreen'},
} satisfies Meta<typeof OwnVisitDutyPanel>;
export default meta;
type Story=StoryObj<typeof meta>;
export const CandidateOnly:Story={
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),popup=within(canvasElement.ownerDocument.body);
  const start=canvas.getByLabelText(/^区間 1 開始/),end=canvas.getByLabelText(/^区間 1 終了/);
  await expect(start).toHaveValue('');
  await expect(end).toHaveValue('');
  await userEvent.click(canvas.getByRole('combobox',{name:/区間 1 の参考時刻を転記/}));
  await userEvent.click(popup.getByRole('option',{name:/^参考 1：/}));
  await expect(start).toHaveValue('09:00:01');
  await expect(end).toHaveValue('10:00:02');
  await expect(start).toHaveFocus();
  await expect(canvas.getByRole('checkbox',{name:'この日の勤務・休憩の全区間を本人が確認しました'})).not.toBeChecked();
  await userEvent.click(canvas.getByRole('button',{name:'区間を追加（最大32区間）'}));
  await userEvent.click(canvas.getByRole('combobox',{name:/区間 2 の参考時刻を転記/}));
  await expect(popup.getByRole('option',{name:/^参考 1：/})).toHaveAttribute('aria-disabled','true');
  await expect(popup.getByRole('option',{name:/^参考 2：/})).toHaveAttribute('aria-disabled','true');
  await userEvent.click(popup.getByRole('option',{name:/^参考 3：/}));
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('11:00:00');
  await expect(canvas.getByText(/提供記録の根拠に確認できない部分/)).toBeVisible();
  await expect(args.submit).not.toHaveBeenCalled();
 },
};
export const ManualGap:Story={
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),popup=within(canvasElement.ownerDocument.body);
  for(const [row,reference] of [[1,1],[2,3]]){
   if(row===2)await userEvent.click(canvas.getByRole('button',{name:'区間を追加（最大32区間）'}));
   await userEvent.click(canvas.getByRole('combobox',{name:`区間 ${row} の参考時刻を転記（任意）`}));
   await userEvent.click(popup.getByRole('option',{name:new RegExp('^参考 '+reference+'：')}));
  }
  await expect(canvas.getByText(/追加した区間は「この区間を分割」で分けられます/)).toBeVisible();
  await userEvent.click(canvas.getByRole('combobox',{name:'区間 1 の後に追加（任意）'}));
  await userEvent.click(popup.getByRole('option',{name:'業務としての移動'}));
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('10:00:02');
  await expect(canvas.getByLabelText(/^区間 2 終了/)).toHaveValue('11:00:00');
  await expect(canvas.getByLabelText(/^区間 3 開始/)).toHaveValue('11:00:00');
  await expect(args.submit).not.toHaveBeenCalled();
 },
};
export const BeforeFirstVisit:Story={
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),popup=within(canvasElement.ownerDocument.body);
  await userEvent.click(canvas.getByRole('combobox',{name:/区間 1 の参考時刻を転記/}));
  await userEvent.click(popup.getByRole('option',{name:/^参考 1：/}));
  await userEvent.click(canvas.getByRole('combobox',{name:'先頭に区間を追加（任意）'}));
  await userEvent.click(popup.getByRole('option',{name:'準備'}));
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveFocus();
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveValue('');
  await expect(canvas.getByLabelText(/^区間 1 終了/)).toHaveValue('');
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('09:00:01');
  await expect(canvas.getByLabelText(/^区間 2 終了/)).toHaveValue('10:00:02');
  await expect(args.submit).not.toHaveBeenCalled();
 },
};

export const ReturnedDeclaration:Story={
 args:{view:{...meta.args.view,current:{revision:1,status:'returned',reviewReason:'source-changed',
  complete:false,eligibleForConfirmation:false,kind:'work',
  intervals:[{kind:'work',category:'service',startSecond:32401,endSecond:36002}]}}},
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),popup=within(canvasElement.ownerDocument.body);
  await userEvent.click(canvas.getByRole('button',{name:'区間を追加（最大32区間）'}));
  await userEvent.click(canvas.getByRole('combobox',{name:/区間 2 の参考時刻を転記/}));
  await expect(popup.getByRole('option',{name:/^参考 1：/})).toHaveAttribute('aria-disabled','true');
  await userEvent.click(popup.getByRole('option',{name:/^参考 3：/}));
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveValue('09:00:01');
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('11:00:00');
  await userEvent.click(canvas.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(await popup.findByRole('dialog'));
  await waitFor(()=>expect(dialog.getByText('空白：10:00:02〜11:00:00（日本時間）')).toBeVisible());
  await userEvent.click(dialog.getByRole('button',{name:'区間 2 の開始に戻る'}));
  await waitFor(()=>expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveFocus());
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('11:00:00');
  await expect(args.submit).not.toHaveBeenCalled();
 },
};

export const EarlierVisitAddedLast:Story={
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),popup=within(canvasElement.ownerDocument.body);
  await userEvent.click(canvas.getByRole('combobox',{name:/区間 1 の参考時刻を転記/}));
  await userEvent.click(popup.getByRole('option',{name:/^参考 3：/}));
  await userEvent.click(canvas.getByRole('button',{name:'区間を追加（最大32区間）'}));
  await fireEvent.change(canvas.getByLabelText(/^区間 2 開始/),{target:{value:'09:00:01'}});
  await fireEvent.change(canvas.getByLabelText(/^区間 2 終了/),{target:{value:'10:00:02'}});
  await expect(canvas.queryByText(/重複する申告があります/)).toBeNull();
  await userEvent.click(canvas.getByRole('button',{name:'開始時刻順に並べ替える'}));
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveFocus();
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveValue('09:00:01');
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('11:00:00');
  await userEvent.click(canvas.getByRole('button',{name:'直前の並べ替えを取り消す'}));
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveFocus();
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveValue('11:00:00');
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('09:00:01');
  await expect(args.submit).not.toHaveBeenCalled();
 },
};

export const InvalidTimeFocus:Story={
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement);
  const start=canvas.getByLabelText(/^区間 1 開始/),end=canvas.getByLabelText(/^区間 1 終了/);
  const preview=canvas.getByRole('button',{name:'申告内容を確認'});
  await userEvent.click(preview);
  await expect(start).toHaveFocus();
  await expect(start).toHaveAccessibleDescription('開始時刻を入力してください。');
  fireEvent.change(start,{target:{value:'09:30:00'}});
  fireEvent.change(end,{target:{value:'09:00:00'}});
  await userEvent.click(preview);
  await expect(end).toHaveFocus();
  await expect(end).toHaveAccessibleDescription(/終了は開始（09:30:00）より後/);
  await expect(args.submit).not.toHaveBeenCalled();
 },
};

export const LongDeclarationReceipt:Story={
 args:{
  view:{...meta.args.view,current:{revision:2,status:'returned',reviewReason:'incomplete',complete:false,
   eligibleForConfirmation:false,kind:'work',intervals:Array.from({length:32},(_,i)=>({
    kind:'work' as const,category:'internal' as const,startSecond:32400+i*600,endSecond:33000+i*600,
   }))}},
 },
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);
  fireEvent.change(canvas.getByLabelText(/^区間 1 開始/),{target:{value:'08:59:59'}});
  await userEvent.click(canvas.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
  await waitFor(()=>expect(dialog.getByText('変更前：内勤：09:00:00〜09:10:00')).toBeVisible());
  await expect(dialog.getByText('内勤：08:59:59〜09:10:00')).toBeVisible();
  await userEvent.click(dialog.getByRole('checkbox',{name:'表示内容を確認し、未確認の申告として提出します'}));
  await userEvent.click(dialog.getByRole('button',{name:'未確認として提出する'}));
  await expect(await canvas.findByText(/未確認の申告を記録しました/)).toBeVisible();
  await userEvent.tab();
  const link=canvas.getByRole('link',{name:'現在の状態を確認する'});
  await expect(link).toHaveFocus();
  await expect(link).toHaveAttribute('href','/app/attendance-v2/me/visit-duty?date=2026-06-10');
 },
};

export const SplitInterval:Story={
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),body=within(canvasElement.ownerDocument.body);
  await userEvent.click(canvas.getByRole('combobox',{name:/区間 1 の参考時刻を転記/}));
  await userEvent.click(body.getByRole('option',{name:/^参考 1：/}));
  const complete=canvas.getByRole('checkbox',{name:/全区間を本人が確認/});
  await userEvent.click(complete);
  await userEvent.click(canvas.getByRole('button',{name:'区間 1 を分割'}));
  const dialog=within(await body.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/^分割時刻/),{target:{value:'09:20:01'}});
  await expect(dialog.getByRole('button',{name:'分割を適用'})).toBeDisabled();
  await userEvent.click(dialog.getByRole('combobox',{name:/後半の分類/}));
  await userEvent.click(await body.findByRole('option',{name:'業務上の待機'}));
  await userEvent.click(dialog.getByRole('button',{name:'分割を適用'}));
  await expect(canvas.getByLabelText(/^区間 1 終了/)).toHaveValue('09:20:01');
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveFocus();
  await expect(canvas.getByLabelText(/^区間 2 終了/)).toHaveValue('10:00:02');
  await expect(complete).not.toBeChecked();
  await userEvent.click(canvas.getByRole('button',{name:'直前の分割を取り消す'}));
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveFocus();
  await expect(canvas.getByLabelText(/^区間 1 終了/)).toHaveValue('10:00:02');
  await expect(canvas.queryByLabelText(/^区間 2 開始/)).not.toBeInTheDocument();
  await expect(complete).not.toBeChecked();
  await expect(args.submit).not.toHaveBeenCalled();
 },
};

export const BreakConflict:Story={
 args:{view:{...meta.args.view,source:{status:'observed',intervals:[{startSecond:32401,endSecond:36002}]},
  current:{revision:1,status:'returned',reviewReason:'source-changed',complete:true,eligibleForConfirmation:false,
   kind:'work',intervals:[
    {kind:'work',category:'service',startSecond:32401,endSecond:33000},
    {kind:'break',category:'break',startSecond:33000,endSecond:33600},
    {kind:'work',category:'service',startSecond:33600,endSecond:36002},
   ]}}},
 play:async({canvasElement,args})=>{
  const canvas=within(canvasElement),popup=within(canvasElement.ownerDocument.body);
  await userEvent.click(canvas.getByRole('checkbox',{name:/全区間を本人が確認/}));
  await userEvent.click(canvas.getByRole('button',{name:'申告内容を確認'}));
  const dialog=within(await popup.findByRole('dialog'));
  const back=dialog.getByRole('button',{name:/区間 2 の入力に戻る/});
  await waitFor(()=>expect(back).toBeVisible());
  await expect(dialog.getAllByRole('button',{name:/の入力に戻る/})).toHaveLength(1);
  await userEvent.click(back);
  await waitFor(()=>expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveFocus());
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('09:10:00');
  await expect(args.submit).not.toHaveBeenCalled();
 },
};

export const CopyAllVisitTimes:Story={
 args:{view:{...meta.args.view,source:{status:'observed',intervals:[
  {startSecond:32401,endSecond:36002},{startSecond:39600,endSecond:43200},
 ]}}},
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);
  await userEvent.click(canvas.getByRole('button',{name:'参考時刻を全2件転記'}));
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveFocus();
  await expect(canvas.getByLabelText(/^区間 1 終了/)).toHaveValue('10:00:02');
  await expect(canvas.getByLabelText(/^区間 2 開始/)).toHaveValue('11:00:00');
  await userEvent.click(canvas.getByRole('button',{name:'直前の一括転記を取り消す'}));
  await expect(canvas.getByLabelText(/^区間 1 開始/)).toHaveValue('');
 },
};
