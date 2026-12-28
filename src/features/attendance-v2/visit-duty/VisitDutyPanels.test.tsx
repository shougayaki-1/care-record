import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import {AdminVisitDutyPanel,OwnVisitDutyPanel} from './VisitDutyPanels';
import type {VisitDutyVisibleRecord,VisitDutyVisibleSource} from './visitDutyWeb';
const source:VisitDutyVisibleSource={status:'observed',intervals:[{startSecond:32400,endSecond:36000},{startSecond:33000,endSecond:35000}]};
const current:VisitDutyVisibleRecord={revision:1,kind:'work',intervals:[{kind:'work',category:'service',startSecond:32400,endSecond:36000}],complete:true,status:'pending',eligibleForConfirmation:true,reviewReason:null};
const render=(el:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{el}</ThemeProvider>);
describe('visit-duty distinct UI synthetic render',()=>{
 it('own confirmed references only: no raw IDs or synthetic worked sum; direct current day form',()=>{
  const html=render(<OwnVisitDutyPanel view={{workDate:'2026-06-10',source,current:null,previousConfirmed:null,canSubmit:false}}/>);
  expect(html).toContain('提供記録で確認できた時間帯（参考）');
  expect(html).toContain('09:00:00〜10:00:00');expect(html).toContain('09:10:00〜09:43:20');
  expect(html).toContain('重複する提供時間も足しません');
  expect(html).toContain('勤務なしとはみなしません');expect(html).toContain('現在は閲覧のみ可能');
  expect(html).not.toContain('申告内容を確認');expect(html).not.toContain('参考時刻を転記');
 });
 it('explains the outstanding correction and does not offer a second submission',()=>{
  const html=render(<OwnVisitDutyPanel view={{workDate:'2026-06-10',source,current,previousConfirmed:null,canSubmit:false,heldForReseal:true}}/>);
  expect(html).toContain('訂正の確認か再締めが必要');
  expect(html).not.toContain('申告内容を確認');
 });
 it('explicit editable timeline is a new V2 form and never fills gaps automatically',()=>{
  const html=render(<OwnVisitDutyPanel view={{workDate:'2026-06-10',source,current:null,previousConfirmed:null,canSubmit:true}} submit={async()=> 'submitted'}/>);
  for(const text of ['勤務区間を申告','申告の種類','区間 1 の分類','区間 1 開始','区間 1 終了','区間を追加','申告内容を確認','私用外出が休憩か不明な場合は空白'])expect(html).toContain(text);
  expect(html).not.toContain('sourcePin');expect(html).not.toContain('submitGrant');
 });
 it('old confirmed history is not current approval, partial source explicit',()=>{
  const html=render(<OwnVisitDutyPanel view={{workDate:'2026-06-10',source:{...source,status:'partial'},current:{...current,status:'stale',eligibleForConfirmation:false},
     previousConfirmed:{...current,status:'confirmed',eligibleForConfirmation:false},canSubmit:false}}/>);
  expect(html).toContain('以前の確認済み版（履歴）');
  expect(html).toContain('現行の承認済み実働や給与額を意味しません');
  expect(html).toContain('提供記録の根拠に確認できない部分');
 });
 it('independent reviewer with genuine pending eligibility gets confirmation and return buttons',()=>{
  const html=render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[{key:'synthetic-a',view:{workerLabel:'合成職員',source,current,canConfirm:true,canReturn:true},
    review:async()=> 'confirmed'}]}/>);
  expect(html).toContain('この申告を独立確認');expect(html).toContain('差し戻す');
  expect(html).toContain('/app/attendance-v2/admin/visit-duty');
  expect(html).toContain('合成職員');expect(html).not.toContain('参考時刻を転記');
 });
 it('stale case cannot confirm; empty authorized list is not completed',()=>{
  const html=render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[{key:'synthetic-b',view:{workerLabel:'合成職員',source,current:{...current,status:'stale',eligibleForConfirmation:false},
    canConfirm:false,canReturn:true},review:async()=> 'returned'}]}/>);
  expect(html).not.toContain('この申告を独立確認');expect(html).toContain('差し戻す');
  const empty=render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[]}/>);
  expect(empty).toContain('勤怠の確定を意味しません');expect(empty).not.toContain('この申告を独立確認');
 });
 it('limits batch scope to the page and offers a clean restart even after the last pending review has gone',()=>{
  const next='b'.repeat(64),first='/app/attendance-v2/admin/visit-duty?date=2026-06-10';
  const page=render(<AdminVisitDutyPanel workDate="2026-06-10" continued next={next}
   tasks={[{key:'synthetic-c',view:{workerLabel:'合成職員',source,current,canConfirm:true,canReturn:true}}]}/>);
  expect(page).toContain('絞り込みと一括確認は、このページに表示した申告だけが対象です');
  expect(page).toContain(first+'&amp;after='+next);
  expect(page).toContain('href="'+first+'"');
  const empty=render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[]} continued/>);
  expect(empty).toContain('このページに表示できる確認案件はありません');
  expect(empty).not.toContain('after=');
  const stale=render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[]} restartOnly/>);
  expect(stale).toContain('続きの申告を確認できません');
  expect(stale).toContain('href="'+first+'"');
  expect(stale).not.toContain('確認案件はありません');
 });
 it('groups only the currently admitted reviewer cards with reasons, keeps existing actions separated',()=>{
  const partial:VisitDutyVisibleRecord={...current,complete:false,eligibleForConfirmation:false,intervals:[
    {kind:'work',category:'service',startSecond:32400,endSecond:34000},
    {kind:'work',category:'travel',startSecond:35001,endSecond:36000},
  ]};
  const html=render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[
    {key:'ordinary',view:{workerLabel:'通常の合成職員',source,current,canConfirm:true,canReturn:true},review:async()=> 'confirmed'},
    {key:'exception',view:{workerLabel:'確認の合成職員',source,current:partial,canConfirm:false,canReturn:true},review:async()=> 'returned'},
  ]}/>);
  expect(html.indexOf('確認の合成職員')).toBeLessThan(html.indexOf('通常の合成職員'));
  expect(html).toContain('確認事項のある申告');expect(html).toContain('その他の表示済み申告');
  expect(html).toContain('09:26:40〜09:43:21');expect(html).toContain('閲覧しただけで解消しません');
  expect(html.split('この申告を独立確認').length-1).toBe(1);
  expect(html).not.toContain('重大度');expect(html).not.toContain('期限');
 });
 it('historical confirmation never masks missing current declaration and no fake next action is shown to a reader',()=>{
  const html=render(<OwnVisitDutyPanel view={{workDate:'2026-06-10',source,current:null,
    previousConfirmed:{...current,status:'confirmed',eligibleForConfirmation:false},canSubmit:false}}/>);
  expect(html).toContain('本人の勤務全体の申告がありません');expect(html).toContain('対応は担当者に確認してください');
  expect(html).not.toContain('下の勤務区間の申告で');expect(html).toContain('以前の確認済み版（履歴）');
 });
});

describe('work declared outside observed visits before independent confirmation',()=>{
 const declaration:VisitDutyVisibleRecord={...current,intervals:[
  {kind:'work',category:'preparation',startSecond:31800,endSecond:32400},
  ...current.intervals,
  {kind:'break',category:'break',startSecond:36000,endSecond:36300},
  {kind:'work',category:'internal',startSecond:36300,endSecond:36901},
  {kind:'work',category:'travel',startSecond:36901,endSecond:37800},
 ]};
 const view={workerLabel:'合成職員',source,current:declaration,canConfirm:true,canReturn:true};
 function reviewHtml(task:typeof view){
  return render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[
   {key:'synthetic',view:task,review:async()=> 'confirmed'},
  ]}/>);
 }
 const label='提供時間帯以外の申告勤務（独立確認前）';
 it('keeps categories and seconds, omits breaks and introduces no new review exception',()=>{
  const html=reviewHtml(view);
  expect(html).toContain(label);
  expect(html).toContain('提供時間帯以外の申告合計：0時間35分');
  expect(html).toContain('準備：0時間10分');
  expect(html).toContain('内勤：0時間10分1秒');
  expect(html).toContain('業務としての移動：0時間14分59秒');
  expect(html).toContain('08:50:00〜09:00:00（日本時間） 準備');
  expect(html).toContain('10:05:00〜10:15:01（日本時間） 内勤');
  expect(html).toContain('10:15:01〜10:30:00（日本時間） 業務としての移動');
  expect(html).not.toContain('10:00:00〜10:05:00（日本時間）');
  expect(html).not.toContain('確認事項のある申告');
  expect(html).toContain('この申告を独立確認');
 });
 it('combines the same category on either side of overlapping visits without swallowing the break',()=>{
  const html=reviewHtml({...view,current:{...declaration,intervals:[
   {kind:'work',category:'internal',startSecond:31800,endSecond:36000},
   ...declaration.intervals.slice(2),
  ]}});
  expect(html).toContain('提供時間帯以外の申告合計：0時間35分');
  expect(html).toContain('内勤：0時間20分1秒');
  expect(html).toContain('業務としての移動：0時間14分59秒');
  expect(html).not.toContain('内勤：0時間10分');
 });
 it('withholds the breakdown without a coherent confirmable pending observation or positive difference',()=>{
  for(const task of [
   {...view,current}, {...view,canConfirm:false},
   {...view,source:{...source,intervals:[]}},
   {...view,source:{...source,status:'partial' as const}},
   {...view,current:{...declaration,status:'stale' as const}},
   {...view,current:{...declaration,status:'returned' as const}},
   {...view,current:{...declaration,status:'confirmed' as const}},
   {...view,current:{...declaration,eligibleForConfirmation:false}},
   {...view,current:{...declaration,reviewReason:'incomplete' as const}},
   {...view,current:{...declaration,complete:false}},
   {...view,current:{...declaration,intervals:declaration.intervals.slice(2)}},
  ]){
   const html=reviewHtml(task);
   expect(html).not.toContain(label);
   expect(html).not.toContain('提供時間帯以外の申告合計');
  }
 });
});
