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
});
