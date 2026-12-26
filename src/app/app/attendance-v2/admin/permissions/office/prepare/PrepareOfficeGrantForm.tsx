'use client';
import {useActionState,useEffect,useRef,useState,type FormEvent} from 'react';
import {AppButton,AppTextField,DateTimeField} from '@/components/ui';
import {Alert,MenuItem,Stack,Typography} from '@/components/ui/mui';
import type {OfficePrepareOutcome} from './officeGrantDirectory';

type InputIssue = {field:'validFrom'|'validUntil'|'reason';message:string};

function inputIssue(form:FormData,minFrom:string,maxUntil:string):InputIssue|null{
 const from=form.get('validFrom'),until=form.get('validUntil'),reason=form.get('reason');
 if(typeof from!=='string'||!/^\d{4}-\d{2}-\d{2}$/u.test(from)||from<minFrom||from>=maxUntil)
  return {field:'validFrom',message:`開始日は${minFrom}以降、${maxUntil}より前の日を選んでください。`};
 if(typeof until!=='string'||!/^\d{4}-\d{2}-\d{2}$/u.test(until)||until<=from||until>maxUntil)
  return {field:'validUntil',message:`期限日は開始日の翌日以降、${maxUntil}までを選んでください。期限日当日は含みません。`};
 if(typeof reason!=='string'||!reason.trim()||reason.trim().length>200||/[\p{Cc}\p{Cf}]/u.test(reason.trim()))
  return {field:'reason',message:'申請理由を空白だけにせず、制御文字を含まない200文字以内で入力してください。'};
 return null;
}

export function PrepareOfficeGrantForm({minFrom,maxUntil,action}:Readonly<{minFrom:string;maxUntil:string;action:(previous:OfficePrepareOutcome,form:FormData)=>Promise<OfficePrepareOutcome>}>){
 const [state,submit,pending]=useActionState<OfficePrepareOutcome,FormData>(async(prior,form)=>{
  if(prior.status!=='idle')return prior;try{return await action(prior,form);}catch{return {status:'unknown'};}
 },{status:'idle'});
 const [issue,setIssue]=useState<InputIssue|null>(null);
 const formRef=useRef<HTMLFormElement>(null);
 const resultRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(state.status!=='idle')resultRef.current?.focus();
  else if(issue)formRef.current?.querySelector<HTMLInputElement>(`input[name="${issue.field}"]`)?.focus();
 },[state.status,issue]);
 function check(event:FormEvent<HTMLFormElement>){
  const problem=inputIssue(new FormData(event.currentTarget),minFrom,maxUntil);
  if(problem){
   event.preventDefault();
   setIssue(problem);
  }
 }
 if(state.status==='prepared')return <Alert ref={resultRef} tabIndex={-1} role="status" severity="success"><Typography>準備済みです。まだ権限は付与されていません。保護された原本との照合・独立承認・反映が別途必要です。</Typography>
  <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>受付参照：{state.caseId}</Typography></Alert>;
 if(state.status!=='idle')return <Alert ref={resultRef} tabIndex={-1} role="alert" severity="warning">{state.status==='unknown'?'結果を確認できません。同じ操作を再送しないでください。':'準備できません。現在の担当範囲・対象者・期間を確認してください。'}</Alert>;
 return <form ref={formRef} action={submit} onSubmit={check} aria-busy={pending}><Stack spacing={1.5}><input type="hidden" name="intent" value="prepare-grant"/>
  <AppTextField select name="permission" label="目的別専用権限" required defaultValue="" disabled={pending}>
    <MenuItem value="" disabled>選択してください</MenuItem><MenuItem value="read-office-settings">設定の閲覧のみ</MenuItem>
    <MenuItem value="configure-office-settings">設定の反映</MenuItem>
  </AppTextField>
  <DateTimeField name="validFrom" kind="date" label="有効開始日（日本時間）" required disabled={pending}
   error={issue?.field==='validFrom'} helperText={issue?.field==='validFrom'?issue.message:undefined}
   onChange={()=>{if(issue&&issue.field!=='reason')setIssue(null);}}/>
  <DateTimeField name="validUntil" kind="date" label="有効期限日（この日を含まない、日本時間）" required disabled={pending}
   error={issue?.field==='validUntil'} helperText={issue?.field==='validUntil'?issue.message:undefined}
   onChange={()=>{if(issue?.field==='validUntil')setIssue(null);}}/>
  <Typography variant="body2" color="text.secondary">開始日は{minFrom}以降、期限日は{maxUntil}までです。権限の対象は期限日の前日までです。</Typography>
  <AppTextField name="reason" label="申請理由" required disabled={pending} slotProps={{htmlInput:{maxLength:200}}}
   error={issue?.field==='reason'} helperText={issue?.field==='reason'?issue.message:undefined}
   onChange={()=>{if(issue?.field==='reason')setIssue(null);}}/>
  <AppButton type="submit" loading={pending}>独立承認の準備をする</AppButton>
 </Stack></form>;
}
