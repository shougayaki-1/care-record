'use client';
import {useActionState} from 'react';
import type {ActionResult} from '@/types/actionResult';
import {readActionResult} from '@/utils/actionResult';
import {AppButton,AppTextField,PageSection} from '@/components/ui';
import {Alert,Box,Stack,Typography} from '@/components/ui/mui';
import type {ExternalVerificationReply,ExternalVerificationView} from '@/features/attendance-v2/ordinary-payroll-candidate/externalPayrollVerificationWeb';
const actions={review:'外部結果の根拠を独立確認',finalize:'外部結果を検証用として確定',release:'検証結果の発行を承認',issue:'検証結果を発行',retrieve:'発行済み検証結果を取得'};
const messages={held:'現在の根拠・権限・期限を確認してください。',unknown:'操作結果を確認できません。再送せず、担当案件を読み直してください。',
  reviewed:'独立確認を記録しました。別の担当者が引き継ぎます。',finalized:'検証用結果を確定しました。',released:'発行を承認しました。',issued:'発行を記録しました。',retrieved:'検証用結果を取得しました。'};
export function ExternalPayrollVerification({view,reference,submitAction}:Readonly<{view:ExternalVerificationView;reference:string;submitAction:(form:FormData)=>Promise<ActionResult<ExternalVerificationReply>>}>){
  const [out,submit,pending]=useActionState<ExternalVerificationReply|null,FormData>(async(previous,form)=>{
    if(previous)return previous;
    try{return await readActionResult(submitAction(form));}catch{return {status:'unknown'};}
  },null);
  const password=view.stage!=='issue'&&view.stage!=='retrieve';
  return <PageSection component="section"><Stack spacing={1.5}>
    <Typography component="h2" variant="h6">確認済み外部算定結果の検証</Typography>
    <Alert severity="info">合成結果の検証専用です。内部計算は比較のみ。正式給与・支払・外部送信はできません。</Alert>
    <Typography>対象の照合番号 {reference}</Typography>
    {view.grossYen!==null&&view.workedSeconds!==null&&<Typography>外部結果：実働 {view.workedSeconds.toLocaleString('ja-JP')} 秒、総支給額 {view.grossYen.toLocaleString('ja-JP')} 円（検証用）</Typography>}
    {out?<><Alert severity={out.status==='held'||out.status==='unknown'?'warning':'success'} role="status">{messages[out.status]}</Alert>
      {out.status==='retrieved'&&<Typography sx={{overflowWrap:'anywhere'}}>検証明細 {out.document.recordId}、勤怠締め版 {out.document.sealVersion}、実働 {out.document.workedSeconds.toLocaleString('ja-JP')} 秒、総支給額 {out.document.grossYen.toLocaleString('ja-JP')} 円。</Typography>}
      <AppButton variant="outlined" onClick={()=>window.location.reload()}>現在の状態を読み直す</AppButton></>:
      view.progress!=='pending'?<Typography role="status">{view.progress==='waiting'?'前の手続きの完了待ちです。':'担当手続きは完了しています。'}</Typography>:
      password&&!view.canReauthenticateWithPassword?<Alert severity="warning">パスワードによる本人確認が必要です。</Alert>:
      <Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
        {password&&<AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>}
        <AppButton type="submit" loading={pending}>{actions[view.stage]}</AppButton>
      </Stack></Box>}
  </Stack></PageSection>;
}
