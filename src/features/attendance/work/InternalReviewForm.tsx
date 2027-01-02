'use client';

import { useState } from 'react';
import { AppButton, AppTextField, DateTimeField, NumberField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { duration, jstInput, timestamp } from './format';
import type { InternalCommand, InternalReview } from './contract';
import { WorkNotice, useWorkOperations, type WorkOperations } from './WorkOperations';

function asInstant(value: string) {
  const ms = Date.parse(value + '+09:00');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

const decisions = {approve:'承認', remand:'差戻し', resubmit:'再申請'};
const secondStep = {htmlInput: {step: 1}};

export function InternalReviewForm({review, operations}: {review: InternalReview; operations: WorkOperations}) {
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState('');
  const [start, setStart] = useState(() => jstInput(review.startAt));
  const [end, setEnd] = useState(() => jstInput(review.endAt));
  const [hours, setHours] = useState(String(review.hours));
  const [rests, setRests] = useState<{start:string; end:string}[]>([]);
  const elapsed = (Date.parse(review.endAt) - Date.parse(review.startAt)) / 1000;
  const missing = Math.round(elapsed / 36) !== Math.round(review.hours * 100);
  const timeEntries = rests.map(r => ({startAt:asInstant(r.start), endAt:asInstant(r.end)}));
  const remainder = elapsed - timeEntries.reduce((s,r) => s+(Date.parse(r.endAt)-Date.parse(r.startAt))/1000,0);
  const canApprove = remainder > 0 && Math.round(remainder / 36) === Math.round(review.hours * 100);
  const active = review.review && review.status !== 'remanded';
  const save = (command: InternalCommand) => operations.run([{
    label: review.name + '　' + timestamp(review.startAt) + '　内勤' + decisions[command.verb],
    mutation: {operation:'internal', staff:review.staffId, record:review.id, request:crypto.randomUUID(), pin:review.pin, command},
  }]);
  return <Stack spacing={1.5} mt={1}>
    {review.history.length > 0 && <details open={review.status === 'remanded'}>
      <summary>内勤の承認・訂正履歴（{review.history.length}件）</summary>
      {review.history.map(h => <Typography key={h.at} variant="body2" sx={{overflowWrap:'anywhere'}}>
        {timestamp(h.at)}　{decisions[h.verb]}　{h.reason}
        {h.verb === 'resubmit' && <>　変更前 {timestamp(h.beforeStart)}〜{timestamp(h.beforeEnd)}（{h.beforeHours}時間）</>}
        {h.breakSeconds > 0 && <>　休憩 {duration(h.breakSeconds)}</>}
      </Typography>)}
    </details>}
    {active && review.status === 'pending' && missing && !returning && <>
      <Alert severity="warning">開始から終了までが{duration(elapsed)}です。申告の{review.hours}時間と異なるため、実際の休憩を記録するか、差し戻してください。</Alert>
      {rests.map((rest,index) => <Stack direction={{xs:'column',md:'row'}} key={index} spacing={1}>
        <DateTimeField label="休憩開始（日本時間）" value={rest.start} slotProps={secondStep}
          onChange={e => setRests(rests.map((r,i) => i===index ? {...r,start:e.target.value} : r))}/>
        <DateTimeField label="休憩終了（日本時間）" value={rest.end} slotProps={secondStep}
          onChange={e => setRests(rests.map((r,i) => i===index ? {...r,end:e.target.value} : r))}/>
        <AppButton intent="secondary" variant="text" onClick={() => setRests(rests.filter((_,i) => i!==index))}>除く</AppButton>
      </Stack>)}
      <AppButton variant="outlined" disabled={operations.disabled || rests.length >= 32}
        onClick={() => setRests([...rests,{start:'',end:''}])}>休憩を追加</AppButton>
    </>}
    {review.resubmit && <Stack spacing={1.5}>
      <DateTimeField label="内勤開始（日本時間）" slotProps={secondStep} value={start} onChange={e => setStart(e.target.value)} />
      <DateTimeField label="内勤終了（日本時間）" slotProps={secondStep} value={end} onChange={e => setEnd(e.target.value)} />
      <NumberField label="内勤時間" value={hours} onChange={e => setHours(e.target.value)} slotProps={{htmlInput:{min:0.01,max:24,step:0.01}}}/>
    </Stack>}
    {(returning || review.resubmit) && <AppTextField label={returning ? '差戻し理由' : '訂正理由'} required
      value={reason} onChange={e => setReason(e.target.value)} slotProps={{htmlInput:{maxLength:500}}}/>}
    <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
      {active && !returning && review.status === 'pending' &&
        <AppButton disabled={operations.disabled || !canApprove} onClick={() => void save({verb:'approve', breaks:timeEntries})}>内勤を承認</AppButton>}
      {active && !returning && <AppButton variant="outlined" intent="warning" disabled={operations.disabled}
        onClick={() => setReturning(true)}>内勤を差し戻す</AppButton>}
      {active && returning && <>
        <AppButton intent="warning" disabled={operations.disabled || !reason.trim()}
          onClick={() => void save({verb:'remand',reason})}>差戻しを確定</AppButton>
        <AppButton variant="text" onClick={() => setReturning(false)}>戻る</AppButton>
      </>}
      {review.resubmit && <AppButton disabled={operations.disabled || !reason.trim() || !start || !end || start>=end || !(Number(hours)>0)}
        onClick={() => void save({verb:'resubmit', startAt:asInstant(start), endAt:asInstant(end), hours:Number(hours), reason})}>内勤を再申請</AppButton>}
    </Stack>
  </Stack>;
}

export function InternalHistoryReview({organizationId, review}: {organizationId:string;review:InternalReview}) {
  const operations = useWorkOperations(organizationId);
  return <>
    <InternalReviewForm key={review.pin} operations={operations} review={review}/>
    <WorkNotice operations={operations}/>
  </>;
}
