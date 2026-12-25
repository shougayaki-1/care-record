'use client';
import {useActionState} from 'react';
import {AppButton} from '@/components/ui';
import {Alert} from '@/components/ui/mui';
import type {SourceStartOutcome} from './officeSourceTaskInbox';
export function StartOfficeSourceTask({action}:Readonly<{action:(previous:SourceStartOutcome,form:FormData)=>Promise<SourceStartOutcome>}>){
 const [state,submit,pending]=useActionState<SourceStartOutcome,FormData>(async(prior,form)=>{
  if(prior!=='idle')return prior;try{return await action(prior,form);}catch{return 'unknown';}
 },'idle');
 if(state==='started')return <Alert severity="success">独立承認へ進めました。正式設定はまだ変更していません。</Alert>;
 if(state==='held'||state==='unknown')return <Alert severity="warning">{state==='unknown'?'結果不明です。同じ操作を再送せず担当一覧を確認してください。':'設定受付を進められません。現在の担当一覧を確認してください。'}</Alert>;
 return <form action={submit}><input type="hidden" name="intent" value="start-office-source"/>
 <AppButton loading={pending} type="submit">独立承認へ進める</AppButton></form>;
}
