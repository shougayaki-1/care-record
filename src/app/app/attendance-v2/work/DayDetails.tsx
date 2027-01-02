'use client';

import CloseIcon from '@mui/icons-material/Close';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Alert, Box, Divider, IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField, DateTimeField, SectionCard, SelectField, SwitchField } from '@/components/ui';
import type { EventCommand, InternalReview, WorkDay, WorkEvent, WorkStaff } from '@/features/attendance/work/contract';
import { clock, clockSeconds, dateShift, dayLabel, duration, holidayLabels, shortDate, timestamp, workDayPresentation, workReason } from '@/features/attendance/work/format';
import type { WorkOperations } from '@/features/attendance/work/WorkOperations';
import { ExternalEvidence, ExternalForm } from './ExternalWork';
import { ClaimReview } from './ClaimReview';
import { workRecalculationHref, workSourceHref } from '@/features/attendance/work/sourceLocation';
import { WorkActionPaste, type PrefillContext } from './WorkActionPrefill';
import type { WorkActionPrefill } from '../../../../../supabase/functions/_shared/work-action-prefill';

type Submit = (command: EventCommand) => Promise<boolean>;
type Prefill={organizationId:string;staffId:string;action:'manual'|'leave'};
function pasteContext(prefill:Prefill|undefined,day:WorkDay,action:Prefill['action'],previous?:WorkEvent):PrefillContext|undefined {
  return prefill?.action===action&&day.pin?{...prefill,day:day.workDate,previousId:previous?.id??null}:undefined;
}
const kinds = {external:'他社勤務',work:'勤務補完',break:'休憩',subtract:'勤務の短縮',leave:'休暇',nonwork:'非勤務','clock-in':'出勤打刻','clock-out':'退勤打刻'};
const states = {pending:'承認待ち',confirmed:'確認済み',remanded:'差戻し',cancelled:'取消済み'};
const sourceStates = {pending:'承認待ち',approved:'承認済み',remanded:'差戻し',conflict:'要訂正'};
const manualOptions = [
  {value:'work',label:'不足している勤務を追加'},
  {value:'break',label:'実際に取った休憩を記録'},
  {value:'subtract',label:'勤務時間を短縮'},
] as const;

function listIntervals(rows: [number,number][]) {
  return rows.map(([a,b]) => clock(a)+'〜'+clock(b)).join('、');
}

const planChanges = {assigned:'登録',changed:'変更',removed:'割当終了',cancelled:'取消',restored:'復元'};

function Schedule({day}:{day:WorkDay}) {
  const changes = day.scheduleHistory ?? [];
  const confirmed = day.confirmedPlans ?? [];
  const cancelled = day.cancelledPlans ?? [];
  if (!day.plans.length && !changes.length && !confirmed.length && !cancelled.length) return null;
  return <Stack role="group" aria-label="勤務予定" spacing={0.5}>
    <Typography variant="body2">勤務予定　{listIntervals(day.plans) || 'なし'}</Typography>
    {cancelled.length>0 && <Typography variant="body2" color="text.secondary">
      取消済みの予定　{listIntervals(cancelled)}
    </Typography>}
    {(changes.length>0 || confirmed.length>0) && <details>
      <summary>予定の履歴</summary>
      <Stack spacing={1} sx={{mt:1}}>
        <Typography variant="body2" color="text.secondary">予定の時間は実働に含みません。</Typography>
        {changes.map((item,i)=><Stack key={item.at+i}>
          <Typography variant="body2" fontWeight={500}>
            {item.sameDay && '当日'}{planChanges[item.event]}　{timestamp(item.at)}
          </Typography>
          <Typography variant="body2">{listIntervals(item.before) || 'なし'} → {listIntervals(item.after) || 'なし'}</Typography>
        </Stack>)}
        {confirmed.map(v=><Stack key={v.version}>
          <Typography variant="body2" fontWeight={500}>確定版 {v.version}　{timestamp(v.at)}</Typography>
          <Typography variant="body2">
            {v.kind==='cancelled'?'取消済み':v.kind==='no-schedule'?'予定なし':listIntervals(v.intervals)}
          </Typography>
        </Stack>)}
      </Stack>
    </details>}
  </Stack>;
}

function Sources({day,staff,operations,enabled,returnHref,reviews,onSource}:{
  day:WorkDay;staff:WorkStaff;operations:WorkOperations;enabled:boolean;
  returnHref:string;reviews:InternalReview[];onSource:(id:string)=>void;
}) {
  return <Stack spacing={1.5}>
    <Typography component="h3" variant="subtitle1" fontWeight={500}>原本と実績</Typography>
    <Schedule day={day}/>
    {day.intervals.length>0 && <>
      <Typography variant="body2">実働区間　{listIntervals(day.intervals)}</Typography>
      <Typography variant="body2">提供 {duration(day.visitSeconds)}　内勤 {duration(day.internalSeconds)}　補完 {duration(day.supplementSeconds)}</Typography>
    </>}
    {day.sources.map((s,i) => {
      const path = workSourceHref(s,day.workDate,returnHref);
      const reviewIndex = path && s.kind==='internal' && s.state==='pending' && staff.review
        ? reviews.findIndex(r=>r.id===s.recordId && r.staffId===staff.id && r.review && r.status==='pending') : -1;
      return <Stack key={s.revision+i} sx={{borderTop:1,borderColor:'divider',pt:1}}>
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Stack flex="1 1 13rem" sx={{minWidth:0}}>
          <Typography variant="body2">{s.kind==='visit'?'提供記録':'内勤'}　{clock(s.start)}〜{clock(s.end)}　{sourceStates[s.state]}</Typography>
          {(s.continued || s.continues || s.breaks>0) && <Typography variant="body2" color="text.secondary">
            {s.continued && <>{s.origin}から継続　</>}{s.continues && '翌日へ継続　'}
            {s.breaks>0 && <>原本の休憩 {duration(s.breaks)}</>}
          </Typography>}
        </Stack>
        {path && <AppButton LinkComponent={Link} href={path} variant={s.state==='pending' || s.state==='conflict' ? 'outlined' : 'text'} data-work-source={s.recordId}
          onClick={e=>{if (s.recordId && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) onSource(s.recordId);}}
          aria-description={(s.kind==='visit'?'提供記録':'内勤')+' '+clock(s.start)+'〜'+clock(s.end)}>原本を開く</AppButton>}
        </Stack>
        {reviewIndex>=0 && <AppButton variant="outlined" onClick={()=>{
          const target = document.getElementById('work-review-'+reviewIndex);
          if (target instanceof HTMLDetailsElement) {
            target.open = true;
            target.querySelector('summary')?.focus();
            target.scrollIntoView?.({block:'start'});
          }
        }}>この内勤の承認・差戻しへ</AppButton>}
        {s.claim && <ClaimReview source={s} day={day} staff={staff} operations={operations} enabled={enabled}/>}
      </Stack>;
    })}
    {day.sources.some(s=>s.state==='pending') &&
      <Typography variant="body2">未承認の原本は実働に含みません。承認後に自動で反映し、勤怠側で再承認する必要はありません。</Typography>}
    {day.sources.some(s=>s.state==='pending' && !workSourceHref(s,day.workDate,returnHref)) &&
      <Typography variant="body2">開けない原本は、原本の承認担当者に確認を依頼してください。</Typography>}
    {!day.sources.length ? <Typography variant="body2" color="text.secondary">提供・内勤の記録はありません。</Typography>
      : <Box component="details">
        <Typography component="summary" variant="body2" color="text.secondary">原本の版情報</Typography>
        {day.sources.map((source,index)=><Typography key={source.revision+index} variant="body2" sx={{overflowWrap:'anywhere'}}>
          {source.kind==='visit'?'提供記録':'内勤'}　{clock(source.start)}〜{clock(source.end)}　記録の版 {source.revision}
        </Typography>)}
      </Box>}
  </Stack>;
}

function SecondsFields({start,end,onStart,onEnd}:{start:string;end:string;onStart:(v:string)=>void;onEnd:(v:string)=>void}) {
  return <>
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing="0.75rem" sx={{'& > *':{flex:'1 1 12rem'}}}>
      <DateTimeField kind="time" required label="開始時刻" value={start} slotProps={{htmlInput:{step:1}}}
        onChange={e=>onStart(e.target.value)}/>
      <DateTimeField kind="time" required label="終了時刻" disabled={end==='24:00'} value={end==='24:00'?'00:00':end}
        slotProps={{htmlInput:{step:1}}} onChange={e=>onEnd(e.target.value)}/>
    </Stack>
    <SwitchField label="終了は翌日の0時（24時）" checked={end==='24:00'} onChange={e=>onEnd(e.target.checked?'24:00':'')}/>
  </>;
}

function LeaveForm({day,save,disabled,previous,heading=true,prefill}:{day:WorkDay;save:Submit;disabled:boolean;previous?:WorkEvent;heading?:boolean;prefill?:PrefillContext}) {
  const [lotId,setLot] = useState(previous?.leaveId ?? '');
  const [unit,setUnit] = useState<string>(previous?.unit ?? '');
  const [start,setStart] = useState(previous ? clock(previous.start) : '');
  const [end,setEnd] = useState(previous ? clock(previous.end) : '');
  const [reason,setReason] = useState('');
  const [prefillUnit,setPrefillUnit]=useState<string|null>(null);
  const [prefilled,setPrefilled]=useState(false);
  const [prefillSubmitted,setPrefillSubmitted]=useState(false);
  const lot = day.lots.find(l=>l.id===lotId);
  const lo = clockSeconds(start);
  const hi = clockSeconds(end);
  const supports=(l:WorkDay['lots'][number]|undefined,u:string)=>Boolean(l&&(u==='day'?l.full_day:u==='am'||u==='pm'?l.half_boundary:u==='hour'?l.hourly:false));
  function canApply(c:WorkActionPrefill){
    return !disabled&&!prefillSubmitted&&c.action==='leave'&&lotId===(previous?.leaveId??'')&&unit===(previous?.unit??'')&&
      start===(previous?clock(previous.start):'')&&end===(previous?clock(previous.end):'')&&!reason&&
      (!c.leave_id||supports(day.lots.find(l=>l.id.toLowerCase()===c.leave_id),c.unit));
  }
  function apply(c:WorkActionPrefill){
    if(c.action!=='leave'||!canApply(c))return;
    const selected=day.lots.find(l=>l.id.toLowerCase()===c.leave_id);
    setLot(selected?.id??'');setUnit(c.unit);setPrefillUnit(c.unit);setPrefilled(true);
    setStart(c.start===null?'':clock(c.start));setEnd(c.end===null?'':clock(c.end));setReason(c.reason);
  }
  const valid = lot && supports(lot,unit) && (unit!=='hour' || (lo<hi && (hi-lo)%3600===0)) && (!previous || reason.trim());
  return <Stack spacing={1.5}>
    {heading && <Typography component="h3" variant="subtitle1" fontWeight={500}>休暇</Typography>}
    {prefill&&<WorkActionPaste context={prefill} locked={disabled} canApply={canApply} apply={apply}/>}
    {day.lots.map(l=><Stack key={l.id}>
      <Typography variant="body2">{l.label}（{l.paid?'有給':'無給'}）　残り{duration(l.remaining*60)}　{dateShift(l.expires,-1)}まで</Typography>
      {l.hourly!==null && <Typography variant="body2">うち時間休 {duration(l.hourly*60)}</Typography>}
      {l.required!==null && <Typography variant="body2">{l.due}までの必要取得残 {l.required/2}日</Typography>}
    </Stack>)}
    {!day.lots.length ? <Typography variant="body2">この日に使える休暇がありません。付与期間・残数を担当者に確認してください。</Typography> : <>
      <SelectField label="使用する休暇" value={lotId} options={day.lots.map(l=>({value:l.id,label:l.label}))}
        onChange={v=>{setLot(v);const next=day.lots.find(l=>l.id===v);setUnit(prefillUnit&&supports(next,prefillUnit)?prefillUnit:'');setPrefillUnit(null);}}/>
      {lot && <SelectField label="取得単位" value={unit} onChange={setUnit}
        options={[{value:'day',label:'1日',disabled:!lot.full_day},
          {value:'am',label:'午前',disabled:!lot.half_boundary},{value:'pm',label:'午後',disabled:!lot.half_boundary},
          {value:'hour',label:'時間単位',disabled:!lot.hourly}]}/>}
      {unit==='hour' && <SecondsFields start={start} end={end} onStart={setStart} onEnd={setEnd}/>}
      {previous && <AppTextField label="再申請理由" required value={reason} onChange={e=>setReason(e.target.value)}/>}
      <AppButton variant="outlined" disabled={disabled || !valid || prefillSubmitted}
        onClick={()=>void (async()=>{
          const ok=await save({verb:previous?'resubmit':'submit',eventId:previous?.id,kind:'leave',leaveId:lotId,
            unit:unit==='hour'||unit==='am'||unit==='pm'?unit:'day', ...(unit==='hour'?{start:lo,end:hi}:{}),reason});
          if(ok&&prefilled)setPrefillSubmitted(true);
        })()}>
        {previous?'休暇を再申請':'休暇を申請'}
      </AppButton>
    </>}
  </Stack>;
}

function ManualForm({day,save,disabled,employee,approval,previous,heading=true,prefill}:{
  day:WorkDay;save:Submit;disabled:boolean;employee:boolean;approval:boolean;previous?:WorkEvent;heading?:boolean;prefill?:PrefillContext;
}) {
  const [duty,setDuty] = useState<string>(previous?.continued?'continue':'');
  const [kind,setKind] = useState<string>(previous?.kind ?? 'work');
  const [start,setStart] = useState(previous ? clock(previous.start) : '');
  const [end,setEnd] = useState(previous ? clock(previous.end) : '');
  const [reason,setReason] = useState('');
  const lo = clockSeconds(start);
  const hi = clockSeconds(end);
  const [prefilled,setPrefilled]=useState(false);
  const [prefillSubmitted,setPrefillSubmitted]=useState(false);
  const correctNonwork = employee && day.nonwork && kind==='work';
  const submitting = employee && (correctNonwork || approval || kind!=='work');
  const chooseDuty = kind==='work' && ((lo===0 && day.allowMidnight)
    || (day.previousDutyPin && lo<=(day.continuationUntil ?? 0)));
  function canApply(c:WorkActionPrefill){
    return !disabled&&!prefillSubmitted&&c.action==='manual'&&kind===(previous?.kind??'work')&&duty===(previous?.continued?'continue':'')&&
      start===(previous?clock(previous.start):'')&&end===(previous?clock(previous.end):'')&&!reason&&
      (!previous||c.work_kind===previous.kind)&&(!day.nonwork||c.work_kind==='work');
  }
  function apply(c:WorkActionPrefill){
    if(c.action!=='manual'||!canApply(c))return;
    setKind(c.work_kind);setStart(clock(c.start));setEnd(clock(c.end));setReason(c.reason);setPrefilled(true);
    // Existing continuity/overnight decision remains explicitly selected in Web.
  }
  const punches = day.history.filter(e => e.active && e.state==='confirmed' && (e.kind==='clock-in'||e.kind==='clock-out'));
  const submit = async () => {
    const ok=await save({
    verb:previous?'resubmit':'submit',eventId:previous?.id,kind:kind==='break'||kind==='subtract'?kind:'work',
    start:lo,end:hi,reason,
    ...(chooseDuty && duty==='continue'
      ? day.previousDutyPin ? {continuityPin:day.previousDutyPin} : {continueAtMidnight:true as const}
      : {}),
    ...(chooseDuty && duty==='separate' ? {separateDuty:true as const}:{}),
    });
    if(ok&&prefilled)setPrefillSubmitted(true);
  };
  return <Stack spacing="0.75rem">
    {heading && <Typography component="h3" variant="subtitle1" fontWeight={500}>{correctNonwork?'非勤務日の訂正申請':previous?'申請の訂正':'勤務の補完・訂正'}</Typography>}
    {correctNonwork && <Alert severity="info">実際に勤務した時間を入力してください。承認されると非勤務の確定が取り消され、勤務に反映されます。</Alert>}
    {prefill&&<WorkActionPaste context={prefill} locked={disabled} canApply={canApply} apply={apply}/>}
    {!previous && !correctNonwork && <SelectField label="補完・訂正内容" value={kind} options={manualOptions} onChange={setKind}/>}
    <Typography variant="body2" color="text.secondary">{kind==='work'
      ? '原本にない実働だけを追加します。打刻の間や訪問の空き時間は自動で計上されません。'
      : '対象の実働時間から指定した区間を除きます。提供記録と内勤の原本は変更されません。'}</Typography>
    {punches.length>0 && <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
      {punches.map(p=><AppButton key={p.id} variant="text" onClick={()=>{
        if (p.kind==='clock-in') setStart(clock(p.start)); else setEnd(clock(p.start));
      }}>{clock(p.start)}の{kinds[p.kind]}を使う</AppButton>)}
    </Stack>}
    <SecondsFields start={start} end={end} onStart={setStart} onEnd={setEnd}/>
    {chooseDuty && <SelectField label="前日の勤務との関係" slotProps={{inputLabel:{shrink:true}}}
      value={duty} onChange={setDuty} options={[
      {value:'continue',label:'前日から続く勤務'},
      {value:'separate',label:'別の勤務を開始'},
    ]}/>}
    {start && end && !(lo<hi) && <Alert severity="warning">終了は開始より後にしてください。</Alert>}
    <AppTextField required label="補完・訂正の理由" value={reason} onChange={e=>setReason(e.target.value)}
      slotProps={{inputLabel:{shrink:true},htmlInput:{maxLength:500}}}/>
    <AppButton disabled={disabled || prefillSubmitted || !reason.trim() || !(lo<hi) || Boolean(chooseDuty && !duty)} onClick={()=>void submit()}>
      {previous ? '訂正して再申請' : correctNonwork?'非勤務の訂正を申請':submitting?'勤務を申請':kind==='work'?'勤務を追加':'訂正を反映'}
    </AppButton>
  </Stack>;
}

function EventCard({day,item,employee,approval,save,disabled,prefill}:{
  day:WorkDay;item:WorkEvent;employee:boolean;approval:boolean;save:Submit;disabled:boolean;prefill?:Prefill;
}) {
  const [action,setAction] = useState<'remand'|'cancel'|'resubmit'|null>(null);
  const [reason,setReason] = useState('');
  const pending = item.active && item.state==='pending';
  const resubmit = item.active && (item.kind==='external'
    ? employee && item.mine && (item.state==='confirmed' || item.state==='remanded')
    : item.state==='remanded' && (employee ? item.mine : !(day.nonwork && item.kind==='work')));
  const cancel = item.active && item.kind!=='external' && item.state!=='cancelled' && (!employee || item.mine && item.state!=='confirmed');
  const title = (item.nonworkCorrection?'非勤務の訂正':kinds[item.kind])+' '+states[item.state]+(item.active?'':'（旧版）');
  return <Stack role="group" aria-label={title} spacing={1} sx={{overflowWrap:'anywhere'}}>
    <Typography variant="body2" fontWeight={500}>{title}</Typography>
    {pending && item.nonworkCorrection && day.nonwork && !employee &&
      <Alert severity="info">承認すると非勤務の確定を取り消し、申請された勤務を反映します。</Alert>}
    {item.start!==null && <Typography variant="body2">
      {clock(item.start)}{item.end!==null && <>〜{clock(item.end)}</>}
      {item.kind==='work' && <>　対象区間 {duration(item.seconds)}</>}
      {item.minutes!==null && <>　休暇 {duration(item.minutes*60)}</>}
    </Typography>}
    {item.continued && <Typography variant="body2">前日の勤務から継続</Typography>}
    {item.external && <ExternalEvidence items={item.external}/>}
    <Typography variant="body2">{item.reason}</Typography>
    <Typography variant="caption" color="text.secondary">{timestamp(item.at)}　{item.actor}</Typography>
    {!action && <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      {pending && !employee && <>
        <AppButton disabled={disabled} onClick={()=>void save({verb:'approve',eventId:item.id})}>申請を承認</AppButton>
        <AppButton disabled={disabled} intent="warning" variant="outlined" onClick={()=>setAction('remand')}>差戻し</AppButton>
      </>}
      {resubmit && <AppButton disabled={disabled} onClick={()=>setAction('resubmit')}>申請を直す</AppButton>}
      {cancel && <AppButton disabled={disabled} variant="text" intent="danger" onClick={()=>setAction('cancel')}>{kinds[item.kind]}を取り消す</AppButton>}
    </Stack>}
    {action==='resubmit' && (item.kind==='external' ? <ExternalForm save={save} disabled={disabled} previous={item}/> :
      item.kind==='leave' ? <LeaveForm day={day} previous={item} save={save} disabled={disabled} prefill={item.mine&&employee?pasteContext(prefill,day,'leave',item):undefined}/> :
      <ManualForm day={day} previous={item} save={save} disabled={disabled} employee={employee} approval={approval} prefill={item.mine&&employee?pasteContext(prefill,day,'manual',item):undefined}/>)}
    {(action==='remand'||action==='cancel') && <>
      <AppTextField required label={action==='remand'?'差戻しの理由':'取消理由'} value={reason} onChange={e=>setReason(e.target.value)}/>
      <AppButton intent="warning" disabled={disabled || !reason.trim()} onClick={()=>void save({verb:action,eventId:item.id,reason})}>
        {action==='remand'?'差し戻す':'取消を確定'}
      </AppButton>
    </>}
    {action && <AppButton variant="text" onClick={()=>setAction(null)}>戻る</AppButton>}
  </Stack>;
}

// Native disclosures keep the same mounted form and the same formal action.
// No new draft/approval paths; the user chooses when an optional form is needed.
function TaskDetails({label,children,initialOpen}:{label:string;children:ReactNode;initialOpen?:boolean}) {
  return <Box component="details" open={initialOpen||undefined} sx={{
    minWidth:0,
    '& > summary':{cursor:'pointer',minHeight:44,py:1,overflowWrap:'anywhere',fontWeight:500,color:'text.primary'},
  }}>
    <summary>{label}</summary>
    <Box sx={{pb:1,pt:0.5,minWidth:0}}>{children}</Box>
  </Box>;
}

export function DayDetails({day,staff,employee,approval,enabled,today,operations,canReviewInternal,onClose,returnHref,reviews,onSource,ruleSettingsHref,prefill}:{
  returnHref:string;
  onSource:(id:string)=>void;
  reviews:InternalReview[];
  onClose?:()=>void;
  canReviewInternal?:boolean;
  ruleSettingsHref?:string;
  prefill?:Prefill;
  day:WorkDay;staff:WorkStaff;employee:boolean;approval:boolean;enabled:boolean;today:string;operations:WorkOperations;
}) {
  const [note,setNote] = useState('');
  const candidatePrefill=employee&&staff.mine&&prefill?.staffId===staff.id?prefill:undefined;
  const save: Submit = command => day.pin ? operations.run([{
    label:staff.name+'　'+day.workDate,
    eventKind:'eventId' in command?day.history.find(e=>e.active&&e.id===command.eventId)?.kind:undefined,
    mutation:{operation:'event', staff:staff.id,employee,date:day.workDate,pin:day.pin,request:crypto.randomUUID(),command},
  }]) : Promise.resolve(false);
  const disabled = !enabled || operations.disabled;
  const complete = day.status==='ready';
  const canConfirm = day.pin && staff.manage && day.workDate<today && (day.reason==='unconfirmed'||day.reason==='planned');
  const pendingEvents = day.history.filter(e=>e.active && (e.state==='pending' || e.state==='remanded'));
  const history = day.history.filter(e=>!pendingEvents.includes(e));
  const pendingSources = day.sources.filter(s=>s.state==='pending');
  // Match the roster and calendar. A genuine pending future application or
  // conflict remains actionable, independent of the viewing month.
  const {pending,routine:upcoming} = workDayPresentation(day,today);
  const hasPunch = day.history.some(e=>e.active && e.state==='confirmed' && (e.kind==='clock-in'||e.kind==='clock-out'));
  const correctNonwork = employee && day.nonwork && !pendingEvents.some(e=>e.nonworkCorrection);
  const pendingEventCount = pendingEvents.filter(e=>e.state==='pending').length;
  const nextApproval = pendingSources.length && pendingEventCount ? '承認待ちの原本と申請を確認してください。' :
    pendingSources.length ? '承認待ちの原本を確認してください。承認後は自動で反映されます。' :
    pendingEventCount ? '承認待ちの申請を確認してください。' : workReason(day.reason);
  const canSupplement = enabled && day.pin && day.workDate<=today && (!day.nonwork || employee);
  const clockOut = staff.punch==='clock-in';
  const explicitBreak = day.restSeconds ?? 0;
  const interruptions = day.interruptedBreaks ?? [];
  const restCheck = (day.workedSeconds??0)>8*3600 ? 3600 : (day.workedSeconds??0)>6*3600 ? 2700 : 0;
  return <SectionCard>
    <Stack spacing={2} divider={<Divider/>}>
      <Stack spacing={1}>
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing={1}>
          {!employee && <Typography variant="body2" sx={{width:'100%','@container (min-width: 62rem)':{display:'none'}}}>
            {staff.name}（{staff.id.slice(-8)}）
          </Typography>}
          <Typography component="h2" variant="h6" tabIndex={-1}>{shortDate(day.workDate)}の勤務</Typography>
          <Typography variant="body2">{dayLabel(day,today)}</Typography>
          {day.holiday && <Typography variant="body2">法定休日</Typography>}
          {onClose && <Tooltip title="日別の内訳を閉じる">
            <IconButton sx={{ml:'auto'}} onClick={onClose} aria-label="日別の内訳を閉じる"><CloseIcon /></IconButton>
          </Tooltip>}
          {day.pairedDate && day.holidayKind && day.holidayKind!=='restore' &&
            <Typography variant="body2">{holidayLabels[day.holidayKind]}　{day.originalSide?'対応日':'元の休日'} {day.pairedDate}</Typography>}
        </Stack>
        {day.workedSeconds!==null && <Typography variant="h5" component="p" data-testid="day-worked">
          {complete?'実働':'反映済み'}　{duration(day.workedSeconds)}
        </Typography>}
        {upcoming ? <Typography variant="body2" color="text.secondary">
          {day.workDate===today?'本日の勤務です。勤務終了後に実績を確認してください。':'これからの勤務日です。勤務の有無を今確定する必要はありません。'}
        </Typography> : !complete ? <Alert severity="warning">
          {canConfirm ? (day.reason==='planned'?'予定がありますが、実績がありません。原本を先に確認してください。':'実際に勤務したかを確認してください。')
            : day.reason==='pending' ? nextApproval : workReason(day.reason)}
        </Alert> : <Typography variant="body2" color="text.secondary">
          {pending?'反映済みの実績と確認待ちを分けて確認してください。':'この日の実績は確認済みです。追加の承認は不要です。'}
        </Typography>}
        {day.reason==='rules' && ruleSettingsHref && <Stack alignItems="flex-start">
          <AppButton href={ruleSettingsHref}>勤務規則を確認</AppButton>
        </Stack>}
        {(explicitBreak>0 || interruptions.length>0) &&
          <Typography variant="body2">実働と重ならない休憩　{duration(explicitBreak)}</Typography>}
        {interruptions.length>0 && <>
          <Typography variant="body2">休憩と重なる勤務　{listIntervals(interruptions)}</Typography>
          {canReviewInternal && !employee && <AppButton variant="text" onClick={() => {
            const reviews = document.getElementById('work-internal-reviews');
            reviews?.focus();
            reviews?.scrollIntoView({block:'center'});
          }}>内勤の承認・差戻しへ</AppButton>}
        </>}
        {restCheck>explicitBreak && <Alert severity="warning">休憩の記録を確認してください。未記録の休憩は自動で差し引いていません。</Alert>}
        {employee && day.workDate===today && enabled && day.pin &&
          <AppButton disabled={disabled} onClick={()=>void save({verb:'submit',kind:clockOut?'clock-out':'clock-in'})}>
            {clockOut?'退勤を打刻':'出勤を打刻'}
          </AppButton>}
      </Stack>
      {day.pin && <Sources day={day} staff={staff} operations={operations} enabled={enabled}
        returnHref={returnHref} reviews={reviews} onSource={onSource}/>}
      {pendingEvents.length>0 && <Stack spacing={1.5}>
        <Typography component="h3" variant="subtitle1" fontWeight={500}>承認待ち・差戻しの申請</Typography>
        {pendingEvents.map(item=><EventCard key={item.id} day={day} item={item} employee={employee} approval={approval} save={save} disabled={disabled} prefill={candidatePrefill}/>)}
      </Stack>}
      {enabled && canConfirm && <Stack spacing={0.5}>
        <Typography variant="body2">実際に勤務した場合は原本または不足する勤務を確認し、勤務がなかった場合だけ非勤務を確定してください。</Typography>
        <TaskDetails label="勤務がなかった日を確定">
          <Stack spacing={1}>
            <AppTextField label="非勤務の理由" required={hasPunch} helperText={hasPunch?'打刻があるため理由が必要です。':'理由があれば入力してください。'}
              value={note} onChange={e=>setNote(e.target.value)}/>
            <AppButton disabled={disabled || (hasPunch && !note.trim())} onClick={()=>void save({verb:'submit',kind:'nonwork',reason:note})}>
              この日を非勤務にする
            </AppButton>
          </Stack>
        </TaskDetails>
      </Stack>}
      {canSupplement && (correctNonwork ?
        <ManualForm day={day} save={save} employee={employee} approval={approval} disabled={disabled} prefill={pasteContext(candidatePrefill,day,'manual')}/> :
        <TaskDetails label="勤務の補完・訂正" initialOpen={candidatePrefill?.action==='manual'}>
          <ManualForm day={day} save={save} employee={employee} approval={approval} disabled={disabled} heading={false} prefill={pasteContext(candidatePrefill,day,'manual')}/>
        </TaskDetails>)}
      {day.pin && <TaskDetails label="休暇を申請・確認" initialOpen={candidatePrefill?.action==='leave'}>
        <LeaveForm day={day} save={save} disabled={disabled} heading={false} prefill={pasteContext(candidatePrefill,day,'leave')}/>
      </TaskDetails>}
      {history.length>0 && <TaskDetails label="申請・打刻・訂正履歴">
        <Stack spacing={1.5}>
          {history.map(item=><EventCard key={item.id} day={day} item={item} employee={employee} approval={approval} save={save} disabled={disabled} prefill={candidatePrefill}/>)}
        </Stack>
      </TaskDetails>}
      {employee && day.pin && day.workDate<today && enabled && !day.history.some(h=>h.kind==='external' && h.active) &&
        <TaskDetails label="他社勤務の申告"><ExternalForm disabled={disabled} save={save}/></TaskDetails>}
      {staff.manage && <AppButton variant="text" href={workRecalculationHref(day.workDate,returnHref) ?? '/app/attendance-v2/recalculation?staff='+staff.id+'&day='+day.workDate}>
        この日の再計算状況
      </AppButton>}
    </Stack>
  </SectionCard>;
}
