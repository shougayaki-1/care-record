'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { CloseCaseView, CloseLane, CloseOutcome } from './closeCaseWeb';
import type { CloseNavigation } from './closeNavigation';

function secondsLabel(seconds: number) {
  return `${Math.floor(seconds / 3600)}時間${Math.floor(seconds / 60) % 60}分${seconds % 60}秒`;
}
type Props = {
  lane: CloseLane;
  view: CloseCaseView;
  navigation?:CloseNavigation;
  nonworkReadbackHref?: string;
  action?: (previous: CloseOutcome, form: FormData) => Promise<CloseOutcome>;
};
export function CloseCasePanel({ lane, view, navigation, nonworkReadbackHref, action }: Readonly<Props>) {
  const [outcome, submit, pending] = useActionState<CloseOutcome, FormData>(async (previous, form) => {
    if (previous !== 'idle' || !action) return previous;
    try { return await action(previous, form); } catch { return 'unknown'; }
  }, 'idle');
  return (
    <PageLayout>
      <InnerPageHeader title={lane === 'nonwork' ? '勤怠V2：非勤務の確認' : '勤怠V2：月次集計・締め'} titleComponent="h1" />
      <PageBody maxWidth="sm">
        <SectionCard>
          <Stack spacing={2}>
            {'workerLabel' in view && <>
              <Box component="dl" sx={{ m: 0, overflowWrap: 'anywhere' }}>
                <Typography component="dt" variant="body2" color="text.secondary">対象事業所</Typography>
                <Typography component="dd" sx={{ m: 0, mb: 1 }}>{view.officeLabel}</Typography>
                <Typography component="dt" variant="body2" color="text.secondary">対象職員</Typography>
                <Typography component="dd" sx={{ m: 0 }}>{view.workerLabel}</Typography>
              </Box>
              {'workDate' in view && <>
                <Typography>対象日（日本時間）：<time dateTime={view.workDate}>{view.workDate}</time></Typography>
                <Typography>{view.kind === 'confirmed-holiday' ? '保護資料で確認された休日・非勤務' : '保護資料で確認された非勤務'}</Typography>
                <Typography variant="body2">受け取った証拠と照合してください。休日や未提出であることだけでは非勤務と確認できません。</Typography>
              </>}
              {'days' in view && <>
                <Typography>対象月（日本時間）：{view.periodStart.slice(0, 7)}</Typography>
                <Typography>確認済み実働合計：{view.confirmedWorkedSeconds === null ? '未確定' : secondsLabel(view.confirmedWorkedSeconds)}</Typography>
                <Box component="ul" aria-label="日ごとの確認状況" sx={{ pl: 2, m: 0 }}>
                  {view.days.map(d => <li key={d.day}>
                    <time dateTime={d.day}>{d.day}</time>{' '}
                    {d.state === 'unconfirmed' ? '未確認' : d.state === 'confirmed-nonwork' ? '非勤務確認済み'
                      : secondsLabel(d.confirmedWorkedSeconds!)}
                    {navigation?.missingDayLinks?.[d.day]&&<AppButton variant="text" href={navigation.missingDayLinks[d.day]}
                      aria-label={d.day+'の担当確認先を探す'} sx={{minHeight:44}}>担当確認先を探す</AppButton>}
                  </li>)}
                </Box>
                <Typography variant="body2">勤怠のみを締めます。給与計算・出力は行いません。</Typography>
                {view.status==='incomplete'&&<Typography variant="body2">未確認の日は、提供元や担当者に確認してください。未提出だけで非勤務とせず、非勤務は別の保護資料・確認票が必要です。</Typography>}
                {navigation?.dayReview&&<Stack spacing={1}>
                  <Typography>{navigation.dayReview.day} の担当確認先</Typography>
                  {navigation.dayReview.href?<><Typography variant="body2">同日の審査担当一覧です。対象職員の案件があるとは限りません。</Typography>
                    <AppButton href={navigation.dayReview.href} variant="outlined" sx={{minHeight:44}}>この日の担当審査を開く</AppButton></>
                    :<Alert severity="info">この日の担当審査を確認できません。保全担当にご確認ください。</Alert>}
                </Stack>}
              </>}
            </>}
            {outcome === 'confirmed' ? <Alert severity="success" role="status">{lane === 'nonwork' ? 'この日の非勤務確認を記録しました。' : '対象月の勤怠締めを記録しました。'}</Alert>
              : view.status === 'finalized' ? <Alert severity="info" role="status">対象月は締め済みです。今回の操作による確定かは確認できません。</Alert>
              : view.status === 'confirmed' ? <Alert severity="info" role="status">この日の非勤務確認は記録済みです。今回の操作による記録かは確認できません。</Alert>
              : outcome === 'unknown' ? <Alert severity="warning">結果を確認できません。同じ操作を再送せず、ページを読み直して記録の状態を確認してください。</Alert>
              : outcome === 'unavailable' || view.status === 'held' ? <Alert severity="warning">現在この確認は行えません。内容と有効期限を保全担当に確認してください。</Alert>
              : view.status === 'incomplete' ? <Alert severity="info">未確認の日が{view.missingDays}日あります。未確認はゼロにせず、全日がそろうまで締めません。</Alert>
              : action ? <Box component="form" action={submit}>
                <Stack spacing={1.5} sx={{ alignItems: { xs: 'stretch', sm: 'flex-start' } }}>
                  <input type="hidden" name="intent" value="confirm-fixed-close-case" />
                  <AppTextField type="password" name="password" label="現在のパスワード" required
                    autoComplete="current-password" disabled={pending} slotProps={{ htmlInput: { maxLength: 1024 } }} />
                  <AppButton type="submit" loading={pending}>{lane === 'nonwork' ? '本人確認して非勤務を記録' : '本人確認して勤怠を締める'}</AppButton>
                </Stack>
              </Box> : <Alert severity="info">このアカウントではこの操作のパスワード再認証を利用できません。</Alert>}
            {navigation&&(outcome==='confirmed'||outcome==='unknown')&&<AppButton href={navigation.readbackHref} variant="outlined">現在の締め状態を確認</AppButton>}
            {lane === 'nonwork' && nonworkReadbackHref && (outcome === 'confirmed' || outcome === 'unknown') &&
              <AppButton href={nonworkReadbackHref} variant="outlined">この日の非勤務確認を読み直す</AppButton>}
            {navigation&&view.status==='finalized'&&<>
              {navigation.timeHref&&<AppButton href={navigation.timeHref} variant="outlined">この締め版の時間候補を確認</AppButton>}
              {navigation.amountHref&&<AppButton href={navigation.amountHref} variant="outlined">この締め版の支給額候補を確認</AppButton>}
              <Typography variant="body2">算定候補の確認と正式給与・支払・出力は別です。</Typography>
            </>}
            {navigation&&<AppButton href={navigation.listHref} variant="text">締め解除・締め直し一覧へ</AppButton>}
          </Stack>
        </SectionCard>
      </PageBody>
    </PageLayout>
  );
}
