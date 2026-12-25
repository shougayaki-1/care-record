'use client';
import {useActionState} from 'react';
import {AppButton,AppTextField} from '@/components/ui';
import {Alert,Stack} from '@/components/ui/mui';
import type {WorkerBindingOutcome} from '../workerBindingWeb';
export function WorkerBindingConfirm({action,stage}:Readonly<{stage:'review'|'apply';action:(previous:WorkerBindingOutcome,data:FormData)=>Promise<WorkerBindingOutcome>}>){
 const [state,submit,pending]=useActionState<WorkerBindingOutcome,FormData>(async(prior,form)=>{
  if(prior!=='idle')return prior;try{return await action(prior,form);}catch{return 'unknown';}
 },'idle');
 if(state==='confirmed')return <Alert severity="success">独立確認を記録しました。まだ職員範囲は登録されていません。</Alert>;
 if(state==='applied')return <Alert severity="success">職員範囲の変更を登録しました。利用権限は付与していません。</Alert>;
 if(state!=='idle')return <Alert severity="warning">{state==='unknown'?'結果不明です。同じ操作を再送せず担当者に確認してください。':'現在の担当範囲を確認できません。'}</Alert>;
 return <Stack component="form" action={submit} spacing={1.5}><input type="hidden" name="intent" value="worker-binding-confirm"/>
 <AppTextField label="現在のパスワード" type="password" name="password" required autoComplete="current-password" disabled={pending}/>
 <AppButton type="submit" loading={pending}>{stage==='review'?'本人確認して独立確認を記録':'本人確認して職員範囲を反映'}</AppButton></Stack>;
}
