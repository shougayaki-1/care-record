import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ThemeProvider} from '@/components/ui/mui';
import theme from '@/theme';
import {OrdinaryCalculationList,OrdinaryCalculationScreen} from './OrdinaryCalculationScreen';

const periodStart='2027-01-01',periodEndExclusive='2027-02-01';
const id='a0000000-0000-4000-8000-000000000001';
const at=Date.parse('2027-01-01T13:00:00Z')/1000;
const empty={seconds:0,intervals:[]};
const interval=(startSecond:number,seconds:number)=>({seconds,intervals:[{startSecond,endSecond:startSecond+seconds}]});
function render(el:React.ReactNode){return renderToStaticMarkup(<ThemeProvider theme={theme}>{el}</ThemeProvider>);}

describe('formal ordinary calculation read-only synthetic presentation',()=>{
 it('exact admitted list routes to the actual current sealed case and separate attendance root',()=>{
  const rendered=render(<OrdinaryCalculationList cases={[{caseId:id,workerLabel:'合成職員',periodStart,periodEndExclusive}]}/>);
  expect(rendered).toContain('/app/attendance-v2/admin/ordinary-calculation/'+id);
  expect(rendered).toContain('合成職員');expect(rendered).toContain('勤怠・給与に戻る');
  expect(rendered).toContain('仮条件による試算とも別');
  expect(rendered).not.toContain('<form');expect(rendered).not.toContain('type="submit"');
 });
 it('held reasons never present a partial, zero, formal payroll or action result',()=>{
  for(const reason of ['actual','coverage','external','rule','calendar','schedule','boundary','period','versions'] as const){
   const html=render(<OrdinaryCalculationScreen view={{status:'held',reason,periodStart,periodEndExclusive}}/>);
   expect(html).toContain('算定を保留しています');
   expect(html).toContain('0時間として表示しません');
   expect(html).not.toContain('data-measure=');
   expect(html).not.toContain('時間外の内訳');
   expect(html).not.toContain('<form');
  }
 });
 it('actual candidate shows nine supplied measures in independent groups with second precision and exact JST dates',()=>{
  const work=interval(at,3601);
  const rendered=render(<OrdinaryCalculationScreen view={{
   status:'candidate',periodStart,periodEndExclusive,worked:work,
   daily:interval(at+1800,1801),additionalWeekly:empty,ordinaryOvertime:interval(at+1800,1801),
   statutoryHoliday:empty,night:work,overtimeNight:interval(at+1800,1801),holidayNight:empty,monthlyOver60:empty,formalPayroll:false,
  }}/>);
  for(const key of ['worked','daily','additionalWeekly','ordinaryOvertime','statutoryHoliday','night','overtimeNight','holidayNight','monthlyOver60'])
   expect(rendered).toContain('data-measure="'+key+'"');
  expect(rendered).toContain('1時間0分1秒');
  expect(rendered).toContain('3,601 秒');
  expect(rendered).toContain('2027/01/01 22:00:00');
  expect(rendered).toContain('2027/01/01 23:00:01');
  expect(rendered).toContain('区分の時間をすべて足すことはできません');
  expect(rendered).toContain('日次超過を除いた追加週次超過');
  expect(rendered).toContain('確認済みの範囲に該当する区間はありません');
  expect(rendered).not.toContain('<form');
 });
 it('shows adjacent weekly and daily spans in JST order without adding the union or night again',()=>{
  const work=interval(at,3601);
  const html=render(<OrdinaryCalculationScreen view={{
   status:'candidate',periodStart,periodEndExclusive,worked:work,
   daily:interval(at+1800,1801),additionalWeekly:interval(at,1800),ordinaryOvertime:work,
   statutoryHoliday:empty,night:work,overtimeNight:work,holidayNight:empty,monthlyOver60:empty,formalPayroll:false,
  }}/>);
  const timeline=html.split('時間外の内訳を時刻順に確認')[1].split('</details>')[0];
  expect(timeline).toContain('日本時間・2区間');
  expect(timeline.match(/<li[ >]/g)).toHaveLength(2);
  expect(timeline).toMatch(/追加週次超過（0時間30分0秒）.*22:00:00.*22:30:00.*日次超過（0時間30分1秒）.*22:30:00.*23:00:01/);
 });
 it('empty authorized list wording is not proof of explicit zero',()=>{
  const html=render(<OrdinaryCalculationList cases={[]}/>);
  expect(html).toContain('現在表示できる対象はありません');
  expect(html).toContain('0時間とみなしません');
 });
});
