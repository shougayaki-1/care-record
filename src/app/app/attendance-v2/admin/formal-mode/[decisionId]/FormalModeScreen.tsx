'use client';
import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { FormalModeOutcome, FormalModeView } from './formalModeWeb';

export type FormalModeAction=(form:FormData)=>Promise<FormalModeOutcome>;
const clock=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
const warning={held:'確認・現在の運用状態・期限に不足があります。担当者に確認してください。',
  denied:'この操作は利用できません。',unknown:'結果を確認できません。同じ操作を繰り返さず、現在の状態を確認してください。'};
export function FormalModeScreen({view,action}:Readonly<{view:FormalModeView;action?:FormalModeAction}>) {
  const [last,submit,pending]=useActionState<FormalModeOutcome|null,FormData>(async (prior,form)=>{
    if (prior) return prior;
    if (!action) return {status:'denied'};
    try {return await action(form);} catch {return {status:'unknown'};}
  },null);
  const state=last??view;
  return <PageLayout><InnerPageHeader title="勤怠V2の運用モード" titleComponent="h1" /><PageBody maxWidth="sm"><Stack spacing={2}>
    <Alert severity="info">この手続きで設定値・専用権限・給与・CSV・外部連携を有効化することはありません。</Alert>
    {state.status==='confirmed'?<Alert severity="success" role="status">独立承認を記録しました。運用モードは変更していません。</Alert>:
      state.status==='applied'?<Alert severity="success" role="status">{state.mode==='formal'?'正式運用への切替を記録しました。':'通常停止を記録しました。'}</Alert>:
      state.status==='ready'?<SectionCard><Stack spacing={2}>
        <Typography component="h2" variant="h6">{state.lane==='review'?'独立承認する決裁':'独立承認済みの決裁'}</Typography>
        <Box component="dl" sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'auto minmax(0,1fr)'},m:0,columnGap:2,rowGap:1,'& dd':{m:0,overflowWrap:'anywhere'}}}>
          <Typography component="dt">組織</Typography><Typography component="dd">{state.review.organizationLabel}</Typography>
          <Typography component="dt">現在の運用 → 反映後</Typography><Typography component="dd">{state.review.action==='activate'?'OFF → 正式運用':'正式運用 → 通常停止'}</Typography>
          <Typography component="dt">対象の運用モード版</Typography><Typography component="dd">{state.review.expectedModeVersion}</Typography>
          <Typography component="dt">決裁の期限（日本時間）</Typography><Typography component="dd"><time dateTime={state.review.expiresAt}>{clock.format(new Date(state.review.expiresAt))}</time></Typography>
        </Box>
        {state.lane==='review'?<Typography variant="body2">独立承認を記録するだけです。別の指定担当者だけが反映できます。</Typography>:null}
        {action && state.review.canReauthenticateWithPassword?<Box component="form" action={submit} aria-busy={pending}>
          <Stack spacing={1.5}><AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password"
            required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
            <AppButton type="submit" loading={pending}>{state.lane==='review'?'本人確認して独立承認を記録':
              state.review.action==='activate'?'本人確認して正式運用を開始':'本人確認して運用を停止'}</AppButton>
          </Stack>
        </Box>:<Alert severity="info">このアカウントではパスワードによる本人確認を利用できません。</Alert>}
      </Stack></SectionCard>:<Alert severity="warning">{warning[state.status]}</Alert>}
  </Stack></PageBody></PageLayout>;
}
