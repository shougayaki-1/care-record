'use client';

import { createContext, useContext, useLayoutEffect, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AppButton, AppTextField, DateTimeField, PageSection } from '@/components/ui';
import { AttendanceMenuBoundary, useAttendanceMenu } from '../AttendanceMenuBoundary';
import { Alert, Box, Checkbox, FormControlLabel, MenuItem, Stack, Typography } from '@/components/ui/mui';
import {
  checkExternalWorkIntervals, clockSecond, formatExternalWorkClock, prepareExternalWorkInput,
  type ExternalWorkInterval, type ExternalWorkKind, type ExternalWorkProjection,
} from './externalWorkModel';

export type ExternalWorkActionResult = 'submitted'|'confirmed'|'returned'|'held'|'denied'|'changed'|'unknown';
type Action = (input:unknown) => Promise<ExternalWorkActionResult>;
const results:Record<ExternalWorkActionResult,string>={
  submitted:'本人の申告を未確認として記録しました。現在の正式な勤怠・給与は変更していません。',
  confirmed:'使用者側の確認を記録しました。法定通算や給与の確定とは別です。',
  returned:'申告を差し戻しました。以前の版は削除していません。',
  held:'現在この処理を続けられません。申告内容・現在の権限を確認してください。',
  denied:'この操作を利用できません。担当者に確認してください。',
  changed:'確認中に申告または権限が変わりました。同じ入力を再送せず、現在の版を確認してください。',
  unknown:'処理結果を確認できません。同じ入力を再送せず、現在の版を確認してください。',
};
const orders={earlier:'この雇用主より先に締結',later:'この雇用主より後に締結',unknown:'契約順不明'} as const;
const kinds={scheduled:'所定',unscheduled:'所定外',unknown:'区分不明'} as const;
const reasons={initial:'初回',time:'時刻・区間の訂正','contract-order':'契約順の訂正',
  'scheduled-status':'所定区分の訂正',coverage:'申告範囲・確認根拠の訂正'} as const;
const returnReasons={'details-incomplete':'必要情報が不足','overlap':'申告区間が重複','source-unclear':'確認根拠が不明'} as const;
const statusLabels={pending:'使用者確認待ち',confirmed:'使用者確認済み',returned:'差し戻し'} as const;

type Span = { startSecond: number; endSecond: number };

// Keep the displayed row order. Sorting by start would point a worker at the wrong input.
function overlapMessage(spans:readonly (Span|null)[], index:number){
  const row=spans[index];
  if(!row)return null;
  const matches=spans.flatMap((other,i)=>other&&i!==index&&row.startSecond<other.endSecond&&other.startSecond<row.endSecond?[i+1]:[]);
  return matches.length ? `区間${index+1}は区間${matches.join('・')}と重複しています。` : null;
}

function OverlapSummary({spans,onEdit}:Readonly<{
  spans:readonly (Span|null)[];onEdit?:(index:number)=>void;
}>){
  // Split at clock boundaries only. A nested or triple overlap is shown once
  // for each distinct set of active rows, retaining their original numbers.
  const boundaries=Array.from(new Set(spans.flatMap(row=>row?[row.startSecond,row.endSecond]:[]))).sort((a,b)=>a-b);
  const windows=boundaries.slice(1).flatMap((end,index)=>{
    const start=boundaries[index];
    const active=spans.flatMap((row,i)=>row&&row.startSecond<=start&&row.endSecond>=end?[i]:[]);
    return active.length>1?[{start,end,active}]:[];
  });
  if(!windows.length)return null;
  const affected=Array.from(new Set(windows.flatMap(window=>window.active))).sort((a,b)=>a-b);
  return <Stack spacing={0.5}>
    <Typography component="p" variant="subtitle2">重複する時間帯（日本時間）</Typography>
    {windows.map(({start,end,active})=><Typography key={start} variant="body2">
      {formatExternalWorkClock(start)}〜{formatExternalWorkClock(end)}（区間{active.map(i=>i+1).join('・')}）
    </Typography>)}
    {onEdit&&<Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      {affected.map(index=><AppButton key={index} type="button" variant="outlined" sx={{minHeight:44}}
        onClick={()=>onEdit(index)}>区間{index+1}の開始に戻る</AppButton>)}
    </Stack>}
  </Stack>;
}

// Input order is not an interval ID. Consume only one occurrence per match.
function intervalChanges(before: readonly ExternalWorkInterval[], after: readonly ExternalWorkInterval[]) {
  const removed = new Set(before.keys());
  const added = new Set<number>();
  after.forEach((row, index) => {
    const match = before.findIndex((item, i) => removed.has(i) && item.startSecond === row.startSecond
      && item.endSecond === row.endSecond && item.contractOrder === row.contractOrder && item.scheduledStatus === row.scheduledStatus);
    if (match < 0) added.add(index);
    else removed.delete(match);
  });
  return { removed, added };
}

export function OwnExternalWorkHistory({ current, previous }: Readonly<{
  current: ExternalWorkProjection | null; previous: ExternalWorkProjection | null;
}>) {
  const changes = previous && current ? intervalChanges(previous.intervals, current.intervals) : null;
  return <>
    <PageSection component="section">
      <Typography component="h2" variant="h6">現在の申告</Typography>
      {changes && <Typography variant="body2">
        {changes.added.size || changes.removed.size
          ? '現在の申告だけにある区間：' + changes.added.size + '件。前の確認済み版だけにある区間：' + changes.removed.size + '件。'
          : '前の確認済み版と外部勤務の有無・時間帯・契約順・所定区分は同じです。'}
        前の版の確認結果は現在の申告に引き継ぎません。
      </Typography>}
      {current ? <ExternalWorkEvidence data={current} distinct={changes?.added}/>
        : <Alert severity="info">この日は未申告です。外部勤務なしとはみなしません。</Alert>}
    </PageSection>
    {previous && <PageSection component="section">
      <Typography component="h2" variant="h6">前の確認済み版</Typography>
      <ExternalWorkEvidence data={previous} previous distinct={changes?.removed}/>
    </PageSection>}
  </>;
}

export function ExternalWorkEvidence({data,previous=false,distinct}:Readonly<{
  data:ExternalWorkProjection;previous?:boolean;distinct?:ReadonlySet<number>;
}>){
  return <Stack spacing={1}>
    <Typography role="status" color="text.secondary">{previous?'以前の確認済み版（現在の申告ではありません）':statusLabels[data.status]}</Typography>
    {data.kind==='no-external-work'?<Typography>この日の外部勤務なしと明示した申告</Typography>:
      <Box component="ul" sx={{m:0,pl:3}}>
        {data.intervals.map((r,i)=><Typography component="li" key={i}>
          {distinct?.has(i)&&<Typography component="span" fontWeight="bold">{previous?'前の確認済み版のみ：':'現在の申告のみ：'}</Typography>}
          区間{i+1}：{formatExternalWorkClock(r.startSecond)}〜{formatExternalWorkClock(r.endSecond)} ／ {orders[r.contractOrder]} ／ {kinds[r.scheduledStatus]}
          <Typography component="span" color="warning.main">{overlapMessage(data.intervals,i)}</Typography>
        </Typography>)}
      </Box>}
    {data.kind==='intervals'&&<OverlapSummary spans={data.intervals}/>}
    {data.reason&&<Typography color="text.secondary">差し戻し理由：{returnReasons[data.reason]}</Typography>}
  </Stack>;
}
function Outcome({state,href}:Readonly<{state:ExternalWorkActionResult|'sending';href:string}>){
  const alert = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(state!=='sending' && document.activeElement===document.body)alert.current?.focus();
  },[state]);
  if(state==='sending')return <Typography role="status">処理中です。</Typography>;
  return <Stack spacing={1}>
    <Alert ref={alert} tabIndex={-1} severity={['submitted','confirmed','returned'].includes(state)?'success':'warning'} role="status">{results[state]}</Alert>
    <AppButton href={href} variant="outlined">現在の申告状況を確認する</AppButton>
  </Stack>;
}
type Row={key:number;from:string;until:string;contractOrder:keyof typeof orders;scheduledStatus:keyof typeof kinds};
const blank:Omit<Row,'key'>={from:'',until:'',contractOrder:'unknown',scheduledStatus:'unknown'};

function RevisionChanges({ current, kind, rows, spans }: Readonly<{
  current: ExternalWorkProjection;
  kind: ExternalWorkKind;
  rows: readonly Row[];
  spans: readonly (Span | null)[];
}>) {
  const next: ExternalWorkInterval[] = [];
  if (kind === 'intervals') {
    for (const [index, row] of rows.entries()) {
      const span = spans[index];
      if (!span) return <Typography color="text.secondary">区間の開始・終了を入力すると訂正前後の違いを確認できます。</Typography>;
      next.push({ ...span, contractOrder: row.contractOrder, scheduledStatus: row.scheduledStatus });
    }
  }
  const changes = intervalChanges(current.intervals, next);
  const removed = current.intervals.filter((_, index) => changes.removed.has(index));
  const added = next.filter((_, index) => changes.added.has(index));
  return <Stack spacing={1} component="section" aria-label="訂正前後の違い">
    <Typography component="h3" variant="subtitle1">現在の申告からの変更（日本時間）</Typography>
    {!removed.length && !added.length && <Typography>外部勤務の有無・時間帯・契約順・所定区分に変更はありません。</Typography>}
    {kind !== current.kind && <Typography>{kind === 'no-external-work'
      ? '勤務区間の申告から「外部勤務なし」に変更します。'
      : '「外部勤務なし」から勤務区間の申告に変更します。'}</Typography>}
    {([['訂正前', removed], ['訂正後', added]] as const).map(([label, items]) => items.length > 0 &&
      <Stack key={label} spacing={0.5}>
        <Typography variant="body2" fontWeight="bold">{label}だけにある区間（{items.length}件）</Typography>
        <Box component="ul" sx={{ m: 0, pl: 3 }}>
          {items.map((item, index) => <Typography key={index} component="li" variant="body2">
            {formatExternalWorkClock(item.startSecond)}〜{formatExternalWorkClock(item.endSecond)} ／ {orders[item.contractOrder]} ／ {kinds[item.scheduledStatus]}
          </Typography>)}
        </Box>
      </Stack>)}
  </Stack>;
}

// Several independently authorized review cards can be sending at once.
const DaySubmissions=createContext<((update:(count:number)=>number)=>void)|null>(null);
function useDaySubmission(sending:boolean){
  const update=useContext(DaySubmissions);
  useLayoutEffect(()=>{
    if(!sending||!update)return;
    update(count=>count+1);
    return ()=>update(count=>count-1);
  },[sending,update]);
}

// The date picker hides, but does not unmount, forms. Keep guarding native
// navigation while the original day's draft or action is still in memory.
function useExternalWorkExitWarning(enabled:boolean){
  useEffect(()=>{
    if(!enabled)return;
    const warn=(event:BeforeUnloadEvent)=>{
      event.preventDefault();
      event.returnValue=true;
    };
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[enabled]);
}

export function ExternalWorkOwnForm({current,date,href,action,children}:Readonly<{
  current:ExternalWorkProjection|null;date:string;href:string;action?:Action;children:ReactNode;
}>){
  const [editing,setEditing]=useState(current===null);
  const [kind,setKind]=useState<ExternalWorkKind>(current?.kind??'intervals');
  const initial=current?.intervals.map((r,key)=>({key,from:formatExternalWorkClock(r.startSecond),until:formatExternalWorkClock(r.endSecond),
    contractOrder:r.contractOrder,scheduledStatus:r.scheduledStatus}))??[];
  const baseline=initial.length?initial:[{key:0,...blank}];
  const [rows,setRows]=useState<Row[]>(baseline);
  const nextKey=useRef(Math.max(initial.length,1)),attempted=useRef(false);
  const [reason,setReason]=useState<keyof typeof reasons>(current?'time':'initial');
  const [attest,setAttest]=useState(false),[invalid,setInvalid]=useState(false);
  const [result,setResult]=useState<ExternalWorkActionResult|'sending'|null>(null);
  const dirty=attest||kind!==(current?.kind??'intervals')||reason!==(current?'time':'initial')
    ||rows.length!==baseline.length||rows.some((row,index)=>{
      const previous=baseline[index];
      return row.from!==previous.from||row.until!==previous.until
        ||row.contractOrder!==previous.contractOrder||row.scheduledStatus!==previous.scheduledStatus;
    });
  useDaySubmission(result==='sending');
  useExternalWorkExitWarning(result==='sending'||(result===null&&editing&&!!action&&dirty));
  const prefix=useId();
  const times=rows.map(row=>{
    const startSecond=clockSecond(row.from,false),endSecond=clockSecond(row.until,true);
    const span=startSecond!==null&&endSecond!==null&&startSecond<endSecond?{startSecond,endSecond}:null;
    return {span,startError:startSecond===null,endError:endSecond===null||startSecond!==null&&startSecond>=endSecond};
  });
  const spans=times.map(time=>time.span);
  const notes=rows.map((row,i)=>spans[i]?[
    overlapMessage(spans,i),
    row.contractOrder==='unknown'?'契約順が不明です。':'',
    row.scheduledStatus==='unknown'?'所定区分が不明です。':'',
  ].join(''):'');
  const firstInvalid=kind==='intervals'?spans.indexOf(null):-1;
  function patch(key:number,value:Partial<Row>){setRows(old=>old.map(row=>row.key===key?{...row,...value}:row));setAttest(false);}
  const menuBaseline=initial.length?initial:[blank];
  useAttendanceMenu(!!action&&editing&&!result&&(
    attest||kind!==(current?.kind??'intervals')||reason!==(current?'time':'initial')||
    rows.length!==menuBaseline.length||rows.some((row,index)=>{
      const prior=menuBaseline[index];
      return row.from!==prior.from||row.until!==prior.until||row.contractOrder!==prior.contractOrder||row.scheduledStatus!==prior.scheduledStatus;
    })
  ),result==='sending');
  if(result)return <Outcome state={result} href={href}/>;
  if(!action)return <>{children}<Alert severity="info">現在は申告内容の閲覧のみ可能です。</Alert></>;
  if(!editing)return <>{children}<AppButton variant="outlined" onClick={()=>setEditing(true)}>訂正版を作成する</AppButton></>;
  return <>{children}<PageSection component="section" aria-label={current?'訂新版の申告':'外部勤務の申告'}>
    <Stack spacing={2}>
      <Typography component="h2" variant="h6">{current?'訂新版の申告':'初回申告'}</Typography>
      <Typography color="text.secondary">対象使用者以外の名称・個人情報・給与額は入力しません。実際の勤務時間帯を日本時間で申告してください。空白や不明を自動で0にしません。</Typography>
      <AppTextField select label="この日の外部勤務" value={kind} onChange={e=>{setKind(e.target.value as ExternalWorkKind);setAttest(false);}}>
        <MenuItem value="intervals">勤務区間を申告</MenuItem><MenuItem value="no-external-work">外部勤務なしと明示</MenuItem>
      </AppTextField>
      {kind==='intervals'&&<>
        {rows.map((row,i)=><PageSection key={row.key} component="section" aria-label={`勤務区間${i+1}`}>
          <Stack spacing={1}>
            <Typography component="h3" variant="subtitle2">勤務区間 {i+1}</Typography>
            <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
              <AppTextField id={prefix+'-from-'+row.key} error={invalid&&times[i].startError} label={`区間${i+1} 開始`} placeholder="09:00" value={row.from} onChange={e=>patch(row.key,{from:e.target.value})}
                slotProps={{htmlInput:{maxLength:8}}} helperText="HH:mm または HH:mm:ss"/>
              <AppTextField id={prefix+'-until-'+row.key} error={invalid&&times[i].endError} label={`区間${i+1} 終了`} placeholder="17:00" value={row.until} onChange={e=>patch(row.key,{until:e.target.value})}
                slotProps={{htmlInput:{maxLength:8}}} helperText={invalid&&times[i].endError?'開始より後の終了時刻を入力してください（24:00まで）':'終了のみ24:00可'}/>
            </Stack>
            <AppTextField select label={`区間${i+1} 契約順`} value={row.contractOrder} onChange={e=>patch(row.key,{contractOrder:e.target.value as Row['contractOrder']})}>
              {Object.entries(orders).map(([value,text])=><MenuItem key={value} value={value}>{text}</MenuItem>)}
            </AppTextField>
            <AppTextField select label={`区間${i+1} 所定区分`} value={row.scheduledStatus} onChange={e=>patch(row.key,{scheduledStatus:e.target.value as Row['scheduledStatus']})}>
              {Object.entries(kinds).map(([value,text])=><MenuItem key={value} value={value}>{text}</MenuItem>)}
            </AppTextField>
            {notes[i]&&<Typography variant="body2" color="text.secondary">{notes[i]}</Typography>}
            {rows.length>1&&<AppButton variant="text" onClick={()=>{setRows(old=>old.filter(x=>x.key!==row.key));setAttest(false);}}>区間{i+1}を削除</AppButton>}
          </Stack>
        </PageSection>)}
        <OverlapSummary spans={spans} onEdit={index=>document.getElementById(prefix+'-from-'+rows[index].key)?.focus()}/>
        <AppButton variant="outlined" disabled={rows.length>=32} onClick={()=>{const key=nextKey.current++;setRows(old=>[...old,{key,...blank}]);setAttest(false);}}>勤務区間を追加</AppButton>
      </>}
      {current&&<RevisionChanges current={current} kind={kind} rows={rows} spans={spans}/>}
      {current&&<AppTextField select label="訂正理由" value={reason} onChange={e=>{setReason(e.target.value as keyof typeof reasons);setAttest(false);}}>
        {Object.entries(reasons).filter(([key])=>key!=='initial').map(([value,text])=><MenuItem key={value} value={value}>{text}</MenuItem>)}
      </AppTextField>}
      <Typography color="text.secondary">不明や重複があっても本人申告として残せますが、使用者の確認済みにはできません。勤務日ごとに入力し、日をまたぐ区間の法定通算はこの申告だけで確定しません。</Typography>
      <FormControlLabel control={<Checkbox checked={attest} onChange={(_,value)=>setAttest(value)}/>}
        label={date+'（日本時間）の外部勤務について、自分が把握している内容として申告します'}/>
      {invalid&&firstInvalid>=0&&<Alert severity="warning">開始・終了・区間数と申告内容を確認してください。</Alert>}
      {dirty&&<Typography variant="body2" color="text.secondary">未提出の入力は、この日を読み直すか画面を離れると失われます。</Typography>}
      <AppButton disabled={!attest} onClick={async()=>{
        if(attempted.current)return;
        const input={requestId:crypto.randomUUID(),kind,reason,attest:true,
          intervals:kind==='intervals'?rows.map(({from,until,contractOrder,scheduledStatus})=>({from,until,contractOrder,scheduledStatus})):[]};
        if(!prepareExternalWorkInput(input)){
          setInvalid(true);
          if(firstInvalid>=0){
            const field=times[firstInvalid].startError?'-from-':'-until-';
            document.getElementById(prefix+field+rows[firstInvalid].key)?.focus();
          }
          return;
        }
        attempted.current=true;setResult('sending');
        try{setResult(await action(input));}catch{setResult('unknown');}
      }}>未確認の申告として提出する</AppButton>
    </Stack>
  </PageSection></>;
}
const groupLabels={
  ready:'確認待ち（重複・不明なし）',
  incomplete:'確認待ち（重複・不明あり）',
  returned:'差し戻し',
  confirmed:'使用者確認済み',
};
type ReviewRow=Readonly<{rowKey:string;group:keyof typeof groupLabels;content:ReactNode}>;

// One immutable, authorized read. The date selector remounts the entire list on refresh.
export function ExternalWorkReviewList({rows}:Readonly<{rows:readonly ReviewRow[]}>){
  const [filter,setFilter]=useState('all');
  const groups=Object.entries(groupLabels).map(([key,label])=>({
    key,label,count:rows.filter(row=>row.group===key).length,
  })).filter(group=>group.count>0);
  return <>
    {groups.length>1&&<AppTextField select label="読込時の申告状況で絞り込む" value={filter}
      onChange={event=>setFilter(event.target.value)}
      helperText="表示できる担当申告だけが対象です。操作後は申告状況を再取得して確認してください。">
      <MenuItem value="all">すべて（{rows.length}件）</MenuItem>
      {groups.map(group=><MenuItem key={group.key} value={group.key}>{group.label}（{group.count}件）</MenuItem>)}
    </AppTextField>}
    {/* Filtering must never remount an attempted action or move it to a different worker. */}
    {rows.map(row=><div key={row.rowKey} hidden={filter!=='all'&&row.group!==filter}>{row.content}</div>)}
  </>;
}

export function ExternalWorkReviewerForm({data,date,workerLabel,href,action}:Readonly<{data:ExternalWorkProjection;date:string;workerLabel:string;href:string;action:Action}>){
  const [reason,setReason]=useState<keyof typeof returnReasons>('details-incomplete');
  const [checked,setChecked]=useState(false),[result,setResult]=useState<ExternalWorkActionResult|'sending'|null>(null);
  const attempted=useRef(false);
  useDaySubmission(result==='sending');
  useExternalWorkExitWarning(result==='sending'||(result===null&&(checked||reason!=='details-incomplete')));
  const valid=checkExternalWorkIntervals(data.kind,data.intervals);
  useAttendanceMenu(!result&&(checked||reason!=='details-incomplete'),result==='sending');
  async function send(outcome:'confirmed'|'returned'){
    if(attempted.current||(!checked&&outcome==='confirmed')||(!valid?.complete&&outcome==='confirmed'))return;
    attempted.current=true;setResult('sending');
    try{setResult(await action({requestId:crypto.randomUUID(),action:outcome,reason:outcome==='returned'?reason:null}));}
    catch{setResult('unknown');}
  }
  if(result)return <Outcome state={result} href={href}/>;
  return <Stack spacing={2}>
    <Typography component="h2" variant="h6">{workerLabel}</Typography>
    <ExternalWorkEvidence data={data}/>
    {!valid?.complete&&<Alert severity="warning">重複または不明な情報があるため、確認済みとして採用できません。訂正を依頼してください。</Alert>}
    <FormControlLabel control={<Checkbox checked={checked} disabled={!valid?.complete} onChange={(_,v)=>setChecked(v)}/>}
      label={date+'（日本時間）の申告内容を対象使用者側で独立確認しました'}/>
    <AppButton disabled={!checked||!valid?.complete} onClick={()=>void send('confirmed')}>この申告を確認済みにする</AppButton>
    <AppTextField select label="差し戻し理由" value={reason} onChange={e=>setReason(e.target.value as keyof typeof returnReasons)}>
      {Object.entries(returnReasons).map(([value,text])=><MenuItem key={value} value={value}>{text}</MenuItem>)}
    </AppTextField>
    <AppButton variant="outlined" onClick={()=>void send('returned')}>訂正を依頼する</AppButton>
  </Stack>;
}
export function ExternalWorkDateSelector({date,path,children}:Readonly<{date:string;path:string;children:ReactNode}>){
  const [requested,setRequested]=useState(date);
  const changing=requested!==date;
  const [submissions,setSubmissions]=useState(0);
  const sending=submissions>0;
  return <>
    <PageSection component="section" aria-label="申告日を選ぶ">
      <Stack component="form" method="get" action={path} onSubmit={event=>{if(sending)event.preventDefault();}} spacing={1} direction={{xs:'column',sm:'row'}} alignItems={{xs:'stretch',sm:'center'}}>
        <DateTimeField kind="date" name="date" label="勤務日（日本時間）" value={requested} onChange={e=>setRequested(e.target.value)} required/>
        <AppButton type="submit" disabled={sending}>この日を確認</AppButton>
      </Stack>
    </PageSection>
    {sending&&<Alert severity="info" role="status">{date} の処理中です（{submissions}件）。結果が届くまで勤務日を読み直せません。</Alert>}
    {changing&&<Stack spacing={1}>
      <Alert severity="info" role="status">日付を変更しました。「この日を確認」で対象日を読み込むと、編集中の入力は失われます。送信済みの結果は元の勤務日で確認してください。</Alert>
      <AppButton variant="outlined" intent="secondary" onClick={()=>setRequested(date)}>{date} の操作に戻る</AppButton>
    </Stack>}
    {/* Keep a pending attempt mounted and locked while a different day is being selected. */}
    <AttendanceMenuBoundary subject="外部勤務"><div hidden={changing}>
      <Stack spacing={2}>
        <Typography>表示中の勤務日（日本時間）：<time dateTime={date}>{date}</time></Typography>
        <DaySubmissions.Provider value={setSubmissions}>{children}</DaySubmissions.Provider>
      </Stack>
    </div></AttendanceMenuBoundary>
  </>;
}
