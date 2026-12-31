'use client';
import {useActionState} from 'react';
import {AppButton,AppTextField,InnerPageHeader,PageBody,PageLayout,SectionCard} from '@/components/ui';
import {Alert,Box,Stack,Typography} from '@/components/ui/mui';
import type {PayrollSourceCard,PayrollSourceReply,PayrollSourceView} from './payrollSourceWeb';

const path='/app/attendance-v2/admin/payroll-source';
const labels={propose:'正式元の選択を提案',confirm:'別担当者の提案を独立確認',selected:'選択済み（給与結果は未確定）'};
const kinds={internal:'内部算定', 'external-confirmed':'確認済み外部算定の元を指定'};
const warning='算定元の登録のみです。外部給与結果の確認、給与の確定・支払い・CSV発行は別工程です。';
function details(v:PayrollSourceCard){
  return <Stack spacing={1}>
    <Typography component="h2" variant="subtitle1">{v.workerLabel}：{labels[v.stage]}</Typography>
    <Typography>対象期間：{v.from} から {v.until} の前日まで（日本時間）</Typography>
    <Typography>給与契約の算定元：{kinds[v.sourceKind]}</Typography>
    <Typography>{v.replacesPrior&&v.previousSourceKind?'変更前：'+kinds[v.previousSourceKind]+'。旧版を保存します。':'新規選択'}</Typography>
  </Stack>;
}
export function PayrollSourceList({tasks}:Readonly<{tasks:readonly PayrollSourceCard[]}>){
  return <PageLayout><InnerPageHeader title="給与契約の算定元の担当案件" titleComponent="h1"/><PageBody maxWidth="md">
    <Stack spacing={2}>
      <Alert severity="info">{warning}</Alert>
      {tasks.map(t=><SectionCard key={t.caseId}><Stack spacing={2}>
        {details(t)}
        <AppButton href={path+'/'+t.caseId}>対象案件を開く</AppButton>
      </Stack></SectionCard>)}
      <AppButton href="/app/attendance-v2" variant="outlined">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
export type PayrollSourceAction=(form:FormData)=>Promise<PayrollSourceReply>;
export function PayrollSourceScreen({view,action}:Readonly<{view:PayrollSourceView;action?:PayrollSourceAction}>){
  const [out,submit,pending]=useActionState<PayrollSourceReply|null,FormData>(async (previous,form)=>{
    if(previous)return previous;
    if(!action)return {status:'held'};
    try{return await action(form);}catch{return {status:'unknown'};}
  },null);
  return <PageLayout><InnerPageHeader title="給与契約の単一算定元" titleComponent="h1"/><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Alert severity="info">{warning}</Alert>
      <SectionCard><Stack spacing={2}>
        {details(view)}
        {out?.status==='proposed'?<Alert severity="success" role="status">提案を記録しました。別の担当者の独立確認を待っています。</Alert>:
         out?.status==='selected'?<Alert severity="success" role="status">算定元の選択を記録しました。給与結果の確定は行っていません。</Alert>:
         out?.status==='unknown'?<Alert severity="warning">結果を確認できません。同じ操作を繰り返さず、担当案件の状態を確認してください。</Alert>:
         out?.status==='held'?<Alert severity="warning">現在の範囲・権限・版または資料を担当者へ確認してください。</Alert>:
         action&&view.canConfirm?<Box component="form" action={submit} aria-busy={pending}>
          <Stack spacing={1.5}>
            <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
            <AppButton type="submit" loading={pending}>{view.stage==='propose'?'本人確認して提案を記録':'本人確認して独立確認を記録'}</AppButton>
          </Stack>
        </Box>:view.stage!=='selected'?<Alert severity="info">パスワードによる本人確認が利用できないため、操作できません。</Alert>:null}
        <AppButton href={path} variant="outlined">担当案件に戻る</AppButton>
      </Stack></SectionCard>
    </Stack>
  </PageBody></PageLayout>;
}
