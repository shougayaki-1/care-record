'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { OrdinaryApprovalCaseOutcome, OrdinaryApprovalView } from './ordinaryApprovalCaseWeb';

export type ConfirmOrdinaryApproval = (prior: OrdinaryApprovalCaseOutcome, form: FormData) =>
  Promise<Exclude<OrdinaryApprovalCaseOutcome, 'ready'>>;

const operationLabel = {
  'attendance-view-detail': '勤務明細を閲覧する権限',
  'attendance-approve': '日ごとの本人提出を承認する権限',
  'attendance-finalize': '勤怠を確定する権限',
  'attendance-view-own': '本人が自分の勤怠を閲覧する権限',
  'attendance-request-own-correction': '本人が自分の勤怠の訂正を申請する権限',
  'attendance-reopen': '他の職員の月締めを解除する権限',
  'payroll-export-formal': '給与検証の正式出力権限',
  'payroll-retrieve-output': '給与検証の出力取得権限',
  'ordinary-one-stage': '通常勤務を1段階で承認する設定',
  'attendance-schedule-propose': '他の職員の勤務予定版を提案する権限',
  'attendance-schedule-confirm': '他の職員の勤務予定版を独立確定する権限',
  'attendance-holiday-calendar-propose': '他の職員の個人休日暦の提案の専用権限',
  'attendance-holiday-calendar-confirm': '他の職員の個人休日暦の独立確定の専用権限',
  'attendance-external-work-submit-own': '本人による外部雇用勤務の申告の専用権限',
  'attendance-external-work-view-own': '本人の外部雇用勤務申告の閲覧の専用権限',
  'attendance-external-work-confirm': '他の職員の外部勤務申告の確認の専用権限',
  'attendance-external-work-view-confirmed': '確認済み外部勤務の限定閲覧の専用権限',
  'attendance-rule-propose': '他の職員の勤務規則版の提案の専用権限',
  'attendance-rule-confirm': '他の職員の勤務規則版の独立確定の専用権限',
  'attendance-visit-duty-submit-own': '本人の提供記録実働の申告の専用権限',
  'attendance-visit-duty-view-own': '本人の提供記録実働の閲覧の専用権限',
  'attendance-visit-duty-confirm': '他の職員の提供記録実働の独立確認の専用権限',
  'attendance-ordinary-calculation-read': '通常勤務算定候補の閲覧の専用権限（給与額なし）',
  'attendance-rule-read': '他の職員の勤務規則版の閲覧の専用権限',
  'payroll-source-propose': '給与契約の正式算定元の提案の専用権限',
  'payroll-source-confirm': '給与契約の正式算定元の独立確定の専用権限',
  'payroll-source-read': '給与契約の正式算定元の閲覧の専用権限',
  'payroll-item-master-propose': '給与契約の支給項目版の提案の専用権限',
  'payroll-item-master-confirm': '給与契約の支給項目版の独立確定の専用権限',
  'payroll-ordinary-value-propose': '給与契約の単価・支給額根拠の提案の専用権限',
  'payroll-ordinary-value-confirm': '給与契約の単価・支給額根拠の独立確定の専用権限',
  'payroll-ordinary-value-read': '給与契約の単価・支給額根拠の閲覧の専用権限',
  'payroll-ordinary-candidate-read': '給与候補金額の閲覧の専用権限（正式出力なし）',
  'payroll-item-master-read': '給与契約の支給項目版の閲覧の専用権限',
  'payroll-allocation-submit-own': '本人の訪問・距離・実費根拠を申告する専用権限（給与額確定なし）',
  'payroll-allocation-view-own': '本人の訪問・距離・実費根拠を閲覧する専用権限',
  'payroll-allocation-confirm': '他の職員の訪問・距離・実費根拠を独立確認する専用権限',
  'payroll-allocation-read': '確認済み訪問・距離・実費根拠を限定閲覧する専用権限',
} as const satisfies Record<OrdinaryApprovalView['operation'], string>;

const confirmed = {
  confirmed: '独立確認を記録しました。権限や設定は変更していません。',
  applied: '確認済みの権限または設定を反映しました。勤務や給与は確定していません。',
} as const;

const deadline = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });

const blocked = {
  unknown: '結果を確認できません。再送せず、この画面を読み直して現在の状態を確認してください。',
  held: 'この案件は保留です。割り当て・根拠・期限を担当者に確認してください。',
  denied: 'この操作は利用できません。',
} as const;

function Period({ from, until }: Readonly<{ from: string; until: string }>) {
  return <><time dateTime={from}>{from}</time> から <time dateTime={until}>{until}</time> の前日まで</>;
}

export function OrdinaryApprovalCaseView({ initialOutcome, view, action }: Readonly<{
  initialOutcome?: 'held' | 'confirmed' | 'applied';
  view?: OrdinaryApprovalView;
  action?: ConfirmOrdinaryApproval;
}>) {
  const [result, submit, pending] = useActionState<OrdinaryApprovalCaseOutcome, FormData>(async (prior, form) => {
    if (prior !== 'ready' || !action) return prior;
    try { return await action(prior, form); }
    catch { return 'unknown'; }
  }, initialOutcome ?? (view ? 'ready' : 'held'));
  const verb = view?.operation === 'ordinary-one-stage' ? '登録'
    : view?.action === 'revoke-grant' ? '失効' : '付与';
  return <PageLayout>
    <InnerPageHeader title="勤怠V2の審査権限・承認設定" titleComponent="h1" />
    <PageBody maxWidth="sm">
      {result === 'confirmed' || result === 'applied' ? <Alert severity="success" role="status">{confirmed[result]}</Alert>
        : result !== 'ready' || !view ? <Alert severity="warning" role="alert">{blocked[result === 'ready' ? 'held' : result]}</Alert>
          : <Stack spacing={2}>
            <SectionCard>
              <Stack spacing={1.5}>
                <Typography component="h2" variant="h6">{operationLabel[view.operation]}を{verb}</Typography>
                <Typography color="text.secondary">{view.stage === 'review'
                  ? '独立した確認担当者の手順です。ここで確認しても、権限や設定は変わりません。'
                  : '権限管理責任者の手順です。別の人が確認した対象・操作・期間だけを反映します。'}</Typography>
                <Box component="dl" sx={{
                  display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr)' },
                  columnGap: 2, '& dd': { m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere' },
                }}>
                  <Typography component="dt" color="text.secondary">対象事業所</Typography>
                  <Typography component="dd">{view.officeLabel}</Typography>
                  {view.workerLabel && <>
                    <Typography component="dt" color="text.secondary">勤務の対象職員</Typography>
                    <Typography component="dd">{view.workerLabel}</Typography>
                    <Typography component="dt" color="text.secondary">権限の対象担当者</Typography>
                    <Typography component="dd">{view.targetLabel}</Typography>
                  </>}
                  <Typography component="dt" color="text.secondary">対象の勤務日（日本時間）</Typography>
                  <Typography component="dd"><Period from={view.scopeFrom} until={view.scopeUntil} /></Typography>
                  <Typography component="dt" color="text.secondary">設定・権限の有効期間（日本時間）</Typography>
                  <Typography component="dd"><Period from={view.validFrom} until={view.validUntil} /></Typography>
                  <Typography component="dt" color="text.secondary">確認票の期限（日本時間）</Typography>
                  <Typography component="dd"><time dateTime={view.expiresAt}>{deadline.format(new Date(view.expiresAt))}</time></Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">{view.action === 'revoke-grant'
                  ? '職員名は元の付与記録に基づきます。保護された確認票と照合し、対象を区別できない場合は進めないでください。'
                  : '保護された確認票と照合してください。同名などで対象を区別できない場合は進めないでください。'}</Typography>
                <Typography variant="body2" color="text.secondary">本人提出の承認や月締め、給与の確定をこの画面では行いません。</Typography>
              </Stack>
            </SectionCard>
            {action && view.canReauthenticateWithPassword ? <Box component="form" action={submit} aria-busy={pending}>
              <Stack spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                <input type="hidden" name="intent" value="confirm-ordinary-approval-case" />
                <AppTextField name="password" label="現在のパスワード" type="password" autoComplete="current-password"
                  required disabled={pending} slotProps={{ htmlInput: { maxLength: 1024 } }} />
                <AppButton type="submit" loading={pending}
                  intent={view.stage === 'apply' && view.action === 'revoke-grant' ? 'danger' : 'primary'}>
                  {view.stage === 'review' ? '本人確認して独立確認を記録' : '本人確認して対象の権限・設定を反映'}
                </AppButton>
              </Stack>
            </Box> : <Alert severity="info">この決定に使える本人確認方法がありません。内容の確認のみ行えます。</Alert>}
          </Stack>}
    </PageBody>
  </PageLayout>;
}
