import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,DateTimeField,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {RULE_HISTORY_PATH,parseHistoryQuery,parsePositive,readRuleHistoryScopes,readRuleHistoryList,readRuleHistoryVersion,type HistoryQuery,type RuleHistoryDetail} from './ruleHistoryWeb';
import {ruleHistoryPorts} from './ruleHistoryPorts';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const fmt=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
const weekdays=['日','月','火','水','木','金','土'];
const fields:Readonly<Record<string,string>>={regime:'勤務時間制度',weekStartsOn:'週の起算日',dailyLimitSeconds:'1日の基準時間',
 weeklyLimitSeconds:'1週の基準時間',special44Applicable:'特例の適用根拠',nightWindow:'深夜時間帯',monthlyOvertimePeriod:'月の時間外集計起算日',
 crossWeekAllocation:'週をまたぐ配分',payrollBoundaryAllocation:'給与期間境界の配分'};
const layers={staff:'職員個別',group:'所属グループ',workplace:'事業所',organization:'組織'};
function listLink(q:HistoryQuery,after:number|null=null){
 const s=new URLSearchParams({grant:String(q.grantVersion),from:q.from,until:q.until});
 if(q.asOf!==null)s.set('asOf',q.asOf.slice(0,16));if(after!==null)s.set('after',String(after));return RULE_HISTORY_PATH+'?'+s;
}
function Detail({v}:Readonly<{v:RuleHistoryDetail}>){
 const s=v.summary;
 return <>
 <PageSection><Stack spacing={1}>
  <Typography component="h2" variant="h6">{v.workerLabel}／{v.officeLabel}</Typography>
  <Typography>版：{v.version}　対象期間：{v.effectiveFrom} から {v.effectiveUntil} の前日まで</Typography>
  <Typography>根拠の登録日時　<time dateTime={v.registeredAt}>{fmt.format(new Date(v.registeredAt))}</time></Typography>
  <Typography>提案日時　<time dateTime={v.proposedAt}>{fmt.format(new Date(v.proposedAt))}</time></Typography>
  <Typography>独立確定日時　<time dateTime={v.confirmedAt}>{fmt.format(new Date(v.confirmedAt))}</time></Typography>
  <Alert severity={v.current?'success':'info'}>{v.current?'現在の対象期間の採用版です。':v.publishedHead?'確定済みの記録ですが、現在の採用条件を確認できません。':'過去の確定記録です。現在の採用版ではありません。'}</Alert>
  {v.previousVersion!==null&&<Typography variant="body2">前の版：{v.previousVersion}</Typography>}
  <Typography>通常の勤務時間制度／週起算日：{weekdays[s.weekStartsOn]}曜日</Typography>
  <Typography>1日基準：{s.dailyLimitSeconds/3600}時間　週基準：{s.weeklyLimitSeconds/3600}時間</Typography>
  <Typography>深夜時間帯：22時から翌5時　月の時間外集計：毎月{s.monthlyOvertimePeriod.startDay}日から</Typography>
  <Typography>特例根拠：{v.special44Applicable?'確認記録あり':'特例を適用しない'}</Typography>
  <Alert severity="warning">週・給与期間をまたぐ配分は未確定です。この表示は給与計算や支払の確定ではありません。</Alert>
 </Stack></PageSection>
 <PageSection><Stack spacing={1}><Typography component="h2" variant="h6">項目ごとの採用根拠（当時の有効期間）</Typography>
  {Object.entries(v.origins).map(([key,entries])=><Stack key={key} spacing={0.5}>
   <Typography component="h3" variant="subtitle1">{fields[key]}</Typography>
   {entries.map((entry,index)=><Typography variant="body2" key={index}>{layers[entry.layer]}{entry.rank!==null?'（順位 '+entry.rank+'）':''}：{entry.from} から {entry.until} の前日まで</Typography>)}
  </Stack>)}
  <Typography variant="body2" color="text.secondary">保護資料の内容や他の担当者の個人情報は表示しません。</Typography>
 </Stack></PageSection></>;
}
export default async function RuleHistoryPage({searchParams}:Readonly<{searchParams:Promise<Record<string,string|string[]|undefined>>}>){
 if(!ruleHistoryPorts.permitted())notFound();const q=await searchParams;
 const grant=parsePositive(q.grant),requested=parsePositive(q.version);
 let body;
 if(q.version!==undefined){
  if(grant===undefined||requested===undefined)notFound();
  const r=await readRuleHistoryVersion(ruleHistoryPorts,grant,requested);if(!r||!ruleHistoryPorts.permitted())notFound();
  // Only the version read above supplies detail facts. The optional list filters
  // are navigation hints, re-authorized by the list route on the next request.
  const back=parseHistoryQuery(q);
  body=<>
   <Detail v={r.data}/>
   {back&&<AppButton intent="secondary" variant="outlined" href={listLink(back,back.after)}>
    同じ照会条件で規則版一覧に戻る
   </AppButton>}
  </>;
 } else if(q.grant!==undefined) {
  const query=parseHistoryQuery(q);if(!query)notFound();
  const r=await readRuleHistoryList(ruleHistoryPorts,query);if(!r||!ruleHistoryPorts.permitted())notFound();
  const state=r.data.state,historical=query.asOf!==null;
  body=<>
   <PageSection><Stack spacing={1}>
    <Typography component="h2" variant="h6">{r.data.workerLabel}／{r.data.officeLabel}</Typography>
    <Typography>閲覧可能期間：{r.data.scopeFrom} から {r.data.scopeUntil} の前日まで</Typography>
    <form action={RULE_HISTORY_PATH} method="GET">
     <Stack spacing={1}>
      <input type="hidden" name="grant" value={query.grantVersion}/>
      <DateTimeField kind="date" label="対象開始日" name="from" required defaultValue={query.from}
       slotProps={{htmlInput:{min:r.data.scopeFrom,max:r.data.scopeUntil}}}/>
      <DateTimeField kind="date" label="対象終了日（前日まで）" name="until" required defaultValue={query.until}
       slotProps={{htmlInput:{min:r.data.scopeFrom,max:r.data.scopeUntil}}}/>
      <DateTimeField kind="datetime-local" label="確認記録の対象日時" name="asOf"
       helperText="当時の確認記録を調べる日時（日本時間・任意）" defaultValue={typeof q.asOf==='string'?q.asOf:''}/>
      <AppButton type="submit" intent="secondary" variant="outlined">対象期間の版を確認する</AppButton>
     </Stack>
    </form>
    <Alert severity={state==='applied'?'success':state==='held'?'warning':'info'}>{historical?'選択日時に確定済みだった版：':'現在の対象期間の採用状態：'}
     {state==='applied'?'確定した版があります。':state==='unconfigured'?'対象期間に確定済みの版がありません。':'単一の採用版を確認できません。'}
    </Alert>
    {historical&&r.data.asOf&&<Typography>確認記録の対象日時：{fmt.format(new Date(r.data.asOf))}</Typography>}
    {historical&&<AppButton intent="secondary" variant="outlined" href={listLink({...query,asOf:null})}>
     同じ対象期間の現在の採用状態を確認する
    </AppButton>}
   </Stack></PageSection>
   {r.data.versions.map(v=><PageSection key={v.version}><Stack spacing={1}>
    <Typography component="h2" variant="subtitle1">版 {v.version}</Typography>
    <Typography>{v.effectiveFrom} から {v.effectiveUntil} の前日まで</Typography>
    <Typography variant="body2">確定日時：{fmt.format(new Date(v.confirmedAt))}</Typography>
    <Typography>{v.current?'現在の採用版':v.publishedHead?'確定記録・現在の採用要件は未確認':'過去の確定版'}{historical&&v.selectedAtAsOf?'／指定日時の採用候補':''}</Typography>
    <AppButton intent="secondary" variant="outlined" href={listLink(query,query.after)+'&version='+v.version}>版 {v.version} の確認内容を開く</AppButton>
   </Stack></PageSection>)}
   {r.data.next!==null&&<AppButton intent="secondary" variant="outlined" href={listLink(query,r.data.next)}>次の版へ</AppButton>}
   {query.after!==null&&<AppButton intent="secondary" variant="outlined" href={listLink(query)}>最初の版へ</AppButton>}
  </>;
 }else{
  const after=q.after===undefined?null:parsePositive(q.after);if(after===undefined)notFound();
  const r=await readRuleHistoryScopes(ruleHistoryPorts,after);if(!r||!ruleHistoryPorts.permitted())notFound();
  body=<>{!r.data.scopes.length&&<Alert severity="info">表示できる続きの閲覧範囲はありません。</Alert>}
   {r.data.scopes.map(s=><PageSection key={s.grantVersion}><Stack spacing={1}>
    <Typography component="h2" variant="subtitle1">{s.workerLabel}／{s.officeLabel}</Typography>
    <Typography>閲覧可能期間：{s.from} から {s.until} の前日まで</Typography>
    <AppButton intent="secondary" variant="outlined" href={listLink({grantVersion:s.grantVersion,from:s.from,until:s.until,asOf:null,after:null})}>職員の規則版を確認する</AppButton>
   </Stack></PageSection>)}
   {r.data.next!==null&&<AppButton intent="secondary" variant="outlined" href={RULE_HISTORY_PATH+'?after='+r.data.next}>次の閲覧範囲へ</AppButton>}{after!==null&&<AppButton intent="secondary" variant="text" href={RULE_HISTORY_PATH}>最初の閲覧範囲へ</AppButton>}</>;
 }
 if(!ruleHistoryPorts.permitted())notFound();
 return <PageLayout><PageBody maxWidth={820}><PageHeader title="勤務規則版の確認履歴" description="現在の専用閲覧権限の範囲で、確定した規則版と過去の根拠を確認します。"/><Stack spacing={2}>
 {body}<AppButton intent="secondary" variant="outlined" href={RULE_HISTORY_PATH}>閲覧範囲一覧へ戻る</AppButton>
 <AppButton intent="secondary" variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
