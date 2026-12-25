'use client';
import Link from 'next/link';
import { useActionState } from 'react';
import { AppButton,AppTextField,InnerPageHeader,PageBody,PageLayout,SectionCard } from '@/components/ui';
import { Alert,Stack,Typography } from '@/components/ui/mui';
import type { OrdinaryTrialComparison,TrialPin } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollTrialWeb';

type Action=(form:FormData)=>Promise<OrdinaryTrialComparison>;
const jp=new Intl.NumberFormat('ja-JP');
export function OrdinaryPayrollTrialScreen({context,action,back}:Readonly<{context:TrialPin['context'];action:Action;back:string}>){
 const [state,submit,pending]=useActionState<OrdinaryTrialComparison,FormData>(async(_prior,form)=>{
  try{return await action(form);}catch{return {status:'held'};}
 },{status:'idle'});
 const amount=context.current;
 return <PageLayout><InnerPageHeader title="通常勤務の給与検証試算" titleComponent="h1"/>
 <PageBody maxWidth="sm"><Stack spacing={2}>
  <Alert severity="info">現在の確認済み実働だけを使う非保存の比較です。給与確定・CSV発行・支払・設定変更は行いません。</Alert>
  <SectionCard><Stack spacing={1}>
   <Typography component="h2" variant="h6">{context.periodStart.slice(0,7)}（日本時間）</Typography>
   <Typography>確認済み実働：{jp.format(amount.confirmedWorkedSeconds)} 秒</Typography>
   <Typography>登録時給：{jp.format(amount.hourlyYen)} 円 / 時間</Typography>
   <Typography>現行検証額：{jp.format(amount.grossYen)} 円</Typography>
   <Typography variant="body2" color="text.secondary">勤怠締め版 {context.attendanceCloseVersion} ／ 時給設定版 {context.rateRevision}</Typography>
  </Stack></SectionCard>
  <SectionCard><form action={submit}><Stack spacing={1.5}>
   <AppTextField name="candidateHourlyYen" label="比較する仮の時給（円）" type="number" required disabled={pending}
    slotProps={{htmlInput:{min:1,max:1000000,step:1,inputMode:'numeric'}}}/>
   <AppButton type="submit" loading={pending}>差額を試算</AppButton>
  </Stack></form></SectionCard>
  {pending?null:state.status==='compared'?<SectionCard><Stack spacing={1}>
   <Typography component="h2" variant="h6">仮条件の比較結果（未確定）</Typography>
   <Typography>仮時給：{jp.format(state.candidateHourlyYen)} 円 / 時間</Typography>
   <Typography>仮の検証額：{jp.format(state.candidateGrossYen)} 円</Typography>
   <Typography>差額：{state.grossDifferenceYen>0?'+':''}{jp.format(state.grossDifferenceYen)} 円</Typography>
  </Stack></SectionCard>:state.status==='held'?<Alert role="alert" severity="warning">比較できません。権限、現行版と入力条件を確認してください。円未満端数の扱いは未確定のため保留します。</Alert>:null}
  <Typography><Link prefetch={false} href={back}>現在の給与検証明細へ戻る</Link></Typography>
 </Stack></PageBody></PageLayout>;
}
