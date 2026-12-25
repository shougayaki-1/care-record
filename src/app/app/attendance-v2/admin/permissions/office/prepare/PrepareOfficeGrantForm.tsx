'use client';
import {useActionState} from 'react';
import {AppButton,AppTextField,DateTimeField} from '@/components/ui';
import {Alert,MenuItem,Stack,Typography} from '@/components/ui/mui';
import type {OfficePrepareOutcome} from './officeGrantDirectory';
export function PrepareOfficeGrantForm({minFrom,maxUntil,action}:Readonly<{minFrom:string;maxUntil:string;action:(previous:OfficePrepareOutcome,form:FormData)=>Promise<OfficePrepareOutcome>}>){
 const [state,submit,pending]=useActionState<OfficePrepareOutcome,FormData>(async(prior,form)=>{
  if(prior.status!=='idle')return prior;try{return await action(prior,form);}catch{return {status:'unknown'};}
 },{status:'idle'});
 if(state.status==='prepared')return <Alert severity="success"><Typography>準備済みです。まだ権限は付与されていません。保護された原本との照合・独立承認・反映が別途必要です。</Typography>
  <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>受付参照：{state.caseId}</Typography></Alert>;
 if(state.status!=='idle')return <Alert severity="warning">{state.status==='unknown'?'結果を確認できません。同じ操作を再送しないでください。':'準備できません。現在の担当範囲・対象者・期間を確認してください。'}</Alert>;
 return <form action={submit}><Stack spacing={1.5}><input type="hidden" name="intent" value="prepare-grant"/>
  <AppTextField select name="permission" label="目的別専用権限" required defaultValue="" disabled={pending}>
    <MenuItem value="" disabled>選択してください</MenuItem><MenuItem value="read-office-settings">設定の閲覧のみ</MenuItem>
    <MenuItem value="configure-office-settings">設定の反映</MenuItem>
  </AppTextField>
  <DateTimeField name="validFrom" kind="date" label="有効開始日（日本時間）" required disabled={pending}/>
  <DateTimeField name="validUntil" kind="date" label="有効期限日（この日を含まない、日本時間）" required disabled={pending}/>
  <Typography variant="body2" color="text.secondary">選択可能な範囲：{minFrom} から {maxUntil} の前日まで。終了日はこの日を含みません。</Typography>
  <AppTextField name="reason" label="申請理由" required disabled={pending} slotProps={{htmlInput:{maxLength:200}}}/>
  <AppButton type="submit" loading={pending}>独立承認の準備をする</AppButton>
 </Stack></form>;
}
