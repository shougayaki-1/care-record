'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { CloseCaseView, CloseLane, CloseOutcome } from './closeCaseWeb';

function secondsLabel(seconds: number) {
  return `${Math.floor(seconds / 3600)}時間${Math.floor(seconds / 60) % 60}分${seconds % 60}秒`;
}
type Props = {
  lane: CloseLane;
  view: CloseCaseView;
  action?: (previous: CloseOutcome, form: FormData) => Promise<CloseOutcome>;
};
export function CloseCasePanel({ lane, view, action }: Readonly<Props>) {
  const [outcome, submit, pending] = useActionState<CloseOutcome, FormData>(async (previous, form) => {
    if (previous !== 'idle' || !action) return previous;
    try { return await action(previous, form); } catch { return 'unknown'; }
  }, 'idle');
  const done = view.status === 'confirmed' || view.status === 'finalized' || outcome === 'confirmed';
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
                  </li>)}
                </Box>
                <Typography variant="body2">勤怠のみを締めます。給与計算・出力は行いません。</Typography>
              </>}
            </>}
            {done ? <Alert severity="success" role="status">{lane === 'nonwork' ? 'この日の非勤務確認を記録しました。' : '対象月の勤怠締めを記録しました。'}</Alert>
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
            {lane === 'month' && done && <AppButton
              href={`/app/attendance-v2/admin/closing/revisions${'periodStart' in view ? `?month=${view.periodStart.slice(0, 7)}` : ''}`}
              variant="outlined">締め解除・締め直しを確認</AppButton>}
          </Stack>
        </SectionCard>
      </PageBody>
    </PageLayout>
  );
}
