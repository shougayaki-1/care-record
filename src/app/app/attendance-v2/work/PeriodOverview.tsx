'use client';

import { useState } from 'react';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField, CheckboxGroupField, SectionCard } from '@/components/ui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import type { InternalReview, WorkDay, WorkMutation, WorkPeriod, WorkStaff } from '@/features/attendance/work/contract';
import { clock, dateShift, duration, nonworkCandidate, shortDate, timestamp, workReason } from '@/features/attendance/work/format';
import type { WorkOperations } from '@/features/attendance/work/WorkOperations';

type Target = {id:string; label:string; build:(reason:string) => WorkMutation};

function choices(staff: WorkStaff, reviews: InternalReview[], today: string) {
  const noWork: Target[] = [];
  const pending: Target[] = [];
  for (const d of staff.days) {
    const pin = d.pin;
    if (!staff.manage || !pin) continue;
    if (nonworkCandidate(d,today)) noWork.push({
      id:d.workDate, label:shortDate(d.workDate)+(d.plannedSeconds ? ' 予定'+duration(d.plannedSeconds) : ''),
      build: reason => ({operation:'event',staff:staff.id,employee:false,date:d.workDate,pin,
        request:crypto.randomUUID(),command:{verb:'submit',kind:'nonwork',reason}}),
    });
    for (const e of d.history) {
      // Contract order and the individual outside intervals require the
      // detailed day view. Do not approve an unseen outside declaration.
      if (!e.active || e.state!=='pending' || e.kind==='external') continue;
      const kind = e.kind==='work' ? '補完' : e.kind==='break' ? '休憩' : e.kind==='leave' ? '休暇' : '短縮';
      pending.push({id:e.id,label:shortDate(d.workDate)+' '+kind+' '+clock(e.start)+'〜'+clock(e.end)+' '+(e.reason || ''),
        build: reason => ({operation:'event',staff:staff.id,employee:false,date:d.workDate,pin,request:crypto.randomUUID(),
          command:{verb:reason ? 'remand':'approve',eventId:e.id,reason}})});
    }
  }
  for (const row of reviews) {
    if (!row.review || row.status!=='pending' || row.staffId!==staff.id) continue;
    pending.push({id:row.id,label:'内勤　'+timestamp(row.startAt)+'〜'+timestamp(row.endAt)+'（'+row.hours+'時間）',
      build: reason => ({operation:'internal',staff:staff.id,record:row.id,request:crypto.randomUUID(),pin:row.pin,
        command:reason ? {verb:'remand',reason} : {verb:'approve'}})});
  }
  return {noWork,pending};
}

function Selection({staff, options, operations, mode}:{
  staff:WorkStaff; options:Target[]; operations:WorkOperations; mode:'nonwork'|'pending';
}) {
  const [selected,setSelected] = useState<string[]>([]);
  const [reason,setReason] = useState('');
  const confirm = useConfirm();
  const targets = options.filter(t => selected.includes(t.id));
  const nonwork = mode==='nonwork';
  const disabled = operations.disabled || targets.length===0 || targets.length>100;
  if (!options.length) return null;
  async function submit(verb: 'nonwork'|'approve'|'remand') {
    const action = verb==='nonwork' ? '非勤務を確定' : verb==='approve' ? '選択分を承認' : '選択分を差し戻す';
    if (!await confirm({
      title:action,
      message:<>{staff.name}　{targets.length}件
        <Box component="ul" sx={{pl:2,maxHeight:230,overflow:'auto',overflowWrap:'anywhere'}}>
          {targets.map(t=><li key={t.id}>{t.label}</li>)}
        </Box></>,
      confirmText:action,
    })) return;
    const ok = await operations.run(targets.map(t=>({label:staff.name+'　'+t.label,mutation:t.build(verb==='approve'?'':reason)})));
    if (ok) {setSelected([]); setReason('');}
  }
  return <Stack spacing={1.5}>
    <Stack direction="row" alignItems="center" flexWrap="wrap">
      <Typography variant="subtitle1" fontWeight="bold">{nonwork?'非勤務の一括確認':'承認待ちの一括処理'}（{targets.length}件選択）</Typography>
      <AppButton variant="text" disabled={operations.disabled}
        onClick={()=>setSelected(targets.length===options.length ? [] : options.slice(0,100).map(t=>t.id))}>
        {targets.length===options.length ? '選択を解除' : nonwork ? '未確認日を選択' : '承認待ちを選択'}
      </AppButton>
    </Stack>
    <Box sx={{maxHeight:220,overflow:'auto',overflowWrap:'anywhere'}}>
      <CheckboxGroupField options={options} row={nonwork} value={selected} onChange={setSelected}
        getOptionValue={t=>t.id} getOptionLabel={t=>t.label} disabled={operations.disabled}/>
    </Box>
    {targets.length>100 && <Alert severity="warning">一度に処理できる件数は100件です。</Alert>}
    {targets.length>0 && <AppTextField label={nonwork?'非勤務の理由（打刻がある場合は必須）':'差戻し理由（差戻しの場合のみ）'}
      value={reason} onChange={e=>setReason(e.target.value)} slotProps={{htmlInput:{maxLength:500}}}/>}
    <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
      <AppButton disabled={disabled} onClick={()=>void submit(nonwork?'nonwork':'approve')}>
        {nonwork?'選択した日を非勤務にする':'選択した申請を承認'}
      </AppButton>
      {!nonwork && <AppButton variant="outlined" intent="warning" disabled={disabled || !reason.trim()}
        onClick={()=>void submit('remand')}>選択した申請を差し戻す</AppButton>}
    </Stack>
  </Stack>;
}

export function BulkConfirmation({staff,reviews,today,operations}:{staff:WorkStaff;reviews:InternalReview[];today:string;operations:WorkOperations}) {
  const {noWork,pending} = choices(staff,reviews,today);
  if (!noWork.length && !pending.length) return null;
  return <SectionCard>
    <Stack spacing={2}>
      <Selection key={noWork.map(t=>t.id).join('/')} staff={staff} options={noWork} operations={operations} mode="nonwork"/>
      <Selection key={pending.map(t=>t.id).join('/')} staff={staff} options={pending} operations={operations} mode="pending"/>
    </Stack>
  </SectionCard>;
}

function Overview({period}:{period:Pick<WorkPeriod,'overtimeSeconds'|'over60Seconds'|'nightSeconds'|'holidaySeconds'|'paidLeaveSeconds'>}) {
  return <Typography variant="body2">時間外 {duration(period.overtimeSeconds)}　月60時間超 {duration(period.over60Seconds)}　
    深夜 {duration(period.nightSeconds)}　法定休日 {duration(period.holidaySeconds)}　有給休暇 {duration(period.paidLeaveSeconds)}</Typography>;
}

function difference(current:number,previous:number) {
  return (current>previous?'＋':'')+duration(current-previous);
}

export function PeriodOverview({staff,period,start,end,operations,enabled,canConfigure,onDay}:{
  staff:WorkStaff;period:WorkPeriod;start:string;end:string;operations:WorkOperations;enabled:boolean;
  canConfigure:boolean;onDay:(date:string)=>void;
}) {
  const [reason,setReason] = useState('');
  const confirm = useConfirm();
  const last = period.history[0];
  const action = last ? '訂正後の勤務を締める' : '勤務を締める';
  const ready = period.status==='ready';
  const checkDate = period.checkDate;
  async function seal() {
    if (!await confirm({title:action, message:staff.name+'　'+start+'〜'+dateShift(end,-1)+'　実働 '+duration(period.workedSeconds),
      confirmText:'締めを確定'})) return;
    await operations.run([{label:staff.name+'　'+action, mutation:{operation:'close',staff:staff.id,request:crypto.randomUUID(),
      pin:period.pin,prior:last?.id ?? '',start,end,reason}}]);
  }
  return <SectionCard>
    <Stack spacing={1.5}>
      <Typography component="h2" variant="h6">勤務の締め</Typography>
      <Typography>{start}〜{dateShift(end,-1)}　{staff.days.length}日間</Typography>
      {ready ? <>
        <Typography data-testid="work-total" variant="h6">対象期間の実働　{duration(period.workedSeconds)}</Typography>
        <Overview period={period}/>
        <Typography variant="body2">日超 {duration(period.dailySeconds)}　追加の週超 {duration(period.additionalWeeklySeconds)}</Typography>
      </> : <Alert severity="warning">
        {checkDate && <AppButton variant="text" onClick={()=>onDay(checkDate)}>{checkDate}</AppButton>}
        {workReason(period.reason)}
        {period.reason==='rules' && canConfigure && <AppButton variant="text" href="/app/attendance-v2/settings/work">勤務規則を確認</AppButton>}
      </Alert>}
      {last?.current ? <Alert severity="success">締め済み（第{last.version}版）</Alert> : last &&
        <Alert severity="warning">締め後に変更があります。{ready && period.workedSeconds !== null &&
          <>前回との差　{difference(period.workedSeconds,last.workedSeconds)}</>}</Alert>}
      {enabled && ready && !last?.current && <>
        {last && <AppTextField required label="締め直す理由" value={reason} onChange={e=>setReason(e.target.value)}
          slotProps={{htmlInput:{maxLength:500}}}/>}
        <AppButton disabled={operations.disabled || Boolean(last && !reason.trim())} onClick={()=>void seal()}>{action}</AppButton>
      </>}
      {period.history.map((h,i)=><details key={h.id} open={i===0}>
        <summary>{h.current?'現在':'過去'}の締め　第{h.version}版　実働 {duration(h.workedSeconds)}</summary>
        <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>{timestamp(h.at)}　{h.actor}　{h.reason}</Typography>
        <Overview period={h}/>
        {h.previousSeconds!==null && <Typography variant="body2">差分　{difference(h.workedSeconds,h.previousSeconds)}</Typography>}
        {h.changes.map(c => <Typography variant="body2" key={c.workDate}>{c.workDate}　{duration(c.before)} → {duration(c.after)}</Typography>)}
      </details>)}
    </Stack>
  </SectionCard>;
}

export function summaryOf(days:WorkDay[]) {
  const confirmed = days.filter(d=>d.status==='ready');
  const held = days.filter(d=>d.status==='held').length;
  const seconds = confirmed.reduce((sum,d)=>sum+(d.workedSeconds??0),0);
  return (confirmed.length ? '確認済み '+duration(seconds) : '確認済み実績なし') + '　要確認 '+held+'日';
}
