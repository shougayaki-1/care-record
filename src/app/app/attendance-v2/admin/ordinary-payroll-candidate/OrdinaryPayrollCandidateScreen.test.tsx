import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { OrdinaryPayrollCandidateList,OrdinaryPayrollCandidateScreen,exactYenText } from './OrdinaryPayrollCandidateScreen';

const amount=(numeratorYen:string,denominator='1')=>({numeratorYen,denominator});
const zero=amount('0');
const periodStart='2027-01-01',periodEndExclusive='2027-02-01';
const base={periodStart,periodEndExclusive,sourceFamily:'legacy-manual' as const,formalPayroll:false as const,hourlyYen:'1600.125',
 workedSeconds:3661,overtimeNightSeconds:61,holidayNightSeconds:0,base:amount('9007199254740993','7'),
 statutory:[
  {category:'ordinary-overtime' as const,seconds:61,requiredBps:2500,proposedBps:2001,required:amount('1000','3'),proposed:amount('100'),creditApplied:amount('5','7'),shortfall:amount('99','7')},
  {category:'over60' as const,seconds:0,requiredBps:5000,proposedBps:5000,required:zero,proposed:zero,creditApplied:zero,shortfall:zero},
  {category:'holiday' as const,seconds:0,requiredBps:3500,proposedBps:3500,required:zero,proposed:zero,creditApplied:zero,shortfall:zero},
  {category:'night' as const,seconds:61,requiredBps:2500,proposedBps:0,required:zero,proposed:zero,creditApplied:zero,shortfall:zero},
 ],
 discretionary:[{label:'合成の手当A',amount:amount('123','11'),selected:true,creditApplied:amount('5','7'),
   stackingMode:'max-fixed' as const,comparisonGroup:1,creditCategory:'ordinary-overtime' as const},
  {label:'合成の手当B',amount:amount('67','13'),selected:false,creditApplied:zero,
   stackingMode:'max-fixed' as const,comparisonGroup:1,creditCategory:null}],
 expenses:[{label:'合成の経費',amount:amount('29','3')}],totalStatutoryRequired:amount('1000','3'),totalShortfall:amount('99','7'),
 totalProposedStatutory:amount('100'),selectedAllowanceTotal:amount('123','11'),
 proposedGross:amount('9007199254740993','7'),expenseTotal:amount('29','3')};
const render=(el:React.ReactNode)=>renderToStaticMarkup(<ThemeProvider theme={theme}>{el}</ThemeProvider>);
const fractionalReason='総支給候補に1円未満の端数が残っています';
describe('payroll candidate exact synthetic read-only presentation',()=>{
 it('exact rational strings retain large numerator and explicit divisor without Number conversion',()=>{
  expect(exactYenText(amount('9007199254740993','7'))).toBe('9,007,199,254,740,993 ÷ 7 円（原精度）');
  expect(exactYenText(amount('100000000000000000000000000'))).toBe('100,000,000,000,000,000,000,000,000 円');
  expect(exactYenText(zero)).toBe('0 円');
 });
 it('internal formal-source candidate keeps four statutory categories, proposed/credit/shortfall separate, expense outside wages',()=>{
  const html=render(<OrdinaryPayrollCandidateScreen view={{...base,status:'candidate',sourceKind:'internal',reviewState:'shortfall-held'}}/>);
  for(const text of ['通常の時間外','月60時間超','法定休日','深夜','法定必要額（候補）','設定に基づく割増候補','根拠確認済みの充当候補',
   '不足候補','合成の手当A','合成の手当B','非採用候補','合成の経費','経費を除く','9,007,199,254,740,993 ÷ 7 円','1600.125','給与確定に進めません',
   '1時間1分1秒','0時間1分1秒','法定必要割増率（候補）','確認済み設定割増率','20.01%','0%','時間外と深夜の交差時間',
   '法定休日と深夜の交差時間','この候補の比較群1内で最大金額','根拠で指定された充当先','採用候補の独自手当合計'])expect(html).toContain(text);
  expect(html).not.toContain('外部結果の金額や正式な採用');expect(html).not.toContain('<form');
  expect(html).toContain(fractionalReason);
 });
 it('links every available evidence area by stable section IDs even when the amount is only an external-source comparison',()=>{
  const view={...base,status:'internal-comparison' as const,sourceKind:'external-confirmed' as const,reviewState:'internal-comparison-only' as const};
  const html=render(<OrdinaryPayrollCandidateScreen view={view}/>);
  for(const section of ['candidate-worked','candidate-premiums','candidate-allowances','candidate-total']){
   expect(html).toContain('href="#'+section+'"');
   expect(html).toContain('id="'+section+'"');
  }
  expect(html).toContain('aria-label="支給額候補の根拠内を移動"');
  expect(html).toContain('照合用の内部計算');
  const held=render(<OrdinaryPayrollCandidateScreen view={{status:'held',reason:'actual',periodStart,periodEndExclusive}}/>);
  expect(held).not.toContain('支給額候補の根拠内を移動');
  expect(held).not.toContain('id="candidate-worked"');
 });
 it('keeps an exact internal amount visible while separately holding verification for a fractional total',()=>{
  const view={...base,status:'candidate' as const,sourceKind:'internal' as const,reviewState:'no-shortfall-in-supported-scope' as const};
  for(const proposedGross of [amount('1601','1440'),amount('3202','2880'),amount('9007199254740993','2')]){
   const html=render(<OrdinaryPayrollCandidateScreen view={{...view,proposedGross}} verification={<form/>}/>);
   expect(html).toContain(exactYenText(proposedGross));
   expect(html).toContain(fractionalReason);
   expect(html).toContain('整数円が必要な検証用の確定とCSV出力を保留');
   expect(html).not.toContain('権限');
   expect(html).not.toContain('ページ下部で担当の検証手続き');
   expect(html).not.toContain('<form');
  }
 });
 it('shows the original and the independently verified terminal amount together, including zero',()=>{
  for(const [proposedGross,finalGrossYen,display] of [[amount('41450','3'),13817,'13,817 円'],[zero,0,'0 円']] as const){
   const view={...base,status:'candidate' as const,sourceKind:'internal' as const,reviewState:'no-shortfall-in-supported-scope' as const,
    proposedGross,finalGrossYen};
   const html=render(<OrdinaryPayrollCandidateScreen view={view} verification={<form/>}/>);
   expect(html).toContain(exactYenText(proposedGross));
   expect(html).toContain('確認済み規程を適用した検証額');
   expect(html).toContain(display);
   expect(html).toContain('最後に1回だけ切り上げ');
   expect(html).not.toContain(fractionalReason);
   expect(html).toContain('<form');
   expect(render(<OrdinaryPayrollCandidateScreen view={view}/>)).not.toContain('<form');
  }
 });
 it('keeps whole totals independent of fractional lines, equivalent ratios and separate assignment',()=>{
  for(const proposedGross of [amount('1'),amount('5','5'),amount('0','7')]){
   const workedSeconds=proposedGross.numeratorYen==='0'?0:2;
   const premium=workedSeconds?amount('1','5'):zero;
   const view={...base,status:'candidate' as const,sourceKind:'internal' as const,reviewState:'no-shortfall-in-supported-scope' as const,
    hourlyYen:'1440',workedSeconds,overtimeNightSeconds:0,base:workedSeconds?amount('4','5'):zero,
    statutory:base.statutory.map(s=>({...s,seconds:s.category==='night'?workedSeconds:0,proposedBps:s.requiredBps,
     required:s.category==='night'?premium:zero,proposed:s.category==='night'?premium:zero,creditApplied:zero,shortfall:zero})),
    totalStatutoryRequired:premium,totalShortfall:zero,totalProposedStatutory:premium,
    discretionary:[],selectedAllowanceTotal:zero,proposedGross};
   const html=render(<OrdinaryPayrollCandidateScreen view={view} verification={<form/>}/>);
   expect(html).not.toContain(fractionalReason);
   expect(html).toContain('<form');
   const readOnly=render(<OrdinaryPayrollCandidateScreen view={view}/>);
   expect(readOnly).not.toContain('<form');
   expect(readOnly).not.toContain(fractionalReason);
  }
 });
 it('external selected contractual source remains internal comparison only',()=>{
  const html=render(<OrdinaryPayrollCandidateScreen view={{...base,status:'internal-comparison',sourceKind:'external-confirmed',sourceFamily:'visit-included',reviewState:'internal-comparison-only'}}/>);
  expect(html).toContain('正式な算定元は外部確認済み');
  expect(html).toContain('訪問日の確定を含む締め');
  expect(html).toContain('外部結果の金額や正式な採用・支払を示しません');
  expect(html).not.toContain('正式な算定元に内部算定を選択');
  expect(html).not.toContain(fractionalReason);
  expect(html).not.toContain('<form');
 });
 it('all held reasons expose no numeric fallback or wage/expense candidates',()=>{
  for(const reason of ['source','master','value','actual','rule','scope','boundary','rounding','basis','credit','eligibility','overlap','versions'] as const){
   const html=render(<OrdinaryPayrollCandidateScreen view={{status:'held',reason,periodStart,periodEndExclusive}}/>);
   expect(html).toContain('支給額算定を保留しています');expect(html).toContain('0円として表示しません');
   expect(html).not.toContain('基本給候補');expect(html).not.toContain('控除前総支給候補');expect(html).not.toContain('算定対象時間');
   expect(html).not.toContain('確認済み設定割増率');expect(html).not.toContain('<form');
   expect(html).not.toContain(fractionalReason);
  }
 });
 it('read-only list and empty state expose only authorized card, not a default wage',()=>{
  const html=render(<OrdinaryPayrollCandidateList cases={[{caseId:'a0000000-0000-4000-8000-000000000001',workerLabel:'合成職員',periodStart,periodEndExclusive}]}/>);
  expect(html).toContain('/app/attendance-v2/admin/ordinary-payroll-candidate/a0000000-0000-4000-8000-000000000001');
  expect(html).toContain('外部算定元を選択した契約');expect(html).not.toContain('<form');
  expect(render(<OrdinaryPayrollCandidateList cases={[]}/>)).toContain('未算定を0円とはみなしません');
 });
});

it('keeps display, payroll and export precision independent for the same seconds',()=>{
 const view={...base,status:'candidate' as const,sourceKind:'internal' as const,
  reviewState:'no-shortfall-in-supported-scope' as const,proposedGross:amount('85557','5'),finalGrossYen:17112};
 const html=render(<OrdinaryPayrollCandidateScreen view={view}/>);
 for(const value of ['1時間1分1秒','3,661 秒','秒が残るため保留','小数2桁で表せないため保留',
  '85,557 ÷ 5 円（原精度）','17,112 円','検証用CSVでは再度丸めません'])expect(html).toContain(value);
 const divisible=render(<OrdinaryPayrollCandidateScreen view={{...view,workedSeconds:36000}}/>);
 for(const value of ['36,000 秒','600 分','10.00 時間'])expect(divisible).toContain(value);
 const held=render(<OrdinaryPayrollCandidateScreen view={{status:'held',reason:'actual',periodStart,periodEndExclusive}}/>);
 expect(held).not.toContain('外部出力例');
});
