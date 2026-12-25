'use client';
import { useActionState, useState } from 'react';
import { AppButton, AppTextField, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { SchedulePlanSummary } from '@/features/attendance-v2/schedule/SchedulePlanSummary';
import type { ScheduleAbsenceCardView, ScheduleOutcome } from './scheduleWorkbench';
type Action=(prior:ScheduleOutcome,form:FormData)=>Promise<ScheduleOutcome>;
const unavailable:Action=async()=> 'unavailable';
export function ScheduleAbsenceCard({ view, action, readback }: Readonly<{view:ScheduleAbsenceCardView;action?:Action;readback:string}>) {
  const [open,setOpen]=useState(false);
  const [outcome,dispatch,pending]=useActionState<ScheduleOutcome,FormData>(async (prior,form) => {
    if (prior !== 'idle') return prior;
    try { return await (action ?? unavailable)(prior,form); }
    catch { return 'unknown'; }
  },'idle');
  const review=view.action==='confirm-absence';
  const text:Record<Exclude<ScheduleOutcome,'idle'>,string>={
    proposed:'予定なしの候補を登録しました。独立確定されるまで確定版は変わりません。',
    confirmed:'予定なしを独立確定しました。実働なし、休日、給与ゼロを意味しません。',
    unavailable:'保留です。現在の担当権限、シフトの割当、確認済みの版を確認してください。',
    unknown:'処理結果を確認できません。再送せず、現在の版を読み直してください。',
  };
  return <SectionCard><Stack spacing={1.5}>
    <Typography component="h2" variant="subtitle1">{view.workerLabel} / {view.officeLabel}</Typography>
    <Typography variant="body2">現在のV1に確認できる担当シフトがありません。未登録と、人間確認済みの「予定なし」は区別します。</Typography>
    {view.previous ? <SchedulePlanSummary title={'最新の確定版（版 '+view.previous.version+'）'} plan={view.previous.plan}/>
      : <Alert severity="info">この日の勤務予定は未確定です。</Alert>}
    {review && <Alert severity="info">別の担当者の「予定なし」候補：{view.reason}</Alert>}
    {review && !view.canReauthenticateWithPassword && <Alert severity="warning">独立確定にはパスワードによる本人確認が必要です。</Alert>}
    {action && outcome==='idle' && !open && <AppButton onClick={()=>setOpen(true)}>{review?'予定なしの独立確定を開く':'予定なしの候補を作成'}</AppButton>}
    {action && outcome==='idle' && open && <Stack component="form" action={dispatch} spacing={1.5} aria-label={review?'予定なしの独立確定':'予定なしの提案'}>
      <input type="hidden" name="intent" value={review?'confirm-absence':'propose-absence'}/>
      <Typography variant="body2">{review?'参加する予定がないことを根拠と照合し、別の担当者として確定します。'
        :'対象日の業務予定を確認してから候補を提案します。シフトに行がないという理由だけでは確定しません。'}</Typography>
      {review
        ? <AppTextField name="password" label="現在のパスワード" type="password" autoComplete="current-password" required disabled={pending}
          slotProps={{htmlInput:{maxLength:1024}}}/>
        : <AppTextField name="reason" label="予定なしの確認根拠・理由" multiline minRows={2} required disabled={pending}
          slotProps={{htmlInput:{maxLength:500}}}/>}
      <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
        <AppButton type="submit" disabled={pending}>{pending?'確認中':review?'予定なしを独立確定':'予定なしを提案'}</AppButton>
        <AppButton type="button" variant="outlined" disabled={pending} onClick={()=>setOpen(false)}>やめる</AppButton>
      </Stack>
    </Stack>}
    {outcome!=='idle' && <><Alert severity={outcome==='proposed'||outcome==='confirmed'?'success':'info'} role="status">{text[outcome]}</Alert>
      <AppButton href={readback} variant="outlined">現在の予定を読み直す</AppButton></>}
  </Stack></SectionCard>;
}
