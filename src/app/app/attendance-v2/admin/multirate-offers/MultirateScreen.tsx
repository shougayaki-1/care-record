'use client';
import {useActionState} from 'react';
import {AppButton,AppTextField,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Box,Stack,Typography} from '@/components/ui/mui';
import type {MultirateActionOutcome,MultirateView,MonthlyVisitBasis} from '@/features/attendance-v2/multirate/multirateReader';
import type {VisitReview} from '@/features/attendance-v2/multirate/visitReview';
const labels={
 'attested-material':'独立確認資料の数量・金額', 'native-interval':'確定実働の区間と確認資料',
 'native-visit-claim':'確認済み訪問の経済項目', 'native-duty-occurrence':'確定勤務単位と確認資料',
};
const money=(x:{numerator:string;denominator:string})=>x.denominator==='1'?`${x.numerator.replace(/\B(?=(?:\d{3})+(?!\d))/gu,',')} 円`:`${x.numerator} / ${x.denominator} 円（原精度）`;
type Visits = Readonly<{ casePath:string; review:VisitReview|null; selected:boolean; monthly?:MonthlyVisitBasis|null }>;
const visitHolds = {
 'source-version':'確定した勤怠の出典と現在の資料が一致しません。',
 'source-selection':'現在の内部算定元を確認できません。',
 policy:'訪問手当の適用規程と単価を確認できません。',
 quantity:'個別に確認した訪問件数と明細の件数が一致しません。',
};
function visitHref(casePath:string, after:string|null, claimId?:string) {
 const search = new URLSearchParams();
 if (after) search.set('after', after);
 if (claimId) search.set('visit', claimId);
 return casePath + '/multirate' + (search.size ? '?' + search.toString() : '') + '#visit-review';
}

function VisitReviewPanel({visits,lines}:Readonly<{visits:Visits;lines:MultirateView['lines']}>) {
 const {casePath,review,selected,monthly}=visits;
 const check=review?.comparison;
 const line=check?lines[check.index]:null;
 const nextIndex=check&&review?review.choices.findIndex(choice=>choice.index===check.index)+1:0;
 const next=review?.choices[nextIndex];
 return <PageSection component="section"><Stack id="visit-review" tabIndex={-1} spacing={1} sx={{overflowWrap:'anywhere'}}>
  <Typography component="h2" variant="h6">訪問手当の照合</Typography>
  <Typography variant="body2">変動項目の一覧を20件ずつ照合します。受付が一致した訪問だけを選べます。個別候補を支給額に重ねて加算しません。</Typography>
  {monthly?<Stack spacing={0.5}>
   <Typography component="h3" variant="subtitle1">割増基礎に含める月額</Typography>
   <Typography>訪問手当 {monthly.visits} 件　{money(monthly.visitIncluded)}</Typography>
   <Typography>その他の算入額　{money(monthly.otherIncluded)}</Typography>
   <Typography fontWeight="bold">算入額の合計　{money(monthly.included)}</Typography>
   <Typography>除外する賃金　{money(monthly.excluded)}</Typography>
   <Typography>別精算の経費　{money(monthly.expenses)}</Typography>
   <Typography variant="body2">勤務月の全訪問と承認済みの資料を照合しました。算入額は円処理前の内訳です。時間単価への換算や支給は行いません。</Typography>
  </Stack>:monthly===null?<Alert severity="warning" role="status">月全体の照合を保留しました。訪問の承認状況と適用単価、閲覧権限を確認してください。</Alert>
   :null}
  {review&&check?.status==='ready'&&line?<Stack spacing={1}>
   <Typography component="h3" variant="subtitle1">{line.date}　{line.label}（明細 {check.index+1}）</Typography>
   <Typography>複数単価の明細　1件 × {line.rateYen} 円 ＝ {money(line.exactYen)}</Typography>
   <Typography>個別候補　1件 × {check.rateYen} 円 ＝ {money(check.amount)}</Typography>
   <Alert severity={check.agrees?'info':'warning'} role="status">
    {check.agrees?'この訪問の数量・単価・金額が一致しています。':'単価または金額に差があります。両方の適用規程と根拠を確認してください。'}
   </Alert>
   <AppButton variant="outlined" intent="secondary" href={casePath+'/allocation-values/'+check.claimId+(review.after?'?returnAfter='+review.after:'')}>個別候補の根拠へ</AppButton>
   <AppButton variant="text" intent="secondary" href={'#visit-line-'+check.index}>この明細に戻る</AppButton>
  </Stack>:check?.status==='held'?<Alert severity="warning" role="status">明細 {check.index+1} の照合を保留しています。{visitHolds[check.reason]}</Alert>
   :selected||!review?<Alert severity="warning" role="status">現在の資料で個別候補を照合できません。複数単価の支給額候補はそのまま確認できます。</Alert>
   :!review.choices.length?<Typography role="status">この範囲に照合できる訪問はありません。</Typography>:null}
  {review&&monthly===undefined&&<AppButton intent="secondary" variant="outlined"
   sx={{minWidth:0,px:1,whiteSpace:'normal',overflowWrap:'anywhere'}}
   href={casePath+'/multirate?coverage=month#visit-review'}>月全体の算入額を照合</AppButton>}
  {next&&review&&<AppButton variant="outlined" intent="secondary" href={visitHref(casePath,review.after,next.claimId)}>
   {check?'次の訪問を照合':'先頭の訪問を照合'}
  </AppButton>}
  {review?.next&&<AppButton variant="outlined" intent="secondary" href={visitHref(casePath,review.next)}>次の範囲を確認</AppButton>}
  {(!review||review.after||selected)&&<AppButton variant="text" intent="secondary" href={visitHref(casePath,null)}>最初の範囲に戻る</AppButton>}
 </Stack></PageSection>;
}
export function MultirateScreen({view,periodFrom,periodUntil,stage,action,closeVersion,masterReference,sourceReference,visits}:Readonly<{
 view:MultirateView;periodFrom:string;periodUntil:string;stage?:'propose'|'confirm';action?:(form:FormData)=>Promise<MultirateActionOutcome>;closeVersion?:number;masterReference?:string;sourceReference?:string;
 visits?:Visits;
}>){
 const [outcome,submit,pending]=useActionState<MultirateActionOutcome|null,FormData>(async(previous,form)=>{if(previous)return previous;try{return action?await action(form):{status:'held'};}catch{return {status:'unknown'};}},null);
 return <PageLayout><PageBody maxWidth={900}><PageHeader title={stage?'複数単価の根拠確認':'複数単価の支給額候補'} description={`${periodFrom} から ${periodUntil} の前日まで（日本時間）`}/>
  <Stack spacing={2}><Alert severity="info">給与の確定・出力・支払ではありません。規程と法定不足の検査は別工程です。確認資料による数量と、ネイティブで照合した数量を区別しています。</Alert>
   <PageSection component="section"><Stack spacing={1}>
    <Typography component="h2" variant="h6">控除前総額（原精度）：{money(view.exactGross)}</Typography>
    <Typography>経費（総額とは別）：{money(view.exactExpenses)}</Typography>
    <Typography>月総額の円処理：{view.finalYen===null?'保留（原額のみ）':money({numerator:view.finalYen,denominator:'1'})}／{view.roundingMode==='none'?'無丸め':'独立確認済み終端切り上げ'}</Typography>
    {closeVersion!==undefined&&<Typography variant="body2">勤怠締め版 {closeVersion}・支給マスター照合 {masterReference}・算定元照合 {sourceReference}</Typography>}
   </Stack></PageSection>
   {!stage&&visits&&<VisitReviewPanel visits={visits} lines={view.lines}/>}
   {view.lines.map((line,index)=>{
    const choice=!stage&&visits?.review?.choices.find(item=>item.index===index);
    return <PageSection component="section" key={line.factReference}><Stack id={choice?'visit-line-'+index:undefined} tabIndex={choice?-1:undefined} spacing={0.5}>
    <Typography component="h3" variant="subtitle1">{choice?`明細 ${index+1}　`:''}{line.label}：{money(line.exactYen)}{line.selected?'':'（重複のため未採用）'}</Typography>
    <Typography>{line.sourceKind==='supplied'?'外部資料の確認額':`数量 ${line.quantity??'未確認'}（${line.unit==='hour'?'秒':line.unit==='visit'?'件':line.unit}）・単価 ${line.rateYen??'未確認'} 円`}</Typography>
    <Typography variant="body2">{line.date}・{labels[line.sourceOrigin]}{line.quantityOrigin===null?'（勤怠締めとの照合は候補閲覧時）':''}</Typography>
    <Box component="details"><Box component="summary">明細の根拠・適用版</Box><Typography variant="body2">出典照合 {line.sourceReference}／明細照合 {line.factReference}{line.closeReference?`／確定日照合 ${line.closeReference}`:''}</Typography>
     <Typography variant="body2">{line.ruleReferences.length?`単価版の照合 ${line.ruleReferences.join('・')}／継承階層 ${line.rateLayer}・優先順位 ${line.ratePriority}`:'確認額のため単価式なし'}</Typography>
     <Typography variant="body2">重複判断 {line.decision}</Typography></Box>
    {choice&&visits?.review&&<AppButton variant="outlined" intent="secondary"
     aria-label={`個別候補と照合　明細 ${index+1}　${line.date}　${line.label}`}
     href={visitHref(visits.casePath,visits.review.after,choice.claimId)}>個別候補と照合</AppButton>}
   </Stack></PageSection>;})}
   {view.contractBaselines.length>0&&<PageSection component="section"><Stack spacing={0.5}><Typography component="h2" variant="subtitle1">所定外（契約上の基準と実働）</Typography>
    {view.contractBaselines.map(b=><Typography key={b.date} variant="body2">{b.date}：当初確定版 {b.scheduleVersion}、所定 {b.scheduledSeconds} 秒、実働 {b.workedSeconds} 秒、所定外 {b.contractExcessSeconds} 秒。日法定超 {b.dailyStatutoryExcessSeconds??'未確認'} 秒（所定外とは別）。</Typography>)}
   </Stack></PageSection>}
   {stage&&<PageSection component="section"><Stack spacing={1}><Typography>保護資料・適用版を確認してから、{stage==='propose'?'提案':'別担当者による独立確認'}を記録します。</Typography>
    {outcome?<Alert severity={outcome.status==='proposed'||outcome.status==='confirmed'?'success':'warning'} role="status">{outcome.status==='unknown'?'結果を確認できません。同じ操作は繰り返さず、担当一覧を確認してください。':outcome.status==='held'?'処理を保留しました。現在の権限と資料を再確認してください。':'根拠の確認を記録しました。給与は確定していません。'}</Alert>:
    action?<Box component="form" action={submit} aria-busy={pending}><Stack spacing={1}><AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/><AppButton type="submit" loading={pending}>本人確認して{stage==='propose'?'提案':'独立確認'}</AppButton></Stack></Box>:<Alert severity="info">現行の本人確認を利用できません。</Alert>}
   </Stack></PageSection>}
   <AppButton href={stage?'/app/attendance-v2/admin/multirate-offers':'/app/attendance-v2/admin/ordinary-payroll-candidate'} variant="text">担当一覧へ戻る</AppButton>
  </Stack></PageBody></PageLayout>;
}
