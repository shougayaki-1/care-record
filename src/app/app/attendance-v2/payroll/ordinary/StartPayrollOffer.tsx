'use client';
import { useActionState } from 'react';
import { AppButton } from '@/components/ui';
import { Alert } from '@/components/ui/mui';
import type { PayrollOfferOutcome } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollOffersWeb';

export type StartPayrollOfferAction=(prior:PayrollOfferOutcome,form:FormData)=>Promise<PayrollOfferOutcome>;
export function StartPayrollOffer({action}:Readonly<{action:StartPayrollOfferAction}>){
  const [outcome,submit,pending]=useActionState<PayrollOfferOutcome,FormData>(async(prior,form)=>{
    if(prior!=='initial')return prior;
    try{return await action(prior,form);}catch{return 'unknown';}
  },'initial');
  if(outcome==='started')return <Alert severity="success" role="status">受付を記録しました。独立確認を待っています。給与確定やCSV発行は行っていません。</Alert>;
  if(outcome!=='initial')return <Alert severity="warning" role="status">{outcome==='unknown'?'受付結果を確認できません。再送せず画面を読み直してください。':'今は受け付けられません。担当・期限・資料を確認してください。'}</Alert>;
  return <form action={submit}>
    <input type="hidden" name="intent" value="start-payroll-verification-offer"/>
    <AppButton type="submit" disabled={pending} sx={{minHeight:{xs:44,sm:40}}}>{pending?'受付中':'独立確認に回す'}</AppButton>
  </form>;
}
