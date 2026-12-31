'use client';

import { useAttendanceMenu } from '../AttendanceMenuBoundary';
import { useEffect,useId,useRef,useState } from 'react';
import { AppButton,AppDialog,AppTextField,DateTimeField,PageBody,PageHeader,PageLayout,PageSection,SectionCard } from '@/components/ui';
import { Alert,Box,Checkbox,FormControlLabel,MenuItem,Stack,Typography } from '@/components/ui/mui';
import { contiguousDuty,internalQuantityMatches,formatVisitDutyClock,maxVisitDutyIntervals,parseVisitDutyClock,visitDutyCategoryLabels,
 extensionReason,visitDutyDeclaration,visitDutyReasonLabels,visitDutySourceCovered,visitDutyStatusLabels,visitDutyCategory,visitDutySpan,
 type VisitDutySpan,type VisitDutyCategory,type VisitDutyDeclaration,type VisitDutyInterval,type VisitDutyReviewReason,type VisitDutyReviewCommand,type VisitDutySubmitCommand } from './visitDutyContract';
import type { VisitDutyOutcome,VisitDutyVisibleRecord,VisitDutyVisibleSource } from './visitDutyWeb';
import { formatVerifiedSeconds } from '../self-actuals/selfVerifiedActuals';
import { initialDutyFromRecords,visitDutyConflictDetails,workOutsideVisitSpans } from './visitDutyDifferences';
import { explainVisitDutyExceptions,visitDutyDiscontinuities,type VisitDutyExceptionCode } from './visitDutyExceptions';

type Appeal=(input:VisitDutySubmitCommand)=>Promise<boolean>;
type Submit=(input:VisitDutySubmitCommand)=>Promise<VisitDutyOutcome>;
type Review=(input:VisitDutyReviewCommand)=>Promise<VisitDutyOutcome>;
type OwnView=Readonly<{workDate:string;source:VisitDutyVisibleSource;current:VisitDutyVisibleRecord|null;previousConfirmed:VisitDutyVisibleRecord|null;canSubmit:boolean;heldForReseal?:boolean}>;
type ReviewView=Readonly<{workerLabel:string;source:VisitDutyVisibleSource;current:VisitDutyVisibleRecord;canConfirm:boolean;canReturn:boolean}>;
const ownPath='/app/attendance-v2/me/visit-duty',adminPath='/app/attendance-v2/admin/visit-duty';
const resultText:Record<VisitDutyOutcome,string>={
 submitted:'未確認の申告を記録しました。独立確認が必要です。承認済み実働・給与は変わりません。',
 confirmed:'申告を独立確認しました。月締め・給与確定は別の工程です。',
 returned:'申告を差し戻しました。確認済みの実働にはしません。',
 held:'現在は処理できません。申告状態と根拠を確認してください。',
 denied:'この操作は利用できません。',
 changed:'確認中に権限、申告または根拠が変わりました。再送せず状態を確認してください。',
 unknown:'処理結果を確認できません。同じ操作を繰り返さず現在の状態を確認してください。',
};
function safeOutcome(v:unknown,allowed:readonly VisitDutyOutcome[]):VisitDutyOutcome{
 return typeof v==='string'&&allowed.includes(v as VisitDutyOutcome)?v as VisitDutyOutcome:'unknown';
}
function useWarnBeforeUnload(guardExit:boolean){
 useEffect(()=>{
  if(!guardExit)return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
  window.addEventListener('beforeunload',warn);
  return ()=>window.removeEventListener('beforeunload',warn);
 },[guardExit]);
}
function DaySelector({day,path}:Readonly<{day:string;path:string}>){
 const [selectionChanged,setSelectionChanged]=useState(false);
 return <Stack spacing={1}>
  <Stack component="form" method="get" action={path} spacing={1} direction={{xs:'column',sm:'row'}}>
   <AppTextField type="date" name="date" label="勤務日（日本時間）" defaultValue={day}
    onChange={event=>setSelectionChanged(event.target.value!==day)} required slotProps={{inputLabel:{shrink:true}}}/>
   <AppButton type="submit">対象日を開く</AppButton>
  </Stack>
  {selectionChanged&&<Alert severity="info" role="status">
   「対象日を開く」を押すまで、表示と操作の対象は{day}のままです。
  </Alert>}
 </Stack>;
}
function SourceCard({source}:Readonly<{source:VisitDutyVisibleSource}>){
 return <PageSection component="section"><Stack spacing={1.5}>
  <Typography component="h2" variant="h6">提供記録で確認できた時間帯（参考）</Typography>
  <Typography color="text.secondary" variant="body2">提供記録だけでは、移動・内勤・待機・休憩などを含む勤務全体を確定できません。重複する提供時間も足しません。</Typography>
  {source.internal&&<>
   <Typography component="h3" variant="subtitle1">内勤記録の時間帯と申告量</Typography>
   {source.internal.map((r,i)=><Typography key={i}>{formatVisitDutyClock(r.startSecond)}〜{formatVisitDutyClock(r.endSecond)}　{formatVerifiedSeconds(r.declaredSeconds)}</Typography>)}
   {source.internal.some(r=>!internalQuantityMatches(r.endSecond-r.startSecond,r.declaredSeconds))
    ?<Alert severity="warning">内勤の時刻と申告量が異なります。実際の勤務と休憩の内訳を確認してください。申告量と合わない場合は原本の訂正が必要です。</Alert>
    :<Typography variant="body2">提供と内勤が重なる時間は実働に一度だけ含めます。空白は勤務にも休憩にも含めません。</Typography>}
  </>}
  {source.status==='partial'&&<Alert severity="warning">提供記録の根拠に確認できない部分があります。この申告だけで実働を確定できません。</Alert>}
  {source.intervals.length?<Box component="ul" sx={{m:0,pl:2.5}}>
    {source.intervals.map((r,i)=><Typography component="li" key={i}>{formatVisitDutyClock(r.startSecond)}〜{formatVisitDutyClock(r.endSecond)}（日本時間）</Typography>)}
  </Box>:<Typography variant="body2">表示できる提供記録の時間帯はありません。勤務時間0とはみなしません。</Typography>}
 </Stack></PageSection>;
}
const exceptionText:Readonly<Record<VisitDutyExceptionCode,string>>={
 'source-partial':'提供記録の照合に不足があります。担当者に根拠の確認を依頼してください。',
 'not-submitted':'本人の勤務全体の申告がありません。勤務なしとはみなしません。',
 'source-changed':'現在の申告は提供記録の変更前の版です。現在の根拠で確認し直してください。',
 'returned':'差し戻された申告です。差し戻し理由を確認してください。',
 'attestation-incomplete':'本人による全区間の確認が済んでいません。',
 gap:'申告区間の空白があります。勤務・休憩・移動等のどれかは確定していません。',
 overlap:'申告区間が重なっています。重複する時間を実働として足しません。',
 boundary:'勤務の開始・終了や日付境界を確認してください。',
 'source-conflict':'現在の申告と提供記録の時間帯が一致しません。根拠を確認してください。',
 'confirmation-unavailable':'現在の独立確認条件を満たしていません。申告と根拠を見直してください。',
};
function declaredOutsideRows(source:VisitDutyVisibleSource,declaration:VisitDutyDeclaration){
 if(!source.intervals.length||declaration.kind!=='work'||!visitDutySourceCovered(source,declaration))return [];
 return workOutsideVisitSpans(declaration.intervals,source.intervals);
}
function reviewOutsideRows({view,review}:DailyReview['tasks'][number]){
 return review&&view.canConfirm&&view.current.status==='pending'
  &&view.current.eligibleForConfirmation&&view.current.reviewReason===null
  ?declaredOutsideRows(view.source,view.current):[];
}
function DeclaredOutsideVisits({outside}:Readonly<{outside:ReturnType<typeof declaredOutsideRows>}>){
 if(!outside.length)return null;
 const byCategory=new Map<VisitDutyCategory,number>();
 for(const row of outside){
  const seconds=row.endSecond-row.startSecond;
  byCategory.set(row.category,(byCategory.get(row.category)??0)+seconds);
 }
 const total=Array.from(byCategory.values()).reduce((sum,value)=>sum+value,0);
 return <Stack spacing={0.5}>
  <Typography component="h3" variant="subtitle1">提供時間帯以外の申告勤務（独立確認前）</Typography>
  <Typography fontWeight="bold">{'提供時間帯以外の申告合計：'+formatVerifiedSeconds(total)}</Typography>
  <Typography variant="body2" color="text.secondary">休憩を除く申告勤務から、重複を除いた提供時間帯を差し引いています。確定した実働ではありません。</Typography>
  {outside.length>1&&<Box component="ul" aria-label="提供時間帯以外の区分別申告時間" sx={{m:0,pl:2.5}}>
   {Array.from(byCategory,([category,seconds])=><Typography component="li" key={category} variant="body2">
    {visitDutyCategoryLabels[category]+'：'+formatVerifiedSeconds(seconds)}
   </Typography>)}
  </Box>}
  <Box component="ul" sx={{m:0,pl:2.5}}>
   {outside.map(row=><Typography component="li" key={row.startSecond}>
    {formatVisitDutyClock(row.startSecond)}〜{formatVisitDutyClock(row.endSecond)}（日本時間） {visitDutyCategoryLabels[row.category]}
   </Typography>)}
  </Box>
 </Stack>;
}
function ConflictDetails({source,declaration,onEdit}:Readonly<{
 source:VisitDutyVisibleSource;declaration:VisitDutyDeclaration;onEdit?:(index:number)=>void;
}>){
 const details=visitDutyConflictDetails(source,declaration);
 if(!details)return null;
 return <Stack spacing={1}>
  {([
   ['提供記録のうち、申告した勤務に含まれない時間帯',details.outsideWork,'break'],
   ['提供サービスとして申告したうち、提供記録で確認できない時間帯',details.outsideVisits,'service'],
  ] as const).map(([label,spans,category])=>spans.length>0&&<Box key={label}>
   <Typography variant="body2" fontWeight="bold">{label}</Typography>
   <Box component="ul" sx={{m:0,pl:2.5}}>{spans.map(span=><Typography component="li" key={span.startSecond}>
    {formatVisitDutyClock(span.startSecond)}〜{formatVisitDutyClock(span.endSecond)}（日本時間）
   </Typography>)}</Box>
   {onEdit&&declaration.intervals.map((row,index)=>{
    // A missing declaration outside the draft has no row to edit. Never guess a neighbor.
    const relevant=row.category===category;
    if(!relevant||!spans.some(span=>span.startSecond<row.endSecond&&row.startSecond<span.endSecond))return null;
    return <AppButton key={index} type="button" variant="outlined" sx={{mt:1,minHeight:44}}
     onClick={()=>onEdit(index)}>区間 {index+1} の入力に戻る（{intervalLabel(row)}）</AppButton>;
   })}
  </Box>)}
 </Stack>;
}
function ExceptionSummary({source,current,own,canAct}:Readonly<{source:VisitDutyVisibleSource;current:VisitDutyVisibleRecord|null;own:boolean;canAct:boolean}>){
 const exceptions=explainVisitDutyExceptions(source,current);
 if(!exceptions.length)return null;
 return <PageSection component="section"><Stack spacing={1}>
  <Typography component="h2" variant="h6">現在の確認事項</Typography>
  <Typography variant="body2">この日の表示済みの申告と提供記録に限った確認事項です。空白を勤務なし・休憩とみなさず、閲覧しただけで解消しません。</Typography>
  <Box component="ul" sx={{m:0,pl:2.5}}>{exceptions.map(issue=><Box component="li" key={issue.code} sx={{mb:1}}>
   <Typography>{exceptionText[issue.code]}</Typography>
   {issue.code==='source-conflict'&&current&&<ConflictDetails source={source} declaration={current}/>}
   {issue.spans?.length?<Box component="ul" sx={{m:0,pl:2.5}}>{issue.spans.map(span=><Typography component="li" key={span.startSecond+'-'+span.endSecond}>{formatVisitDutyClock(span.startSecond)}〜{formatVisitDutyClock(span.endSecond)}（日本時間）</Typography>)}</Box>:null}
  </Box>)}</Box>
  <Typography variant="body2" color="text.secondary">{own
    ? canAct?'下の勤務区間の申告で、本人が確認できた内容だけを入力してください。':'現在は閲覧のみ可能です。対応は担当者に確認してください。'
    : canAct?'下の現在の申告を確認し、必要に応じて差し戻してください。':'ここから確認事項を解消する操作はできません。'}</Typography>
 </Stack></PageSection>;
}
function RecordCard({record,historical=false}:Readonly<{record:VisitDutyVisibleRecord;historical?:boolean}>){
 return <PageSection component="section"><Stack spacing={1.5}>
  <Typography component="h2" variant="h6">{historical?'以前の確認済み版（履歴）':'現在の申告'}：版 {record.revision}</Typography>
  {historical?<Alert severity="info">以前の確認内容です。現行の承認済み実働や給与額を意味しません。</Alert>:
    <Typography role="status">{visitDutyStatusLabels[record.status]}</Typography>}
  <Typography>{record.kind==='no-work'?'勤務なし（本人の明示申告）':'勤務と休憩の申告'}</Typography>
  <Typography>{record.complete?'本人による全区間確認あり':'未確認区間あり（部分申告）'}</Typography>
  {record.kind==='work'&&(!contiguousDuty(record.intervals)||record.intervals[0]?.startSecond===0||record.intervals.at(-1)?.endSecond===86400)&&<Alert severity="warning">区間の空白、重複、勤務の境界などに確認が必要です。確認済み実働としては扱いません。</Alert>}
  {record.intervals.length>0&&<Box component="ol" sx={{m:0,pl:2.5}}>
   {record.intervals.map((r,i)=><Typography component="li" key={i}>{visitDutyCategoryLabels[r.category]}：{formatVisitDutyClock(r.startSecond)}〜{formatVisitDutyClock(r.endSecond)}</Typography>)}
  </Box>}
  {record.reviewReason&&<Typography color="text.secondary" variant="body2">確認結果の理由：{visitDutyReasonLabels[record.reviewReason]}</Typography>}
 </Stack></PageSection>;
}
// The dialog trigger is removed on send. Focus its replacement once, without
// stealing focus back when an asynchronous response arrives.
function ReceiptHeading({children}:Readonly<{children:React.ReactNode}>){
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus();},[]);
 return <Typography ref={heading} tabIndex={-1} component="h2" variant="h6">{children}</Typography>;
}
type ReviewJump={activate:()=>void;clearFilter:boolean};
function Outcome({value,workDate,admin=false,jump}:Readonly<{jump?:ReviewJump;value:VisitDutyOutcome|'sending';workDate:string;admin?:boolean}>){
 if(value==='sending')return <Typography role="status">確認中です。</Typography>;
 const good=value==='submitted'||value==='confirmed'||value==='returned';
 return <Stack spacing={1.5}><Alert severity={good?'success':'warning'} role={good?'status':'alert'}>{resultText[value]}</Alert>
 <Typography variant="body2">勤務日：{workDate}（日本時間）</Typography>
  {(value==='confirmed'||value==='returned')&&jump&&
   <AppButton type="button" onClick={jump.activate}>
    {jump.clearFilter?'絞り込みを解除して次の申告へ移動':'一覧で次に確認できる申告へ移動'}
   </AppButton>}
 {admin&&<Typography variant="body2" color="text.secondary">
  再読み込みでは、その日に担当できる確認案件を表示します。一覧から消えたことだけでは、処理結果を判断できません。
 </Typography>}
 <AppButton href={(admin?adminPath:ownPath)+'?date='+workDate} variant="outlined">
  {admin?'この日の確認案件を再読み込み':'現在の状態を確認する'}
 </AppButton></Stack>;
}
type Row=Readonly<{key:number;category:VisitDutyCategory;from:string;until:string;reason?:'extension'|'error'|'other'}>;
const changeLabels={extension:'提供時間の延長',error:'提供終了時刻の記録誤り',other:'その他・担当者へ確認'};
function extendedVisit(source:VisitDutyVisibleSource,r:VisitDutyInterval|undefined){
 if(source.status!=='observed'||!r||r.category!=='service'||r.endSecond>=86400)return null;
 const candidates=source.intervals.filter(x=>x.startSecond===r.startSecond);
 if(candidates.length!==1||r.endSecond<=candidates[0].endSecond)return null;
 const originalEnd=candidates[0].endSecond;
 if(source.intervals.some(x=>x!==candidates[0]&&x.startSecond<r.endSecond&&x.endSecond>originalEnd))return null;
 return {startSecond:r.startSecond,endSecond:r.endSecond,originalEnd};
}
const blank:Row={key:0,category:'service',from:'',until:''};
function toRows(rows:readonly VisitDutyInterval[]):Row[]{return rows.map((r,key)=>({key,category:r.category,from:formatVisitDutyClock(r.startSecond),until:formatVisitDutyClock(r.endSecond)}));}
function parseRows(rows:readonly Row[]):VisitDutyInterval[]|null{
 const intervals:VisitDutyInterval[]=[];
 for(const r of rows){
  const startSecond=parseVisitDutyClock(r.from,false),endSecond=parseVisitDutyClock(r.until,true);
  if(startSecond===null||endSecond===null)return null;
  intervals.push({kind:r.category==='break'?'break':'work',category:r.category,startSecond,endSecond});
 }
 return intervals;
}
// Explain only blocked submissions. The schema and contiguousDuty still decide validity.
function explainDraftRows(rows:readonly Row[],complete:boolean,timed:readonly VisitDutyInterval[]|null){
 return rows.map((row,i)=>{
  const from=parseVisitDutyClock(row.from,false),until=parseVisitDutyClock(row.until,true);
  const previous=timed?.[i-1];
  let startError=from===null?'開始時刻を入力してください。':undefined;
  if(previous&&from!==null){
   if(from<previous.startSecond)startError='区間 '+i+' より開始が早くなっています。時刻を確認し、必要なら下のボタンで並べ替えてください。';
   else if(complete&&from!==previous.endSecond){
    startError='区間 '+i+' の終了（'+rows[i-1].until+'）との間に'+(from<previous.endSecond?'重複':'空白')+'があります。実際の区間を確認し、不明なら全区間の確認を外してください。';
   }
  }
  const endError=until===null?'終了時刻を入力してください。翌日の0時なら下の24:00を選んでください。':
   from!==null&&from>=until?'終了は開始（'+row.from+'）より後にしてください。':undefined;
  const categoryError=complete&&row.category==='break'&&(i===0||i===rows.length-1)
   ?'全区間を確認する場合、最初と最後は勤務区間です。実際の分類と前後の勤務を確認し、不明なら全区間の確認を外してください。':undefined;
  return {startError,endError,categoryError};
 });
}
/** A convenience copy must never replace an entered time, manufacture a category,
 * or insert a duplicate/overlapping or out-of-order interval. Unknown other
 * rows are left for the user to finish manually instead of guessing around them. */
function canCopyReference(rows:readonly Row[],key:number,reference:VisitDutySpan){
 const index=rows.findIndex(r=>r.key===key);
 if(index<0||rows[index].category!=='service'||rows[index].from!==''||rows[index].until!==''
   ||!visitDutySpan.safeParse(reference).success)return false;
 return rows.every((r,i)=>{
  if(i===index||(r.from===''&&r.until===''))return true;
  const from=parseVisitDutyClock(r.from,false),until=parseVisitDutyClock(r.until,true);
  return from!==null&&until!==null&&from<until
    &&(i<index?until<=reference.startSecond:reference.endSecond<=from);
 });
}
// Only draft boundaries are used. A gap carries no implied duty category.
function draftGap(parsed:readonly VisitDutyInterval[]|null,index:number){
 if(!parsed||parsed.length>=maxVisitDutyIntervals||index<0||index+1>=parsed.length)return null;
 const start=parsed[index].endSecond,end=parsed[index+1].startSecond;
 return start<end?{from:formatVisitDutyClock(start),until:formatVisitDutyClock(end)}:null;
}
function intervalLabel(r:VisitDutyInterval){
 return visitDutyCategoryLabels[r.category]+'：'+formatVisitDutyClock(r.startSecond)+'〜'+formatVisitDutyClock(r.endSecond);
}
function DraftDiscontinuities({intervals,onEdit}:Readonly<{
 intervals:readonly VisitDutyInterval[];onEdit:(index:number)=>void;
}>){
 const {gap,overlap}=visitDutyDiscontinuities(intervals);
 if(!gap.length&&!overlap.length)return null;
 const issues=[
  ...gap.map(span=>({...span,label:'空白',index:intervals.findIndex(row=>row.startSecond===span.endSecond)})),
  // At the first second of an overlap, the second active row starts the conflict.
  ...overlap.map(span=>({...span,label:'重複',index:intervals.findIndex((row,i)=>
   row.startSecond===span.startSecond&&intervals.slice(0,i).some(prior=>prior.endSecond>span.startSecond))})),
 ].sort((a,b)=>a.startSecond-b.startSecond);
 return <Stack spacing={1}>
  <Typography component="h3" variant="subtitle1">今回の申告区間の空白・重複</Typography>
  <Typography variant="body2">空白を勤務や休憩とみなさず、重複を二重に数えません。不明な部分はそのまま部分申告できます。</Typography>
  {issues.map(({startSecond,endSecond,index,label})=><Stack key={startSecond} spacing={0.5}>
   <Typography>{label}：{formatVisitDutyClock(startSecond)}〜{formatVisitDutyClock(endSecond)}（日本時間）</Typography>
   {index>=0&&<AppButton type="button" variant="outlined" onClick={()=>onEdit(index)}>
    区間 {index+1} の開始に戻る
   </AppButton>}
  </Stack>)}
 </Stack>;
}
function ReturnedPreview({current,rows,draft}:Readonly<{current:VisitDutyVisibleRecord;rows:readonly Row[];draft:VisitDutyDeclaration}>){
 // Original keys survive insertion, removal and sorting. A no-work submission
 // deliberately omits the draft rows still held in case the user switches back.
 const retained=new Set(draft.intervals.map((_,i)=>rows[i].key));
 return <Stack spacing={1}>
  <Typography component="h3" variant="subtitle1">差し戻された版 {current.revision} からの変更</Typography>
  {current.reviewReason&&<Typography variant="body2">差し戻し理由：{visitDutyReasonLabels[current.reviewReason]}</Typography>}
  {current.kind!==draft.kind&&<Typography>{draft.kind==='work'?'勤務なしから区間申告に変更':'区間申告から勤務なしに変更'}</Typography>}
  {draft.intervals.map((interval,i)=>{
   const key=rows[i].key,prior=current.intervals[key];
   const changed=prior&&(interval.startSecond!==prior.startSecond||interval.endSecond!==prior.endSecond||interval.category!==prior.category);
   return <Box key={key}>
    <Typography fontWeight="bold">区間 {i+1}（{!prior?'追加':changed?'変更':'変更なし'}）</Typography>
    {changed&&<Typography variant="body2" color="text.secondary">変更前：{intervalLabel(prior)}</Typography>}
    <Typography>{intervalLabel(interval)}</Typography>
   </Box>;
  })}
  {current.intervals.map((prior,key)=>!retained.has(key)&&
   <Typography key={key}>今回の申告から除外：{intervalLabel(prior)}</Typography>)}
  {current.complete!==draft.complete&&<Typography variant="body2">
   {draft.complete?'部分申告から全区間確認ありに変更':'全区間確認ありから部分申告に変更'}
  </Typography>}
 </Stack>;
}
function SplitIntervalDialog({index,interval,onClose,onSplit}:Readonly<{
 index:number;interval:VisitDutyInterval;onClose:()=>void;onSplit:(second:number,category:VisitDutyCategory)=>void;
}>){
 const id=useId();
 const [time,setTime]=useState(''),[category,setCategory]=useState('');
 const second=parseVisitDutyClock(time,false);
 const inside=second!==null&&interval.startSecond<second&&second<interval.endSecond;
 const choice=visitDutyCategory.safeParse(category);
 return <AppDialog open onClose={onClose} aria-labelledby={id}
  title={<span id={id}>区間 {index+1} を分割</span>}
  actions={<><AppButton variant="outlined" onClick={onClose}>キャンセル</AppButton>
   <AppButton disabled={!inside||!choice.success} onClick={()=>{if(inside&&choice.success)onSplit(second,choice.data);}}>分割を適用</AppButton></>}>
  <Stack spacing={2}>
   <Typography>{intervalLabel(interval)}（日本時間）</Typography>
   <Typography variant="body2">前半は元の分類を保ちます。実際に切り替わった時刻と後半の分類を指定してください。分割すると全区間の確認が解除されます。</Typography>
   <DateTimeField kind="time" label="分割時刻" required value={time} slotProps={{htmlInput:{step:1}}}
    onChange={e=>setTime(e.target.value)} error={!!time&&!inside} helperText="開始より後、終了より前の時刻を入力してください。"/>
   <AppTextField select label="後半の分類" required value={category} onChange={e=>setCategory(e.target.value)}>
    {Object.entries(visitDutyCategoryLabels).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}
   </AppTextField>
  </Stack>
 </AppDialog>;
}
function DutyForm({view,submit,appeal,children}:Readonly<{view:OwnView;submit:Submit;appeal?:Appeal;children:React.ReactNode}>){
 const {current,source,workDate}=view;
 const suggested=!current&&!view.previousConfirmed?initialDutyFromRecords(source):[];
 const initialRows=current?.intervals.length?toRows(current.intervals):suggested.length?toRows(suggested):[blank];
 const [rows,setRows]=useState<Row[]>(initialRows);
 const [undo,setUndo]=useState<{
  operation:'削除'|'分割'|'並べ替え'|'一括転記';before:Row[];after:Row[];index:number;anchor:number;
 }|null>(null);
 const [splitRow,setSplitRow]=useState<Row|null>(null);
 const splitIndex=splitRow?rows.indexOf(splitRow):-1;
 const [kind,setKind]=useState<'work'|'no-work'>(current?.kind??'work');
 const [complete,setComplete]=useState(false),[attempt,setAttempt]=useState(false),[dialog,setDialog]=useState(false);
 const [attested,setAttested]=useState(false),[result,setResult]=useState<VisitDutyOutcome|'sending'|'requested'|null>(null);
 const baseline=initialRows;
 useAttendanceMenu(result===null&&(complete||dialog||kind!==(current?.kind??'work')
  ||rows.length!==baseline.length||rows.some((row,index)=>{
   const original=baseline[index];
   return row.from!==original.from||row.until!==original.until||row.category!==original.category;
  })),result==='sending');
 const id=useId(),next=useRef(rows.length),sent=useRef(false);
 const dirty=complete||kind!==(current?.kind??'work')||rows.length!==initialRows.length||rows.some((row,index)=>{
  const initial=initialRows[index];
  return row.from!==initial.from||row.until!==initial.until||row.category!==initial.category;
 });
 const guardExit=result==='sending'||(result===null&&(dirty||!!splitRow));
 useWarnBeforeUnload(guardExit);
 const [focusTarget,setFocusTarget]=useState<{key:number;field?:'from'|'until'|'category'}|null>(null);
 useEffect(()=>{
  if(focusTarget)document.getElementById(id+'-'+(focusTarget.field??'from')+'-'+focusTarget.key)?.focus();
 },[focusTarget,id]);
 const intervals=kind==='no-work'?[]:parseRows(rows);
 const valid=intervals!==null?visitDutyDeclaration.safeParse({kind,intervals,complete}):null;
 const validComplete=kind==='no-work'||!complete||(intervals!==null&&contiguousDuty(intervals));
 const timed=intervals?.every(row=>row.startSecond<row.endSecond)?intervals:null;
 const outOfOrder=timed?.some((r,i)=>i>0&&timed[i-1].startSecond>r.startSecond);
 const overlap=!outOfOrder&&timed?.some((r,i)=>i>0&&timed[i-1].endSecond>r.startSecond);
 const ordered=outOfOrder||overlap?null:timed;
 const firstStart=parseVisitDutyClock(rows[0].from,false);
 const canPrepend=firstStart!==null&&firstStart>0&&rows.length<maxVisitDutyIntervals;
 const gapGuidance=rows.length===maxVisitDutyIntervals-1
  ?'追加できるのはあと1区間です。この空白を2つに分けるには、2区間分の空きが必要です。'
  :'追加した区間は「この区間を分割」で分けられます。';
 const declaration:VisitDutyDeclaration|null=valid?.success&&validComplete?valid.data:null;
 const errors=!declaration&&kind==='work'?explainDraftRows(rows,complete,timed):[];
 function returnToRow(index:number){
  setDialog(false);setAttested(false);setFocusTarget({key:rows[index].key});
 }
 function preview(){
  setAttempt(true);
  if(!declaration){
   const index=errors.findIndex(e=>e.startError||e.endError||e.categoryError);
   if(index>=0){
    const error=errors[index];
    setFocusTarget({key:rows[index].key,field:error.startError?'from':error.endError?'until':'category'});
   }
   return;
  }
  setAttested(false);setDialog(true);
 }
 const referenceCovered=declaration&&visitDutySourceCovered(source,declaration);
 // Attestation only covers the exact intervals the worker reviewed.
 function editRows(edit:(previous:Row[])=>Row[]){
  setSplitRow(null);
  setUndo(null);
  setRows(edit);
  setComplete(false);
 }
 // Only offer undo against the exact local result. Never restore attestation.
 function replaceIntervals(operation:'削除'|'分割'|'並べ替え'|'一括転記',index:number,after:Row[],anchor:number){
  if(sent.current||kind!=='work')return;
  editRows(previous=>previous===rows?after:previous);
  setUndo({operation,index,before:rows,after,anchor});
  setFocusTarget({key:anchor});
 }
 function restoreIntervals(){
  if(!undo||undo.after!==rows||sent.current||kind!=='work'||dialog||splitRow)return;
  editRows(previous=>previous===undo.after?undo.before:previous);
  setFocusTarget({key:undo.before[undo.index].key});
 }
 function removeRow(index:number){
  const neighbor=rows[index+1]??rows[index-1];
  if(!neighbor)return;
  const key=rows[index].key;
  replaceIntervals('削除',index,rows.filter(row=>row.key!==key),neighbor.key);
 }
 function update(key:number,change:Partial<Omit<Row,'key'>>){editRows(r=>r.map(x=>x.key===key?{...x,reason:undefined,...change}:x));}
 // Original row keys survive inserts and removals. Never refill a cleared prior declaration.
 function acceptsReference(key:number){return key>=(current?.intervals.length??0);}
 function copyReference(key:number,selected:string){
  if(!acceptsReference(key)||kind!=='work'||sent.current||!/^\d+$/u.test(selected))return;
  const reference=source.intervals[Number(selected)];
  if(!reference||!canCopyReference(rows,key,reference))return;
  editRows(previous=>canCopyReference(previous,key,reference)?previous.map(row=>row.key===key?{
   ...row,from:formatVisitDutyClock(reference.startSecond),until:formatVisitDutyClock(reference.endSecond),
  }:row):previous);
  // The copied values are a candidate, never attestation of the whole day.
  setFocusTarget({key});
 }
 const changes=rows.flatMap((r,i)=>{
  const visit=extendedVisit(source,ordered?.[i]);
  return !appeal&&r.reason&&visit?[{...visit,reason:r.reason}]:[];
 });
 const references=source.intervals;
 const canCopyAll=!current&&!view.previousConfirmed&&source.status==='observed'
  &&rows.length===1&&rows[0].category==='service'&&!rows[0].from&&!rows[0].until
  &&references.length>1&&references.length<=maxVisitDutyIntervals
  &&references.every((span,i)=>visitDutySpan.safeParse(span).success
   &&(i===0||references[i-1].endSecond<=span.startSecond));
 function copyAll(){
  if(!canCopyAll||sent.current||kind!=='work')return;
  const copied=references.map((span,i)=>({
   ...blank,key:i===0?rows[0].key:next.current++,
   from:formatVisitDutyClock(span.startSecond),until:formatVisitDutyClock(span.endSecond),
  }));
  replaceIntervals('一括転記',0,copied,copied[0].key);
  setAttempt(false);
 }
 function sortByStart(){
  if(!timed||!outOfOrder||sent.current||kind!=='work')return;
  // Keep row identity and equal-start order. Never trim, merge or infer time.
  const sorted=rows.map((row,i)=>({row,start:timed[i].startSecond}))
   .sort((a,b)=>a.start-b.start).map(item=>item.row);
  const firstMoved=sorted.find((row,i)=>row.key!==rows[i].key);
  if(!firstMoved)return;
  replaceIntervals('並べ替え',rows.indexOf(firstMoved),sorted,firstMoved.key);
  setAttempt(false);
 }
 function splitInterval(second:number,category:VisitDutyCategory){
  const interval=ordered?.[splitIndex];
  if(!splitRow||!interval||sent.current||rows.length>=maxVisitDutyIntervals
    ||second<=interval.startSecond||second>=interval.endSecond)return;
  const key=next.current++,boundary=formatVisitDutyClock(second);
  // Only the exact draft that opened the dialog may receive its split.
  replaceIntervals('分割',splitIndex,[
   ...rows.slice(0,splitIndex),{...splitRow,until:boundary},
   {key,category,from:boundary,until:splitRow.until},...rows.slice(splitIndex+1),
  ],key);
 }
 function insertAt(index:number,value:string){
  const category=visitDutyCategory.safeParse(value);
  // Before the first interval neither boundary is known, even for adjacent work.
  const times=index===0&&canPrepend?{from:'',until:''}:draftGap(ordered,index-1);
  if(!category.success||!times||sent.current||kind!=='work')return;
  const key=next.current++;
  editRows(previous=>{
   if(previous!==rows)return previous;
   return [...previous.slice(0,index),{key,category:category.data,...times},...previous.slice(index)];
  });
  setFocusTarget({key});
 }
 async function send(){
  if(!dialog||!attested||!declaration||sent.current)return;
  sent.current=true;setDialog(false);setResult('sending');
  if(appeal){
   try{setResult(await appeal({...declaration,requestId:globalThis.crypto.randomUUID()})?'requested':'held');}
   catch{setResult('unknown');}
   return;
  }
  try{setResult(safeOutcome(await submit({...declaration,...(changes.length?{extensions:changes}:{}),requestId:globalThis.crypto.randomUUID()}),['submitted','held','changed','denied','unknown']));}
  catch{setResult('unknown');}
 }
 if(result==='requested')return <Alert severity="success">例外申請を送りました。許可後に対象日を開き、内容を確認して提出してください。勤務申告はまだ提出されていません。</Alert>;
 if(result)return <Stack spacing={1.5}>
  <ReceiptHeading>{workDate} の勤務申告の送信状況</ReceiptHeading>
  <Outcome value={result} workDate={workDate}/>
 </Stack>;
 return <>{children}<PageSection component="section"><Stack spacing={2}>
  <Typography component="h2" variant="h6">{current?'新しい申告版を作成':'勤務区間を申告'}</Typography>
  <Typography variant="body2" color="text.secondary">移動や待機も業務だったと本人が確認できる時間だけを勤務にします。私用外出が休憩か不明な場合は空白のまま部分申告とし、推測で埋めません。既存の提供記録を変更する操作ではありません。</Typography>
  <AppTextField select label="申告の種類" value={kind} onChange={e=>{setSplitRow(null);setUndo(null);setKind(e.target.value==='no-work'?'no-work':'work');setComplete(false);}}>
   <MenuItem value="work">勤務・休憩の区間を申告</MenuItem><MenuItem value="no-work">勤務なしと明示して申告</MenuItem>
  </AppTextField>
  {kind==='work'&&<>
   {suggested.length>0&&!dirty&&<Alert severity="info">内勤記録と提供記録から勤務区間を入力しました。実際の勤務と照合してください。</Alert>}
   {source.intervals.length>0&&rows.some(row=>acceptsReference(row.key))&&<Typography variant="body2" color="text.secondary">提供サービスの空欄には、表示済みの参考区間から本人が選んだ時刻だけを転記できます。分類、休憩・移動などの時間や全区間の確認は自動で入力しません。</Typography>}
   {canCopyAll&&<Stack spacing={0.5}>
    <Typography variant="body2">参考区間ごとに提供サービスの行を作ります。訪問の間は空白のままです。</Typography>
    <AppButton type="button" variant="outlined" onClick={copyAll}>参考時刻を全{references.length}件転記</AppButton>
   </Stack>}
   {rows.map((r,i)=>{
    const gap=draftGap(ordered,i);
    const canSplitGap=gap&&ordered&&ordered[i+1].startSecond-ordered[i].endSecond>1;
    const error=attempt?errors[i]:undefined;
    const extended=extendedVisit(source,ordered?.[i]);
    return <SectionCard key={r.key}><Box component="fieldset" sx={{border:0,m:0,p:0,minWidth:0}}>
    <Typography component="legend" variant="subtitle1">区間 {i+1}</Typography>
    <Stack spacing={1.5}>
     <AppTextField select id={id+'-category-'+r.key} error={!!error?.categoryError} helperText={error?.categoryError}
      label={`区間 ${i+1} の分類`} value={r.category} onChange={e=>{
       const category=visitDutyCategory.safeParse(e.target.value);if(category.success)update(r.key,{category:category.data});
     }}>{Object.entries(visitDutyCategoryLabels).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}</AppTextField>
     {acceptsReference(r.key)&&source.intervals.length>0&&r.category==='service'&&r.from===''&&r.until===''&&
       <AppTextField select label={`区間 ${i+1} の参考時刻を転記（任意）`} value=""
         helperText="表示済みの提供時間帯だけが選べます。入力済みの区間との重複、時刻順の矛盾、または未入力側のある区間がある場合は転記できません。"
         onChange={e=>copyReference(r.key,e.target.value)}>
        <MenuItem value="">転記しない</MenuItem>
        {source.intervals.map((reference,index)=><MenuItem key={index} value={String(index)} disabled={!canCopyReference(rows,r.key,reference)}>
         参考 {index+1}：{formatVisitDutyClock(reference.startSecond)}〜{formatVisitDutyClock(reference.endSecond)}（日本時間）
        </MenuItem>)}
       </AppTextField>}
     <Stack spacing={1.5} direction={{xs:'column',sm:'row'}}>
      <DateTimeField id={id+'-from-'+r.key} error={!!error?.startError} helperText={error?.startError}
       kind="time" label={`区間 ${i+1} 開始`} value={r.from} required onChange={e=>update(r.key,{from:e.target.value})} slotProps={{htmlInput:{step:1}}}/>
      <DateTimeField id={id+'-until-'+r.key} error={!!error?.endError} helperText={error?.endError}
       kind="time" label={`区間 ${i+1} 終了`} value={r.until==='24:00:00'?'':r.until} disabled={r.until==='24:00:00'} required={r.until!=='24:00:00'} onChange={e=>update(r.key,{until:e.target.value})} slotProps={{htmlInput:{step:1}}}/>
     </Stack>
     <FormControlLabel control={<Checkbox checked={r.until==='24:00:00'} onChange={(_,checked)=>update(r.key,{until:checked?'24:00:00':''})}/>} label="終了は24:00（翌日の0:00）"/>
     {extended&&<AppTextField select value={r.reason??''} label={`区間 ${i+1} の延長理由`}
       helperText={`${formatVisitDutyClock(extended.originalEnd)}以降の${formatVerifiedSeconds(extended.endSecond-extended.originalEnd)}です。提供記録は自動変更しません。`}
       onChange={event=>{
        const value=event.target.value;
        if(value==='internal'&&rows.length<maxVisitDutyIntervals){
         const key=next.current++,boundary=formatVisitDutyClock(extended.originalEnd);
         replaceIntervals('分割',i,[...rows.slice(0,i),{...r,until:boundary,reason:undefined},
          {key,category:'internal',from:boundary,until:r.until},...rows.slice(i+1)],key);
        }else update(r.key,{reason:extensionReason.safeParse(value).data});
       }}>
       <MenuItem value="">未確認のまま申告</MenuItem>
       <MenuItem value="internal" disabled={rows.length>=maxVisitDutyIntervals}>記録作成などの付随業務（内勤を追加）</MenuItem>
       {!appeal&&Object.entries(changeLabels).map(([value,label])=><MenuItem key={value} value={value}>{label}</MenuItem>)}
     </AppTextField>}
     {undo?.anchor===r.key&&undo.after===rows&&<Stack spacing={0.5}>
      <Typography role="status" variant="body2">{undo.operation==='一括転記'?'参考時刻を提供サービスの各行に転記しました。':undo.operation==='並べ替え'?'区間を開始時刻順に並べ替えました。':`区間 ${undo.index+1} を${undo.operation}しました。`}次の区間編集まで取り消せます。</Typography>
      <AppButton type="button" variant="outlined" onClick={restoreIntervals}>直前の{undo.operation}を取り消す</AppButton>
     </Stack>}
     {ordered&&rows.length<maxVisitDutyIntervals&&ordered[i].endSecond-ordered[i].startSecond>1&&
      <AppButton type="button" variant="text" aria-label={`区間 ${i+1} を分割`} onClick={()=>setSplitRow(r)}>この区間を分割</AppButton>}
     {rows.length>1&&<AppButton type="button" variant="text" aria-label={`区間 ${i+1} を削除`} onClick={()=>removeRow(i)}>この区間を削除</AppButton>}
     {i===0&&canPrepend&&<AppTextField select value="" label="先頭に区間を追加（任意）"
       helperText="区間 1 より前の準備や移動などを追加する場合は、実際の分類を選び、開始・終了を入力してください。"
       onChange={e=>insertAt(0,e.target.value)}>
       {Object.entries(visitDutyCategoryLabels).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}
     </AppTextField>}
     {gap&&<AppTextField select value="" label={`区間 ${i+1} の後に追加（任意）`}
       helperText={`${gap.from}〜${gap.until} の実際の区分を選んでください。${canSplitGap?gapGuidance:''}不明なら選ばずに残してください。`}
       onChange={e=>insertAt(i+1,e.target.value)}>
       {Object.entries(visitDutyCategoryLabels).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}
     </AppTextField>}
    </Stack></Box></SectionCard>;
   })}
   {ordered?.[splitIndex]&&<SplitIntervalDialog index={splitIndex} interval={ordered[splitIndex]}
    onClose={()=>setSplitRow(null)} onSplit={splitInterval}/>}
   <AppButton type="button" variant="outlined" disabled={rows.length>=maxVisitDutyIntervals} onClick={()=>{
    const key=next.current++;editRows(r=>r.length<maxVisitDutyIntervals?[...r,{...blank,key}]:r);
    setFocusTarget({key});
   }}>区間を追加（最大32区間）</AppButton>
  </>}
  <FormControlLabel control={<Checkbox checked={complete} onChange={(_,checked)=>setComplete(checked)}/>}
   label={kind==='no-work'?'この日は勤務がなかったことを本人が確認しました':'この日の勤務・休憩の全区間を本人が確認しました'}/>
  {kind==='work'&&<Typography variant="body2" color="text.secondary">時刻や分類を変更したり、区間を追加・削除したりすると、全区間の確認が解除されます。</Typography>}
  {!complete&&<Alert severity="info">未確認部分があるため部分申告として記録します。勤務全体の確認済み実働にはなりません。</Alert>}
  {outOfOrder&&<Stack spacing={1}>
   <Alert severity="warning">開始時刻が前後しています。時刻と分類を変えずに並べ替えてから、重複や空白を確認してください。</Alert>
   <AppButton type="button" variant="outlined" onClick={sortByStart}>開始時刻順に並べ替える</AppButton>
  </Stack>}
  {overlap&&<Alert severity="warning">重複する申告があります。この矛盾は部分申告のまま保存できますが、勤務時間として足したり独立確認済み化したりしません。</Alert>}
  {kind==='no-work'&&(source.intervals.length>0||!!source.internal?.length)&&<Alert severity="warning">{source.internal?'内勤記録':'提供記録'}があるため「勤務なし」と不一致です。未確認の申告として扱い、確認済み実働にはしません。</Alert>}
  {complete&&declaration&&!referenceCovered&&<Alert severity="warning">提供記録の根拠と申告の照合が完了していません。独立確認済み化できない状態です。</Alert>}
  {attempt&&!declaration&&!outOfOrder&&<Alert severity="warning">区間の開始・終了、時刻順、勤務区分を確認してください。全区間を確認した場合は最初と最後を勤務にし、途中の重複や空白を解消してください。部分申告の場合は矛盾や空白を残せます。</Alert>}
  <AppButton type="button" onClick={preview}>申告内容を確認</AppButton>
  <AppDialog open={dialog} onClose={()=>setDialog(false)} aria-labelledby={id} title={<span id={id}>{appeal?'今回の勤務の提出許可を申請しますか？':'未確認の申告として提出しますか？'}</span>}
   actions={<><AppButton variant="outlined" onClick={()=>setDialog(false)}>入力に戻る</AppButton>
    <AppButton disabled={!attested} onClick={()=>void send()}>{appeal?'例外申請を送る':'未確認として提出する'}</AppButton></>}>
   <Stack spacing={1.5}>
    <Typography fontWeight="bold">勤務日：{workDate}（日本時間）</Typography>
    <Typography>{kind==='no-work'?'勤務なし（本人の明示申告）':'勤務・休憩の区間'}</Typography>
    {changes.map(x=><Typography key={x.startSecond}>
     {formatVisitDutyClock(x.originalEnd)}→{formatVisitDutyClock(x.endSecond)}　{changeLabels[x.reason]}
     {x.reason!=='other'&&'の訂正案を担当者へ提出します。'}
    </Typography>)}
    {current?.status==='returned'&&declaration?<ReturnedPreview current={current} rows={rows} draft={declaration}/>:
     declaration?.intervals.map((r,i)=><Typography key={i}>{intervalLabel(r)}</Typography>)}
    <Typography>{complete?'全区間確認あり':'部分申告・未確認あり'}</Typography>
    {declaration?.kind==='work'&&!complete&&<DraftDiscontinuities intervals={declaration.intervals}
     onEdit={returnToRow}/>}
    {!referenceCovered&&<Alert severity="warning">根拠が完全でない、または申告との不一致があります。確認済み実働にはしません。</Alert>}
    {referenceCovered&&declaration&&<DeclaredOutsideVisits outside={declaredOutsideRows(source,declaration)}/>}
    {!referenceCovered&&declaration&&<ConflictDetails source={source} declaration={declaration} onEdit={returnToRow}/>}
    <FormControlLabel control={<Checkbox checked={attested} onChange={(_,checked)=>setAttested(checked)}/>} label={appeal?'勤務区間を確認し、担当者に今回の提出許可を申請します':'表示内容を確認し、未確認の申告として提出します'}/>
   </Stack>
  </AppDialog>
 </Stack></PageSection></>;
}
export function OwnVisitDutyPanel({view,submit,appeal,permit,revision,corrections}:Readonly<{
 view:OwnView;corrections?:React.ReactNode;revision?:Readonly<{state:'review'|'equivalent'|'current';approved:number;provisional:number|null}>|null;submit?:Submit;appeal?:Appeal;permit?:React.ReactNode}>){
 // A completed write invalidates the displayed daily snapshot. Only a new
 // authorized GET can supply the next current record or exception state.
 const snapshot=<>
  {corrections}
  {revision?.state==='equivalent'&&<Alert severity="info">提供記録の訂正による勤務時間・担当の変更はありません。勤怠の再承認は不要です。</Alert>}
  {revision?.state==='review'&&<Alert severity="warning">
   提供記録の変更により再確認が必要です。旧承認は{formatVerifiedSeconds(revision.approved)}、
   {revision.provisional===null?'変更後の時間は未確定です。':<>変更後の暫定は{formatVerifiedSeconds(revision.provisional)}です。</>}
   提供時間と内勤の重なりを確認してから再申請してください。再承認までは締めを保留します。
  </Alert>}
  <ExceptionSummary source={view.source} current={view.current} own canAct={view.canSubmit&&!!submit}/><SourceCard source={view.source}/>
  {view.current?<RecordCard record={view.current}/>:<Alert severity="info">この日の勤務全体はまだ申告されていません。勤務なしとはみなしません。</Alert>}
  {view.current?.status==='pending'&&!view.current.complete&&view.source.status==='observed'
    &&view.current.intervals.length>0&&view.current.intervals.length===view.source.intervals.length
    &&view.current.intervals.every((row,i)=>row.category==='service'&&row.startSecond===view.source.intervals[i].startSecond
      &&row.endSecond===view.source.intervals[i].endSecond)&&
    <AppButton variant="outlined" href={ownPath+'/estimate?date='+view.workDate}>実働と推定時間を分けて確認</AppButton>}
  {view.previousConfirmed&&<RecordCard historical record={view.previousConfirmed}/>}
 </>;
 return <PageLayout><PageBody maxWidth={760}><PageHeader title="提供記録を使った勤務全体の申告" description="提供記録を参考に、勤務・休憩の実際の区間を本人が申告します。提供記録自体の入力は変わりません。"/>
 <Stack spacing={2}><DaySelector key={view.workDate} day={view.workDate} path={ownPath}/>
  {appeal&&<Alert severity="warning">申告の提出が制限されています。区間を入力して例外を申請できます。</Alert>}
  {permit?<>{snapshot}{permit}</>:view.canSubmit&&submit?<DutyForm appeal={appeal} key={'duty-'+view.workDate} view={view} submit={submit}>{snapshot}</DutyForm>:
   <>{snapshot}<Alert severity="info">{view.heldForReseal
    ? 'この月は訂正の確認か再締めが必要です。提供記録の承認状況や出典設定、提出済みの訂正について担当者にご確認ください。'
    : '現在は閲覧のみ可能です。'}</Alert></>}
  <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
function ReviewCard({view,review,workDate,headingId,onStart,jump,outside,batchResult}:Readonly<{
 batchResult?:BatchResult;outside:ReturnType<typeof declaredOutsideRows>;
 view:ReviewView;review?:Review;workDate:string;headingId:string;onStart:()=>void;jump?:ReviewJump;
}>){
 const [doing,setDoing]=useState<'confirmed'|'returned'|null>(null),[reason,setReason]=useState<VisitDutyReviewReason|null>(null);
 const [individual,setResult]=useState<VisitDutyOutcome|'sending'|null>(null),sent=useRef(false),id=useId();
 const result=batchResult??individual;
 useWarnBeforeUnload(result==='sending');
 const stale=view.current.status==='stale';
 const declaredOutside=<DeclaredOutsideVisits outside={outside}/>;
 function open(outcome:'confirmed'|'returned'){setDoing(outcome);setReason(stale?'source-changed':null);}
 async function send(){
  if(!review||!doing||sent.current||(doing==='confirmed'&&!view.canConfirm)||(doing==='returned'&&(!view.canReturn||!reason)))return;
  sent.current=true;onStart();setDoing(null);setResult('sending');
  try{
   const cmd:VisitDutyReviewCommand=doing==='confirmed'?{requestId:globalThis.crypto.randomUUID(),outcome:'confirmed',reason:null}:
     {requestId:globalThis.crypto.randomUUID(),outcome:'returned',reason:reason!};
   setResult(safeOutcome(await review(cmd),[doing,'held','changed','denied','unknown']));
  }catch{setResult('unknown');}
 }
 if(result)return <SectionCard><Stack spacing={1.5}>
  {batchResult?<Typography component="h2" variant="h6">{view.workerLabel}：版 {view.current.revision}</Typography>:
   <ReceiptHeading>{view.workerLabel}：版 {view.current.revision}</ReceiptHeading>}
  <Outcome value={result} workDate={workDate} admin jump={jump}/>
 </Stack></SectionCard>;
 return <SectionCard><Stack spacing={2}>
  <Typography component="h2" variant="h6" id={headingId} tabIndex={-1} sx={{scrollMarginTop:12}}>{view.workerLabel}</Typography>
  <ExceptionSummary source={view.source} current={view.current} own={false} canAct={view.canReturn&&!!review}/>
  <SourceCard source={view.source}/><RecordCard record={view.current}/>
  {declaredOutside}
  {!view.canConfirm&&<Alert severity="warning">勤務全体の確認条件を満たしていません。提供記録だけで実働を確定しません。</Alert>}
  {review&&<Stack spacing={1} direction={{xs:'column',sm:'row'}}>
   {view.canConfirm&&<AppButton onClick={()=>open('confirmed')}>この申告を独立確認</AppButton>}
   {view.canReturn&&<AppButton variant="outlined" onClick={()=>open('returned')}>差し戻す</AppButton>}
  </Stack>}
  <AppDialog open={doing!==null} onClose={()=>setDoing(null)} aria-labelledby={id}
   title={<span id={id}>{doing==='confirmed'?'勤務・休憩の申告を独立確認しますか？':'申告を差し戻しますか？'}</span>}
   actions={<><AppButton variant="outlined" onClick={()=>setDoing(null)}>確認に戻る</AppButton>
    <AppButton disabled={doing==='returned'&&!reason} onClick={()=>void send()}>{doing==='confirmed'?'独立確認を記録':'差し戻しを記録'}</AppButton></>}>
   <Stack spacing={1.5}>
    <Typography fontWeight="bold">勤務日：{workDate}（日本時間）</Typography>
    <Typography>{view.workerLabel}：版 {view.current.revision}</Typography>
    {doing==='confirmed'&&declaredOutside}
    {doing==='confirmed'?<Typography>勤務・休憩と提供記録の根拠を人間が確認します。月締め・給与確定とは別です。</Typography>:
     <AppTextField select label="差し戻し理由" value={reason??''} disabled={stale} required onChange={e=>{
      const v=e.target.value;if(v==='incomplete'||v==='source-changed'||v==='classification-unclear')setReason(v);
     }}>
      {Object.entries(visitDutyReasonLabels).filter(([k])=>stale?k==='source-changed':k!=='source-changed').map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}
     </AppTextField>}
   </Stack>
  </AppDialog>
 </Stack></SectionCard>;
}
type DailyReview=Readonly<{workDate:string;tasks:readonly {view:ReviewView;review?:Review;key:string}[]}>;
const filterLabels:Readonly<Record<VisitDutyExceptionCode,string>>={
 'source-partial':'提供記録の照合不足','not-submitted':'本人未申告','source-changed':'提供記録の変更',
 returned:'差し戻し','attestation-incomplete':'全区間の確認不足',gap:'申告区間の空白',overlap:'申告区間の重複',
 boundary:'勤務や日付の境界','source-conflict':'提供記録との不一致','confirmation-unavailable':'独立確認の条件不足',
};
type BatchResult=VisitDutyOutcome|'sending';
type BatchItem={task:DailyReview['tasks'][number];excluded:string|null};
function BatchReview({items,workDate,record,close}:Readonly<{
 items:BatchItem[];workDate:string;record:(key:string,result:BatchResult)=>void;close:()=>void;
}>){
 const title=useId();
 const [chosen,setChosen]=useState<ReadonlySet<string>>(new Set());
 const [phase,setPhase]=useState<'preview'|'sending'|'done'>('preview');
 const [results,setResults]=useState<ReadonlyMap<string,BatchResult>>(new Map());
 const locked=useRef(false),active=useRef(false),stop=useRef(false);
 const [stopping,setStopping]=useState(false);
 useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
 useWarnBeforeUnload(phase==='sending');
 const selected=items.filter(({task,excluded})=>!excluded&&task.review&&chosen.has(task.key));
 async function send(){
  if(locked.current||!selected.length)return;
  locked.current=true;
  setPhase('sending');
  function update(key:string,value:BatchResult){
   setResults(previous=>new Map(previous).set(key,value));
   record(key,value);
  }
  // Each closure binds one authorized version. Do not queue writes after losing the page or an uncertain response.
  for(const {task} of selected){
   if(!active.current||stop.current||!task.review)break;
   update(task.key,'sending');
   let result:VisitDutyOutcome;
   try{
    result=safeOutcome(await task.review({requestId:globalThis.crypto.randomUUID(),outcome:'confirmed',reason:null}),
     ['confirmed','changed','held','denied','unknown']);
   }catch{result='unknown';}
   // The dialog may be dismissed after stopping. Keep the in-flight receipt on the original daily list.
   if(!active.current){record(task.key,result);return;}
   update(task.key,result);
   if(result==='unknown'||result==='denied')break;
  }
  if(active.current)setPhase('done');
 }
 const preview=phase==='preview';
 const pending=phase==='sending';
 const unsent=selected.length-results.size;
 const values=[...results.values()];
 const interrupted=values.includes('denied')||values.includes('unknown');
 const canClose=!pending||stopping||unsent===0;
 return <AppDialog open onClose={()=>{if(canClose)close();}} aria-labelledby={title}
  title={<span id={title}>勤務申告の一括確認</span>}
  actions={<>
   <AppButton variant="outlined" disabled={!canClose} onClick={close}>一覧に戻る</AppButton>
   {pending&&!stopping&&unsent>0&&<AppButton variant="outlined" onClick={()=>{stop.current=true;setStopping(true);}}>
    残りの送信を停止
   </AppButton>}
   {preview&&<AppButton disabled={!selected.length} onClick={()=>void send()}>選択した{selected.length}件の独立確認を記録</AppButton>}
  </>}>
  <Stack spacing={2}>
   <Typography>勤務日：{workDate}（日本時間）</Typography>
   {preview?<><Typography>勤務・休憩と提供記録の根拠を確認した申告だけを選んでください。月締め・給与確定は別の工程です。</Typography>
    <Typography>送信時に権限・状態・版を個別に再確認します。競合した申告は除外し、成功した確認は保持します。</Typography>
    {items.map(({task:{key,view},excluded})=><Box key={key}>
     <Typography component="h3" variant="subtitle1">{view.workerLabel}：版 {view.current.revision}</Typography>
     {excluded?<Typography>対象外：{excluded}</Typography>:<>
      <SourceCard source={view.source}/><RecordCard record={view.current}/>
      <DeclaredOutsideVisits outside={declaredOutsideRows(view.source,view.current)}/>
      <FormControlLabel label={view.workerLabel+' の勤務・休憩と根拠を確認済み'} control={<Checkbox checked={chosen.has(key)}
       onChange={(_,checked)=>setChosen(previous=>{
        const next=new Set(previous);
        if(checked)next.add(key);else next.delete(key);
        return next;
       })}/>}/>
     </>}
    </Box>)}
   </>:<>
    <Typography role="status">{pending?'送信中です':'送信を終了しました'}。選択{selected.length}件中、独立確認成功{values.filter(value=>value==='confirmed').length}件、未送信{unsent}件</Typography>
    {pending&&<Typography>送信中の処理は取り消せません。{canClose?'一覧でも結果を確認できます。':'停止すると残りの申告は送信しません。'}</Typography>}
    {stopping&&<Typography>残りの送信を停止しました。未送信の申告は一覧から確認できます。</Typography>}
    {interrupted&&<Alert severity="warning">
     {unsent>0&&'後続の申告は送信していません。'}再送せず、対象日の確認案件を再読み込みしてください。一覧から消えたことだけでは結果を判断できません。
     <AppButton href={adminPath+'?date='+workDate} variant="outlined">この日の確認案件を再読み込み</AppButton>
    </Alert>}
    {selected.map(({task:{key,view}})=>{
     const result=results.get(key);
     return <Typography key={key}>{view.workerLabel}：版 {view.current.revision}　
      {!result?(pending&&!stopping?'送信待ち':'未送信'):result==='sending'?'送信中':resultText[result]}
     </Typography>;
    })}
   </>}
  </Stack>
 </AppDialog>;
}
function DailyReviewList({workDate,tasks}:DailyReview){
 const [filter,setFilter]=useState('all');
 const prefix=useId();
 const [started,setStarted]=useState<ReadonlySet<string>>(()=>new Set());
 const rows=tasks.map((task,index)=>({
  headingId:prefix+'-review-'+index,
  task,outside:reviewOutsideRows(task),confirmable:task.view.canConfirm&&!!task.review,codes:explainVisitDutyExceptions(task.view.source,task.view.current).map(issue=>issue.code),
 }));
 const [batch,setBatch]=useState<BatchItem[]|null>(null);
 const [receipts,setReceipts]=useState<ReadonlyMap<string,BatchResult>>(new Map());
 const needsReview=rows.filter(row=>row.codes.length>0);
 const remaining=rows.filter(row=>row.codes.length===0);
 const options=Array.from(new Set(rows.flatMap(row=>row.codes))).map(code=>({
  code,label:filterLabels[code],count:rows.filter(row=>row.codes.includes(code)).length,
 }));
 // Keep the scope at read time so submitted cards retain their receipts and locks.
 const confirmable=rows.filter(row=>row.confirmable);
 const canNarrow=confirmable.length>0&&confirmable.length<rows.length;
 const outsideCount=rows.filter(row=>row.outside.length>0).length;
 const narrowOutside=outsideCount>0&&outsideCount<rows.length;
 const sameGroup=rows.every(row=>row.confirmable===(row.codes.length===0));
 const matches=(row:typeof rows[number])=>{
  if(filter==='all')return true;
  if(filter==='outside')return row.outside.length>0;
  if(filter==='confirmable')return row.confirmable;
  return filter==='other'?row.codes.length===0:row.codes.some(code=>code===filter);
 };
 const visible=rows.filter(matches).length;
 const preview=rows.map(row=>{
  const {task,codes,confirmable}=row;
  const {current}=task.view;
  const excluded=started.has(task.key)?'送信開始済み':!matches(row)?'絞り込み外':
   codes.length?codes.map(code=>filterLabels[code]).join('、'):
   !confirmable||current.status!=='pending'||!current.eligibleForConfirmation||current.reviewReason!==null
    ?'独立確認の操作対象外':null;
  return {task,excluded};
 });
 // Follow the displayed groups, excluding locked cards even when the response was lost.
 const ordered=[...needsReview,...remaining];
 const actionable=ordered.filter(row=>row.task.review&&(row.task.view.canReturn||row.task.view.canConfirm)
  &&!started.has(row.task.key));
 const inFilter=actionable.filter(matches);
 const [pendingFocus,setPendingFocus]=useState<{headingId:string}|null>(null);
 useEffect(()=>{
  if(!pendingFocus)return;
  const heading=document.getElementById(pendingFocus.headingId);
  heading?.focus({preventScroll:true});
  heading?.scrollIntoView?.({block:'start'});
 },[pendingFocus]);
 function nextJump(current:typeof rows[number]):ReviewJump|undefined{
  if(!started.has(current.task.key)||!actionable.length)return;
  const clearFilter=inFilter.length===0;
  const candidates=clearFilter?actionable:inFilter;
  return {clearFilter,activate:()=>{
   const remainingRows=new Set(candidates);
   const target=ordered.slice(ordered.indexOf(current)+1).find(row=>remainingRows.has(row))??candidates[0];
   if(clearFilter)setFilter('all');
   setPendingFocus({headingId:target.headingId});
  }};
 }
 return <>
  <Stack spacing={1}>
   <Typography variant="body2" color="text.secondary">
    勤務日 {workDate} の担当範囲で読み込んだ申告だけを対象にします。件数は読み込み時点のもので、組織全体の件数や解決状況を示しません。
   </Typography>
   {preview.filter(item=>!item.excluded).length>=2&&<AppButton variant="outlined" onClick={()=>setBatch(preview)}>一括確認の対象を選ぶ</AppButton>}
   {batch&&<BatchReview items={batch} workDate={workDate} close={()=>setBatch(null)} record={(key,result)=>{
    setStarted(previous=>new Set(previous).add(key));
    setReceipts(previous=>new Map(previous).set(key,result));
   }}/>}
   {(options.length>0||canNarrow||narrowOutside)&&<AppTextField select label="確認事項で絞り込む" value={filter} onChange={event=>setFilter(event.target.value)}>
    <MenuItem value="all">すべての表示済み申告（{tasks.length}件）</MenuItem>
    {canNarrow&&<MenuItem value="confirmable">読込時に独立確認可能（{confirmable.length}件）</MenuItem>}
    {narrowOutside&&<MenuItem value="outside">提供時間帯以外の申告勤務あり（{outsideCount}件）</MenuItem>}
    {options.map(option=><MenuItem key={option.code} value={option.code}>{option.label}（{option.count}件）</MenuItem>)}
    {remaining.length>0&&remaining.length<rows.length&&!sameGroup&&<MenuItem value="other">その他の表示済み申告（{remaining.length}件）</MenuItem>}
   </AppTextField>}
   <Typography role="status" variant="body2">{tasks.length}件中{visible}件を表示しています。複数の確認事項がある申告は、それぞれの項目に含まれます。</Typography>
   {actionable.length>0&&<Typography variant="body2">
    この画面でまだ確認・差し戻しを送信していない操作可能な申告：表示中{inFilter.length}件
    {actionable.length>inFilter.length&&`（絞り込み外${actionable.length-inFilter.length}件）`}
   </Typography>}
  </Stack>
  {/* Keep review locks and outcomes mounted while switching filters. */}
  {[{title:'確認事項のある申告',group:needsReview},{title:'その他の表示済み申告',group:remaining}].map(({title,group})=>
   group.length>0&&<Stack key={title} component="section" spacing={1.5} sx={{display:group.some(matches)?'flex':'none'}}>
    <Typography component="h2" variant="h6">{title}</Typography>
    {group.map(row=><div key={row.task.key} hidden={!matches(row)}>
     <ReviewCard batchResult={receipts.get(row.task.key)} outside={row.outside} view={row.task.view} review={row.task.review} workDate={workDate} headingId={row.headingId}
      onStart={()=>setStarted(previous=>new Set(previous).add(row.task.key))}
      jump={nextJump(row)}/>
    </div>)}
   </Stack>)}
 </>;
}
export function AdminVisitDutyPanel({workDate,tasks,continued,next,restartOnly,gates}:DailyReview&
 Readonly<{continued?:boolean;next?:string|null;restartOnly?:boolean;gates?:React.ReactNode}>){
 const first=adminPath+'?date='+workDate;
 return <PageLayout><PageBody maxWidth={760}><PageHeader title="提供記録を使った勤務申告の独立確認" description="現在の専用担当権限で確認できる申告だけを扱います。提供記録だけでは勤務全体を確定しません。"/>
 <Stack spacing={2}><DaySelector key={workDate} day={workDate} path={adminPath}/>
  {gates}
  {(continued||next)&&<Typography>絞り込みと一括確認は、このページに表示した申告だけが対象です。</Typography>}
  {restartOnly?<Alert severity="info">続きの申告を確認できません。この日の先頭から読み直してください。</Alert>:
   !tasks.length?<Alert severity="info">{continued?'このページに表示できる確認案件はありません。':'現在の担当範囲に表示できる確認案件はありません。'}勤怠の確定を意味しません。</Alert>:
   <DailyReviewList key={workDate+tasks[0].key} workDate={workDate} tasks={tasks}/>}
  {next&&<AppButton href={first+'&after='+next} variant="outlined">この日の続きの申告を開く</AppButton>}
  {(continued||restartOnly)&&<AppButton href={first} variant="outlined" intent="secondary">この日の先頭から読み直す</AppButton>}
  <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
