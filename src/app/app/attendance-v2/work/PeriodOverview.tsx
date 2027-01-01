'use client';

import { useState } from 'react';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField, CheckboxGroupField, SectionCard } from '@/components/ui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import type { InternalReview, WorkMutation, WorkPeriod, WorkStaff } from '@/features/attendance/work/contract';
import { clock, dateShift, duration, nonworkCandidate, shortDate, timestamp, workReason } from '@/features/attendance/work/format';
import type { WorkOperations } from '@/features/attendance/work/WorkOperations';

type Target = {id:string; pin:string; label:string; build:(reason:string) => WorkMutation};

function choices(staff: WorkStaff, reviews: InternalReview[], today: string) {
  const noWork: Target[] = [];
  const pending: Target[] = [];
  for (const d of staff.days) {
    const pin = d.pin;
    if (!staff.manage || !pin) continue;
    if (nonworkCandidate(d,today)) noWork.push({
      id:d.workDate,pin,label:shortDate(d.workDate)+(d.plannedSeconds ? ' 予定'+duration(d.plannedSeconds) : ''),
      build: reason => ({operation:'event',staff:staff.id,employee:false,date:d.workDate,pin,
        request:crypto.randomUUID(),command:{verb:'submit',kind:'nonwork',reason}}),
    });
    for (const e of d.history) {
      // Contract order and the individual outside intervals require the
      // detailed day view. Do not approve an unseen outside declaration.
      if (!e.active || e.state!=='pending' || e.kind==='external') continue;
      const kind = e.nonworkCorrection && d.nonwork ? '非勤務を取り消して勤務に訂正' :
        e.kind==='work' ? '補完' : e.kind==='break' ? '休憩' : e.kind==='leave' ? '休暇' : '短縮';
      pending.push({id:e.id,pin,label:shortDate(d.workDate)+' '+kind+' '+clock(e.start)+'〜'+clock(e.end)+' '+(e.reason || ''),
        build: reason => ({operation:'event',staff:staff.id,employee:false,date:d.workDate,pin,request:crypto.randomUUID(),
          command:{verb:reason ? 'remand':'approve',eventId:e.id,reason}})});
    }
  }
  for (const row of reviews) {
    if (!row.review || row.status!=='pending' || row.staffId!==staff.id) continue;
    pending.push({id:row.id,pin:row.pin,label:'内勤原本　'+timestamp(row.startAt)+'〜'+timestamp(row.endAt)+'（'+row.hours+'時間）',
      build: reason => ({operation:'internal',staff:staff.id,record:row.id,request:crypto.randomUUID(),pin:row.pin,
        command:reason ? {verb:'remand',reason} : {verb:'approve'}})});
  }
  return {noWork,pending};
}

function Selection({subject, options, operations, mode}:{
  subject:string; options:Target[]; operations:WorkOperations; mode:'nonwork'|'pending';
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
      message:<>{subject}　{targets.length}件
        <Box component="ul" tabIndex={0} aria-label="一括操作の対象" sx={{pl:2,maxHeight:230,overflow:'auto',overflowWrap:'anywhere'}}>
          {targets.map(t=><li key={t.id}>{t.label}</li>)}
        </Box></>,
      confirmText:action,
    })) return;
    // A partial success cannot be submitted as the same batch again.
    setSelected([]);
    setReason('');
    await operations.run(targets.map(t=>({label:action+'　'+subject+'　'+t.label,mutation:t.build(verb==='approve'?'':reason)})));
  }
  return <Stack spacing={1.5}>
    <Stack direction="row" alignItems="center" flexWrap="wrap">
      <Typography variant="subtitle1" fontWeight={500}>{nonwork?'非勤務の一括確認':'承認待ちの一括処理'}（{targets.length}件選択）</Typography>
      <AppButton variant="text" disabled={operations.disabled}
        onClick={()=>setSelected(targets.length ? [] : options.slice(0,100).map(t=>t.id))}>
        {targets.length ? '選択を解除' : options.length>100 ? '先頭100件を選択' : nonwork ? '未確認日を選択' : '承認待ちを選択'}
      </AppButton>
    </Stack>
    <Box sx={{maxHeight:220,overflow:'auto',overflowWrap:'anywhere',
      '& .MuiFormControlLabel-root':{ml:0,mr:1,maxWidth:'100%'}}}>
      <CheckboxGroupField options={options} row={nonwork} value={selected} onChange={setSelected}
        getOptionValue={t=>t.id} getOptionLabel={t=>t.label} disabled={operations.disabled}/>
    </Box>
    {targets.length>100 && <Alert severity="warning">一度に処理できる件数は100件です。</Alert>}
    {targets.length>0 && <AppTextField label={nonwork?'非勤務の理由':'差戻し理由'}
      helperText={nonwork?'打刻がある場合は必須です。':'差し戻す場合のみ入力してください。'}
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
      <Selection key={noWork.map(t=>t.id+':'+t.pin).join('/')} subject={staffLabel(staff)} options={noWork} operations={operations} mode="nonwork"/>
      <Selection key={pending.map(t=>t.id+':'+t.pin).join('/')} subject={staffLabel(staff)} options={pending} operations={operations} mode="pending"/>
    </Stack>
  </SectionCard>;
}

function staffLabel(staff:WorkStaff) {
  return staff.name+'（'+staff.id.slice(-8)+'）';
}

export function BulkRosterActions({roster,reviews,today,operations,start,end}:{
  roster:WorkStaff[];reviews:InternalReview[];today:string;operations:WorkOperations;start:string;end:string;
}) {
  const [selected,setSelected] = useState<string[]>([]);
  const available = roster.map(staff=>({staff,...choices(staff,reviews,today)}))
    .filter(t=>t.noWork.length || t.pending.length);
  if (!available.length) return null;
  const chosen = available.filter(t=>selected.includes(t.staff.id));
  const combine = (key:'noWork'|'pending') => chosen.flatMap(t=>t[key].map(option=>({
    ...option,id:t.staff.id+'/'+option.id,label:staffLabel(t.staff)+'　'+option.label,
  })));
  const off = combine('noWork');
  const waiting = combine('pending');
  const scope = start+'〜'+dateShift(end,-1)+'　'+chosen.length+'人';
  return <details>
    <summary>複数職員の非勤務・内勤承認</summary>
    <Stack spacing={1.5}>
      <Typography variant="body2">表示中の職員を選び、対象日や内勤を確認してください。補完や休暇の申請は職員ごとに詳細で確認できます。</Typography>
      <CheckboxGroupField label="対象職員" options={available} value={selected} onChange={setSelected}
        getOptionValue={t=>t.staff.id} getOptionLabel={t=>staffLabel(t.staff)} disabled={operations.disabled}/>
      {chosen.length>0 && <Typography variant="subtitle2">{scope}</Typography>}
      <Selection key={'off/'+off.map(t=>t.id+':'+t.pin).join('/')} options={off} subject={scope} operations={operations} mode="nonwork"/>
      <Selection key={'review/'+waiting.map(t=>t.id+':'+t.pin).join('/')} options={waiting} subject={scope} operations={operations} mode="pending"/>
    </Stack>
  </details>;
}

function Overview({period}:{period:Pick<WorkPeriod,'officeOnly'|'overtimeSeconds'|'over60Seconds'|'nightSeconds'|'holidaySeconds'|'paidLeaveSeconds'>}) {
  return <Typography variant="body2">{period.officeOnly ? 'この事業所の時間を表示しています。' :
    <>時間外 {duration(period.overtimeSeconds)}　月60時間超 {duration(period.over60Seconds)}　</>}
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
    if (!await confirm({title:action, message:staffLabel(staff)+'　'+start+'〜'+dateShift(end,-1)+'　実働 '+duration(period.workedSeconds),
      confirmText:'締めを確定'})) return;
    await operations.run([{label:staffLabel(staff)+'　'+start+'〜'+dateShift(end,-1)+'　'+action, mutation:{operation:'close',staff:staff.id,request:crypto.randomUUID(),
      pin:period.pin,prior:last?.id ?? '',start,end,reason}}]);
  }
  return <SectionCard>
    <Stack spacing={1.5}>
      <Typography id="work-period" tabIndex={-1} component="h2" variant="h6">勤務の締め</Typography>
      <Typography>{start}〜{dateShift(end,-1)}　{staff.days.length}日間</Typography>
      {ready ? <>
        <Typography data-testid="work-total" variant="h6">対象期間の実働　{duration(period.workedSeconds)}</Typography>
        <Overview period={period}/>
        {!period.officeOnly && <Typography variant="body2">日超 {duration(period.dailySeconds)}　追加の週超 {duration(period.additionalWeeklySeconds)}</Typography>}
      </> : <Alert severity="warning">
        {checkDate && <AppButton variant="text" onClick={()=>onDay(checkDate)}>{checkDate}</AppButton>}
        {workReason(period.reason)}
        {period.reason==='rules' && canConfigure && <AppButton variant="text" href="/app/attendance-v2/settings/work">勤務規則を確認</AppButton>}
      </Alert>}
      {last?.current ? <Typography>締め済み（第{last.version}版）</Typography> : last &&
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
