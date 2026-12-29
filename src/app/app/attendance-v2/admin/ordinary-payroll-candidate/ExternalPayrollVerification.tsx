'use client';
import { useActionState, useEffect, useRef } from 'react';
import type {ActionResult} from '@/types/actionResult';
import {readActionResult} from '@/utils/actionResult';
import {AppButton,AppTextField,PageSection} from '@/components/ui';
import {Alert,Box,Stack,Typography} from '@/components/ui/mui';
import type {ExternalVerificationReply,ExternalVerificationView} from '@/features/attendance-v2/ordinary-payroll-candidate/externalPayrollVerificationWeb';
const actions={review:'独立確認を記録',finalize:'検証用に確定',release:'発行を承認',issue:'検証結果を発行',retrieve:'検証結果を取得'};
const steps={review:'根拠の独立確認',finalize:'検証用の確定',release:'発行の承認',issue:'発行',retrieve:'取得'};
const messages={held:'現在の根拠・権限・期限を確認してください。',unknown:'操作結果を確認できません。再送せず、担当案件を読み直してください。',
  reviewed:'独立確認を記録しました。別の担当者が引き継ぎます。',finalized:'検証用結果を確定しました。',released:'発行を承認しました。',issued:'発行を記録しました。',retrieved:'検証用結果を取得しました。'};
export function ExternalPayrollVerification({view,reference,submitAction}:Readonly<{view:ExternalVerificationView;reference:string;submitAction:(form:FormData)=>Promise<ActionResult<ExternalVerificationReply>>}>){
  const [out,submit,pending]=useActionState<ExternalVerificationReply|null,FormData>(async(previous,form)=>{
    if(previous)return previous;
    try{return await readActionResult(submitAction(form));}catch{return {status:'unknown'};}
  },null);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => { if (out) result.current?.focus(); }, [out]);
  const warning = out?.status === 'held' || out?.status === 'unknown';
  const password=view.stage!=='issue'&&view.stage!=='retrieve';
  return <PageSection component="section"><Stack spacing={1.5}>
    <Typography component="h2" variant="h6">確認済み外部算定結果の検証</Typography>
    <Alert severity="info">合成結果の検証専用です。内部計算は比較のみ。正式給与・支払・外部送信はできません。</Alert>
    <Typography sx={{overflowWrap:'anywhere'}}>対象の照合番号 {reference}</Typography>
    <Typography>勤怠締め版 {view.sealVersion} ／ 今回の担当は{steps[view.stage]}です。</Typography>
    {!out&&view.grossYen!==null&&view.workedSeconds!==null&&<Typography sx={{overflowWrap:'anywhere'}}>外部結果の実働は {view.workedSeconds.toLocaleString('ja-JP')} 秒、総支給額 {view.grossYen.toLocaleString('ja-JP')} 円（検証用）</Typography>}
    {out?<><Alert ref={result} tabIndex={-1} severity={warning?'warning':'success'} role={warning?'alert':'status'}>{messages[out.status]}</Alert>
      {out.status==='retrieved'&&<Typography sx={{overflowWrap:'anywhere'}}>検証明細 {out.document.recordId}、勤怠締め版 {out.document.sealVersion}、実働 {out.document.workedSeconds.toLocaleString('ja-JP')} 秒、総支給額 {out.document.grossYen.toLocaleString('ja-JP')} 円。</Typography>}
      <AppButton variant="outlined" intent="secondary" onClick={()=>window.location.reload()}>状況を読み直す</AppButton></>:
      view.progress!=='pending'?<Typography role="status">{view.progress==='waiting'?'前の手続きの完了待ちです。':'担当手続きは完了しています。'}</Typography>:
      password&&!view.canReauthenticateWithPassword?<Alert severity="warning">パスワードによる本人確認が必要です。</Alert>:
      <Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
        {password&&<AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>}
        <AppButton type="submit" loading={pending} sx={{minHeight:44}}>{actions[view.stage]}</AppButton>
      </Stack></Box>}
  </Stack></PageSection>;
}
