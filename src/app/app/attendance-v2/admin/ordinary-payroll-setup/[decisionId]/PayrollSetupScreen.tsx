'use client';
import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { PayrollSetupOutcome, PayrollSetupView } from './ordinaryPayrollSetupWeb';

export type SetupAction=(form:FormData)=>Promise<PayrollSetupOutcome>;
const opName={
  'payroll-simulate':'給与の算定','payroll-view-simulation':'算定明細の閲覧','payroll-finalize':'給与の確定',
  'payroll-export-formal':'CSV発行','payroll-retrieve-output':'発行済みCSV取得',
};
const warnings={
  denied:'この操作は利用できません。',
  held:'承認・期限・現在の権限または設定を担当者へ確認してください。',
  unknown:'結果を確認できません。同じ操作を繰り返さず、先に設定・承認の状態を確認してください。',
};
const japanese=new Intl.NumberFormat('ja-JP');
const deadline=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
export function PayrollSetupScreen({view,action}:Readonly<{view:PayrollSetupView;action?:SetupAction}>) {
  const [last,submit,pending]=useActionState<PayrollSetupOutcome|null,FormData>(async (previous,form)=>{
    if (previous) return previous;
    if (!action) return {status:'denied'};
    try {return await action(form);} catch {return {status:'unknown'};}
  },null);
  const state=last??view;
  return <PageLayout><InnerPageHeader title="通常時給と給与権限の初期設定" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Alert severity="info">検証用の初期設定です。給与の確定・支払い・CSV発行は行いません。</Alert>
      {state.status==='confirmed'?<Alert severity="success" role="status">独立承認を記録しました。契約・時給・権限はまだ登録されていません。</Alert>:
       state.status==='applied'?<Alert severity="success" role="status">給与契約版・時給版・明記された用途ごとの権限を登録しました。給与の確定は行っていません。</Alert>:
       state.status==='ready'?<SectionCard><Stack spacing={2}>
         <Typography component="h2" variant="h6">{state.lane==='review'?'独立承認する内容':'別の担当者が承認した内容'}</Typography>
         <Box component="dl" sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'auto minmax(0,1fr)'},rowGap:1,columnGap:2,m:0,'& dd':{m:0,overflowWrap:'anywhere'}}}>
           <Typography component="dt">組織</Typography><Typography component="dd">{state.review.organizationLabel}</Typography>
           <Typography component="dt">確認資料の事業所</Typography><Typography component="dd">{state.review.officeLabel}</Typography>
           <Typography component="dt">対象職員</Typography><Typography component="dd">{state.review.workerLabel}</Typography>
           <Typography component="dt">実働・時給の対象期間（日本時間）</Typography><Typography component="dd">{state.review.scopeFrom} から {state.review.scopeUntil} の前日まで</Typography>
           <Typography component="dt">給与契約の終期（日本時間）</Typography><Typography component="dd">{state.review.contractValidUntil} の前日まで</Typography>
           <Typography component="dt">権限の有効期限（日本時間）</Typography><Typography component="dd">{state.review.grantValidUntil} の前日まで</Typography>
           <Typography component="dt">通常時給</Typography><Typography component="dd">{japanese.format(state.review.hourlyYen)} 円 / 時間</Typography>
           <Typography component="dt">決裁の期限（日本時間）</Typography>
           <Typography component="dd"><time dateTime={state.review.expiresAt}>{deadline.format(new Date(state.review.expiresAt))}</time></Typography>
         </Box>
         <Typography component="h3" variant="subtitle1">付与する用途と担当者</Typography>
         <Box component="ul" sx={{my:0,pl:3,overflowWrap:'anywhere'}}>
           {state.review.grants.map(({operation,recipientLabel})=><Typography key={operation+':'+recipientLabel} component="li">{opName[operation]}：{recipientLabel}</Typography>)}
         </Box>
         <Typography variant="body2" color="text.secondary">一覧にない用途は付与されません。実働の区分や手当の有無は、勤怠の月締め後に別の決裁で確認します。</Typography>
         {action && state.review.canReauthenticateWithPassword?<Box component="form" action={submit} aria-busy={pending}>
           <Stack spacing={1.5}>
             <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}} />
             <AppButton type="submit" loading={pending}>{state.lane==='review'?'本人確認して承認を記録':'本人確認して初期設定を登録'}</AppButton>
           </Stack>
         </Box>:<Alert severity="info">このアカウントではパスワードによる本人確認を利用できないため、操作できません。</Alert>}
       </Stack></SectionCard>:<Alert severity="warning">{warnings[state.status]}</Alert>}
    </Stack></PageBody></PageLayout>;
}
