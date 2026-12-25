import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { OrdinaryPayrollCandidateList,OrdinaryPayrollCandidateScreen,exactYenText } from './OrdinaryPayrollCandidateScreen';

const amount=(numeratorYen:string,denominator='1')=>({numeratorYen,denominator});
const zero=amount('0');
const periodStart='2027-01-01',periodEndExclusive='2027-02-01';
const base={periodStart,periodEndExclusive,sourceFamily:'legacy-manual' as const,formalPayroll:false as const,hourlyYen:'1600.125',base:amount('9007199254740993','7'),
 statutory:[
  {category:'ordinary-overtime' as const,required:amount('1000','3'),proposed:amount('100'),creditApplied:amount('5','7'),shortfall:amount('99','7')},
  {category:'over60' as const,required:zero,proposed:zero,creditApplied:zero,shortfall:zero},
  {category:'holiday' as const,required:zero,proposed:zero,creditApplied:zero,shortfall:zero},
  {category:'night' as const,required:zero,proposed:zero,creditApplied:zero,shortfall:zero},
 ],
 discretionary:[{label:'合成の手当A',amount:amount('123','11'),selected:true,creditApplied:amount('5','7')},
  {label:'合成の手当B',amount:amount('67','13'),selected:false,creditApplied:zero}],
 expenses:[{label:'合成の経費',amount:amount('29','3')}],totalStatutoryRequired:amount('1000','3'),totalShortfall:amount('99','7'),
 proposedGross:amount('9007199254740993','7'),expenseTotal:amount('29','3')};
const render=(el:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{el}</ThemeProvider>);
describe('payroll candidate exact synthetic read-only presentation',()=>{
 it('exact rational strings retain large numerator and explicit divisor without Number conversion',()=>{
  expect(exactYenText(amount('9007199254740993','7'))).toBe('9,007,199,254,740,993 ÷ 7 円（原精度）');
  expect(exactYenText(amount('100000000000000000000000000'))).toBe('100,000,000,000,000,000,000,000,000 円');
  expect(exactYenText(zero)).toBe('0 円');
 });
 it('internal formal-source candidate keeps four statutory categories, proposed/credit/shortfall separate, expense outside wages',()=>{
  const html=render(<OrdinaryPayrollCandidateScreen view={{...base,status:'candidate',sourceKind:'internal',reviewState:'shortfall-held'}}/>);
  for(const text of ['通常の時間外','月60時間超','法定休日','深夜','法定必要額（候補）','設定に基づく割増候補','根拠確認済みの充当候補',
   '不足候補','合成の手当A','合成の手当B','非採用候補','合成の経費','経費を除く','9,007,199,254,740,993 ÷ 7 円','1600.125','給与確定に進めません'])expect(html).toContain(text);
  expect(html).not.toContain('外部結果の金額や正式な採用');expect(html).not.toContain('<form');
 });
 it('external selected contractual source remains internal comparison only',()=>{
  const html=render(<OrdinaryPayrollCandidateScreen view={{...base,status:'internal-comparison',sourceKind:'external-confirmed',sourceFamily:'visit-included',reviewState:'internal-comparison-only'}}/>);
  expect(html).toContain('正式な算定元は外部確認済み');
  expect(html).toContain('訪問日の確定を含む締め');
  expect(html).toContain('外部結果の金額や正式な採用・支払を示しません');
  expect(html).not.toContain('正式な算定元に内部算定を選択');
  expect(html).not.toContain('<form');
 });
 it('all held reasons expose no numeric fallback or wage/expense candidates',()=>{
  for(const reason of ['source','master','value','actual','rule','scope','boundary','rounding','basis','credit','eligibility','overlap','versions'] as const){
   const html=render(<OrdinaryPayrollCandidateScreen view={{status:'held',reason,periodStart,periodEndExclusive}}/>);
   expect(html).toContain('支給額算定を保留しています');expect(html).toContain('0円として表示しません');
   expect(html).not.toContain('基本給候補');expect(html).not.toContain('控除前総支給候補');expect(html).not.toContain('<form');
  }
 });
 it('read-only list and empty state expose only authorized card, not a default wage',()=>{
  const html=render(<OrdinaryPayrollCandidateList cases={[{caseId:'a0000000-0000-4000-8000-000000000001',workerLabel:'合成職員',periodStart,periodEndExclusive}]}/>);
  expect(html).toContain('/app/attendance-v2/admin/ordinary-payroll-candidate/a0000000-0000-4000-8000-000000000001');
  expect(html).toContain('外部算定元を選択した契約');expect(html).not.toContain('<form');
  expect(render(<OrdinaryPayrollCandidateList cases={[]}/>)).toContain('未算定を0円とはみなしません');
 });
});
