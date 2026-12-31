import { createHash } from 'node:crypto';
import { AppButton,PageBody,PageHeader,PageLayout,PageSection } from '@/components/ui';
import { Alert,Box,Stack,Typography } from '@/components/ui/mui';
import { exactPayrollCsvTime } from '@/features/attendance-v2/payroll-export/csvTemplatePreview';
import { finalYenCeilingDescription } from '@/features/attendance-v2/payroll-policy/amountRounding';
import type { OrdinaryPayrollCandidateView } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';

import { ORDINARY_PAYROLL_CANDIDATE_PATH } from './candidateNavigation';
export { ORDINARY_PAYROLL_CANDIDATE_PATH };
// A visual reference for matching a case across the authorized list and
// the confirmation form. It is never a selector or authorization proof.
export function payrollCaseReference(caseId:string) {
 const hash=createHash('sha256').update('attendance-v2/payroll-case/'+caseId).digest('hex').toUpperCase();
 return [hash.slice(0,4),hash.slice(4,8),hash.slice(8,12)].join('-');
}
type Card=Readonly<{caseId:string;workerLabel:string;periodStart:string;periodEndExclusive:string}>;
type Candidate=Exclude<OrdinaryPayrollCandidateView,{status:'held'}>;
type Held=Extract<OrdinaryPayrollCandidateView,{status:'held'}>;
type ExactYen=Candidate['base'];
export const heldReasons={
 source:'対象の給与契約について、正式な算定元や現在の版を確認できません。',
 master:'対象期間に適用する確認済み支給項目マスターが確定していません。',
 value:'現在の単価や金額の確認済み根拠を取得できません。',
 actual:'確認済みの実働・勤怠締め版に必要な根拠を確認できません。',
 rule:'現在の適用規則または算定条件を確認できません。',
 scope:'対象の雇用契約・対象期間・必要な専用閲覧権限の組み合わせを確定できません。',
 boundary:'日・週・給与期間をまたぐ配分の根拠が確定していません。',
 rounding:'許容された終端丸めの規程を確定できません。途中の値を丸めません。',
 basis:'支給項目の基礎算入・除外や適用基礎を確定できません。',
 credit:'法定額への充当の根拠や帰属を確定できません。',
 eligibility:'対象の手当や割増の適用条件を確定できません。',
 overlap:'法定割増や独自手当の重複・併給の扱いを確定できません。',
 versions:'算定根拠の現在版の一致を確認できません。',
} satisfies Record<Held['reason'],string>;
const category:Readonly<Record<Candidate['statutory'][number]['category'],string>>={
 'ordinary-overtime':'通常の時間外（月60時間以下）','over60':'月60時間超','holiday':'法定休日','night':'深夜',
};
/** Exact integer/rational display: no Number, decimal conversion, rounding or
 * arithmetic for the supplied exact amounts. The denominator is never hidden
 * except the exact integer case. */
function groupInteger(s:string){return s.replace(/\B(?=(?:\d{3})+(?!\d))/gu,',');}
export function exactYenText(value:ExactYen){
 return value.denominator==='1'?`${groupInteger(value.numeratorYen)} 円`:
  `${groupInteger(value.numeratorYen)} ÷ ${groupInteger(value.denominator)} 円（原精度）`;
}
function Money({amount}:Readonly<{amount:ExactYen}>){return <>{exactYenText(amount)}</>;}
// Values are bounded integral seconds and basis points from the confirmed
// computation, not guessed from money or rounded for display.
function durationText(seconds:number){
 return `${Math.floor(seconds/3600)}時間${Math.floor(seconds%3600/60)}分${seconds%60}秒`;
}
function rateText(bps:number){
 const whole=Math.floor(bps/100),fraction=bps%100;
 return fraction===0?`${whole}%`:`${whole}.${String(fraction).padStart(2,'0').replace(/0$/u,'')}%`;
}
function TextPair({label,value}:Readonly<{label:string;value:string}>){
 return <><Typography component="dt" color="text.secondary" variant="body2">{label}</Typography><Typography component="dd" sx={{m:0,overflowWrap:'anywhere'}}>{value}</Typography></>;
}
function Period({from,until}:Readonly<{from:string;until:string}>){
 return <Typography variant="body2">勤怠算定の対象期間（日本時間）：{from} から {until} の前日まで</Typography>;
}
function Pair({label,amount}:Readonly<{label:string;amount:ExactYen}>){
 return <><Typography component="dt" color="text.secondary" variant="body2">{label}</Typography><Typography component="dd" sx={{m:0,overflowWrap:'anywhere'}}><Money amount={amount}/></Typography></>;
}
const definitionGrid={m:0,display:'grid',gridTemplateColumns:{xs:'1fr',sm:'auto minmax(0,1fr)'},columnGap:2,rowGap:0.75};
export function OrdinaryPayrollCandidateList({cases,previousCaseId,nextCaseId,verificationLinks}:Readonly<{
 cases:readonly Card[];previousCaseId?:string|null;nextCaseId?:string|null;
 verificationLinks?:React.ReactNode;
}>){
 return <PageLayout><PageBody maxWidth={860}>
  <PageHeader title="通常勤務の支給額候補" description="現在の専用閲覧権限で確認できる給与契約の支給額候補を開きます。"/>
  <Stack spacing={2}>
   <Alert severity="info">給与の確定・出力・支払を行う画面ではありません。外部算定元を選択した契約は、内部候補の比較として区別します。</Alert>
   <AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH+'?periods=1'} variant="outlined">給与期間と保留状況を確認</AppButton>
   {verificationLinks}
   {!cases.length?<Alert severity="info">表示できる対象はありません。未算定を0円とはみなしません。</Alert>:cases.map(c=>
    <PageSection component="section" key={c.caseId} tabIndex={-1} id={'candidate-'+payrollCaseReference(c.caseId)}><Stack spacing={1}>
     <Typography component="h2" variant="subtitle1">{c.workerLabel}</Typography>
     <Typography variant="body2">対象の照合番号 {payrollCaseReference(c.caseId)}</Typography>
     <Period from={c.periodStart} until={c.periodEndExclusive}/>
     <AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+c.caseId} aria-label={'候補と根拠を確認 ' + payrollCaseReference(c.caseId)}>候補と根拠を確認</AppButton>
    </Stack></PageSection>)}
   {(previousCaseId||nextCaseId)&&<Stack component="nav" aria-label="担当一覧のページ移動" spacing={1}>
    {previousCaseId&&<AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH+'?before='+previousCaseId} variant="outlined">前の担当案件</AppButton>}
    {nextCaseId&&<AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH+'?after='+nextCaseId} variant="outlined">次の担当案件</AppButton>}
    {previousCaseId&&<AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH} variant="text" intent="secondary" aria-label="担当一覧の先頭へ戻る">先頭へ戻る</AppButton>}
   </Stack>}
   <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
  </Stack>
 </PageBody></PageLayout>;
}
function PrecisionDetails({view}:Readonly<{view:Candidate}>){
 const minutes=exactPayrollCsvTime(view.workedSeconds,'minutes',0);
 const hours=exactPayrollCsvTime(view.workedSeconds,'hours',2);
 return <details>
  <summary>時間と金額の端数を確認</summary>
  <Stack spacing={1} sx={{mt:1}}>
   <Typography variant="body2">画面は時・分・秒まで表示し、給与計算には日ごとの秒数をそのまま合計して使います。</Typography>
   <Box component="dl" sx={definitionGrid}>
    <TextPair label="算定に使う秒数" value={groupInteger(String(view.workedSeconds))+' 秒'}/>
    <TextPair label="外部出力例（整数分）" value={minutes===null?'秒が残るため保留':minutes+' 分'}/>
    <TextPair label="外部出力例（時間・小数2桁）" value={hours===null?'小数2桁で表せないため保留':hours+' 時間'}/>
   </Box>
   <Typography variant="body2">出力例は時間形式の照合用です。実際の出力では指定された列の精度と確定済みの金額を別々に確認します。</Typography>
   <Typography variant="body2">{view.status==='internal-comparison'
    ? '内部の比較額は原精度のままです。外部の金額には内部の端数処理を適用しません。'
    : view.finalGrossYen===undefined
     ? '金額は原精度のままです。整数円で表せない総額は検証用CSVへの出力を保留します。'
     : '金額は確認済みの月総額に1回だけ端数処理を適用します。検証用CSVでは再度丸めません。'}</Typography>
  </Stack>
 </details>;
}

function Calculated({view}:Readonly<{view:Candidate}>){
 const external=view.status==='internal-comparison';
 return <>
  {external?<Alert severity="warning" role="status">正式な算定元は外部確認済みです。以下の支給額候補と内訳は照合用の内部計算です。候補欄は外部結果の金額や正式な採用・支払を示しません。</Alert>:
   <Alert severity="info">正式な算定元に内部算定を選択した給与契約の候補です。この候補を直接、給与の確定や支払には使用できません。</Alert>}
  <Typography color="text.secondary" variant="body2">締めの実働出典：{view.sourceFamily==='visit-included'?'訪問日の確定を含む締め':'確認済み手入力の締め'}</Typography>
  {view.reviewState==='shortfall-held'&&<Alert severity="warning" role="status">対応範囲に法定必要額に対する不足候補があり、給与確定に進めません。候補金額を給与額として採用しません。</Alert>}
  {view.reviewState==='no-shortfall-in-supported-scope'&&!external&&<Alert severity="info" role="status">現在の対応範囲では不足候補がありません。すべての法的要件や給与の確定を保証する表示ではありません。</Alert>}
  {view.reviewState==='internal-comparison-only'&&<Typography color="text.secondary" variant="body2">内部比較の候補としてのみ確認できます。</Typography>}
  <Stack component="nav" aria-label="支給額候補の根拠内を移動" direction="row" spacing={1} useFlexGap sx={{flexWrap:'wrap'}}>
   <AppButton href="#candidate-worked" variant="text" intent="secondary">実働・基本給</AppButton>
   <AppButton href="#candidate-premiums" variant="text" intent="secondary">法定割増・不足</AppButton>
   <AppButton href="#candidate-allowances" variant="text" intent="secondary">独自手当・充当</AppButton>
   <AppButton href="#candidate-total" variant="text" intent="secondary">控除前候補・経費</AppButton>
  </Stack>
  <PageSection component="section" tabIndex={-1} id="candidate-worked"><Stack spacing={1.5}>
   <Typography component="h2" variant="h6">単一時給と基本給候補</Typography>
   <Box component="dl" sx={definitionGrid}>
    <TextPair label="確認済み時給" value={`${view.hourlyYen} 円 / 時間（原精度）`}/>
    <TextPair label="基本給算定に使用した確認済み実働" value={durationText(view.workedSeconds)}/>
    <Pair label="基本給候補" amount={view.base}/>
   </Box>
   <PrecisionDetails view={view}/>
  </Stack></PageSection>
  <PageSection component="section" tabIndex={-1} id="candidate-premiums"><Stack spacing={2}>
   <Typography component="h2" variant="h6">法定割増の必要額・設定候補・充当・不足</Typography>
   <Typography color="text.secondary" variant="body2">必要額と候補額は別の値です。時間外の2区分は重複しません。深夜は実働の時間帯に基づき時間外・休日と交差するため、4区分の時間を合算して実働時間とはしません。充当は確認根拠に基づく内訳であり、金額にもう一度加算しません。</Typography>
   {view.statutory.map(line=><Box component="section" aria-label={category[line.category]} key={line.category}>
    <Typography component="h3" variant="subtitle1">{category[line.category]}</Typography>
    <Box component="dl" sx={definitionGrid}>
     <TextPair label="算定対象時間" value={durationText(line.seconds)}/>
     <TextPair label="法定必要割増率（候補）" value={rateText(line.requiredBps)}/>
     <TextPair label="確認済み設定割増率" value={rateText(line.proposedBps)}/>
     <Pair label="法定必要額（候補）" amount={line.required}/>
     <Pair label="設定に基づく割増候補" amount={line.proposed}/>
     <Pair label="根拠確認済みの充当候補" amount={line.creditApplied}/>
     <Pair label="不足候補" amount={line.shortfall}/>
    </Box>
   </Box>)}
   <Box component="dl" sx={definitionGrid}>
    <TextPair label="時間外と深夜の交差時間" value={durationText(view.overtimeNightSeconds)}/>
    <TextPair label="法定休日と深夜の交差時間" value={durationText(view.holidayNightSeconds)}/>
    <Pair label="法定必要額の合計（候補）" amount={view.totalStatutoryRequired}/>
    <Pair label="設定に基づく割増候補の合計" amount={view.totalProposedStatutory}/>
    <Pair label="不足候補の合計" amount={view.totalShortfall}/>
   </Box>
  </Stack></PageSection>
  <PageSection component="section" tabIndex={-1} id="candidate-allowances"><Stack spacing={2}>
   <Typography component="h2" variant="h6">独自手当候補と充当の内訳</Typography>
   <Typography color="text.secondary" variant="body2">採用候補かどうかと、法定額への充当は別です。充当分を独自手当に重ねて足しません。</Typography>
   {view.discretionary.length?view.discretionary.map((line,i)=><Box component="section" key={i} aria-label={line.label}>
    <Typography component="h3" variant="subtitle1" sx={{overflowWrap:'anywhere'}}>{line.label}</Typography>
    <Typography color="text.secondary" variant="body2">{line.selected?'設定に基づく採用候補':'設定に基づく非採用候補'}</Typography>
    <Box component="dl" sx={definitionGrid}>
     <TextPair label="確認済み併給条件" value={line.stackingMode==='coexist'?'併給':`この候補の比較群${line.comparisonGroup}内で最大金額`}/>
     <TextPair label="根拠で指定された充当先" value={line.creditCategory===null?'指定なし':category[line.creditCategory]}/>
     <Pair label="項目金額候補" amount={line.amount}/><Pair label="法定額への充当候補" amount={line.creditApplied}/>
    </Box>
   </Box>):<Typography variant="body2">この対応範囲に独自手当候補はありません。</Typography>}
  </Stack></PageSection>
  <PageSection component="section" tabIndex={-1} id="candidate-total"><Stack spacing={2}>
   <Typography component="h2" variant="h6">控除前の支給額候補と別扱いの経費</Typography>
   <Box component="dl" sx={definitionGrid}>
    <Pair label="基本給候補" amount={view.base}/>
    <Pair label="設定に基づく割増候補の合計" amount={view.totalProposedStatutory}/>
    <Pair label="採用候補の独自手当合計" amount={view.selectedAllowanceTotal}/>
    <Pair label="賃金の控除前総支給候補（経費を除く）" amount={view.proposedGross}/>
    {view.status==='candidate'&&view.finalGrossYen!==undefined&&
     <TextPair label="確認済み規程を適用した検証額" value={`${groupInteger(String(view.finalGrossYen))} 円`}/>}
   </Box>
   {view.expenses.length?view.expenses.map((line,i)=><Box component="dl" key={i} sx={definitionGrid}><Pair label={line.label} amount={line.amount}/></Box>):
    <Typography variant="body2">この対応範囲に別扱いの経費候補はありません。</Typography>}
   <Box component="dl" sx={definitionGrid}><Pair label="別扱いの経費候補合計" amount={view.expenseTotal}/></Box>
   <Alert severity="info">{view.status==='candidate'&&view.finalGrossYen!==undefined
    ? finalYenCeilingDescription
    : '端数を丸めず、供給された原精度で表示しています。賃金候補に経費を混ぜず、税・社会保険・控除・支払状況を推測しません。'}</Alert>
  </Stack></PageSection>
 </>;
}
export function OrdinaryPayrollCandidateScreen({view,statementHref,periodProgress,allocationValuesHref,multirateHref,verification,externalVerification,reference,verificationReturn,directoryReturn}:Readonly<{
 view:OrdinaryPayrollCandidateView;statementHref?:string;periodProgress?:string;allocationValuesHref?:string;multirateHref?:string;verification?:React.ReactNode;externalVerification?:React.ReactNode;reference?:string;
 verificationReturn?:string;directoryReturn?:string;
}>){
 // Check only the supplied gross. An individual line may be fractional
 // even when the exact sum is whole. No conversion to floating point.
 const fractionalGross=view.status==='candidate'&&view.finalGrossYen===undefined&&view.proposedGross.denominator!=='1'
   &&BigInt(view.proposedGross.numeratorYen)%BigInt(view.proposedGross.denominator)!==BigInt(0);
 const procedure=view.status==='candidate'&&view.reviewState==='no-shortfall-in-supported-scope'&&!fractionalGross
   ? verification : view.status==='internal-comparison'&&view.reviewState==='internal-comparison-only'?externalVerification:null;
 return <PageLayout><PageBody maxWidth={860}>
  <PageHeader title="通常勤務の支給額候補の根拠" description={procedure
   ? '単一時給、確認済みの契約・支給項目と実働を照合し、ページ下部で担当の検証手続きを確認できます。'
   : '単一時給と確認済みの契約・支給項目・実働の根拠を用いた読み取り専用候補です。'}/>
  <Stack spacing={2}><Period from={view.periodStart} until={view.periodEndExclusive}/>
   {reference&&<Typography variant="body2">対象の照合番号 {reference}</Typography>}
   {statementHref && periodProgress && <Typography role="status" variant="body2">{periodProgress}</Typography>}
   {statementHref&&<AppButton href={statementHref}>給与明細の作成・確認と公開</AppButton>}
   {view.status==='held'?<PageSection component="section"><Stack spacing={1}>
    <Typography component="h2" variant="h6">{statementHref?'単一時給の候補は保留中です':'支給額算定を保留しています'}</Typography>
    <Alert severity="warning" role="status">{heldReasons[view.reason]}未算定の金額を0円として表示しません。</Alert>
    <Typography color="text.secondary" variant="body2">担当の根拠を確認してから、現在の候補を読み直してください。</Typography>
   </Stack></PageSection>:<Calculated view={view}/>}
   {fractionalGross&&<Alert severity="warning" role="status">
    総支給候補に1円未満の端数が残っています。原値を丸めずに表示し、整数円が必要な検証用の確定とCSV出力を保留します。
   </Alert>}
   {allocationValuesHref&&<Stack spacing={1}>
    <Typography variant="body2">確認済みの変動項目を個別に表示します。総額には合算しません。</Typography>
    <AppButton href={allocationValuesHref} variant="outlined">変動項目の候補</AppButton>
   </Stack>}
   {multirateHref&&<Stack spacing={1}>
    <Typography variant="body2">確認済みの複数単価から計算した候補です。正式給与には使えません。</Typography>
    <AppButton href={multirateHref} variant="outlined">複数単価の候補</AppButton>
   </Stack>}
   {procedure}
   <AppButton href={verificationReturn ?? directoryReturn ?? ORDINARY_PAYROLL_CANDIDATE_PATH} variant="outlined" intent="secondary"
     aria-label={verificationReturn ? '検証の担当一覧へ戻る' : undefined}>
    担当一覧へ戻る
   </AppButton>
  </Stack>
 </PageBody></PageLayout>;
}
