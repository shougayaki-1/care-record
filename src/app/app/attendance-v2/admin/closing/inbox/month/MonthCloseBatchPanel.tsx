'use client';

import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Checkbox, FormControlLabel, Stack, Typography } from '@/components/ui/mui';
import { useManualExitWarning } from '../../../../useManualExitWarning';
import { deadline, secondsLabel } from '../../closePresentation';
import type { BatchReceipt, MonthBatchView } from './monthCloseBatch';

const outcome = {
  confirmed: '勤怠を締めました。',
  excluded: '事前検査で保留しました。',
  changed: '権限・期限・対象・勤務状況を再確認できず、確定から除外しました。',
  unknown: '結果は不明です。再送せず、確認票を読み直してください。',
  'not-sent': '未送信です。改めて事前検査してください。',
  'reauth-failed': '本人確認ができず、後続の処理を止めました。',
};

function Checks({ row }: Readonly<{ row: MonthBatchView['rows'][number] }>) {
  if (row.status === 'ambiguous') return <Alert severity="warning">保留　同名の職員または重複した確認票があります。保全担当に確認してください。</Alert>;
  if (row.status === 'held') return <Alert severity="warning">保留　勤務の根拠を照合できません。保全担当に確認してください。</Alert>;
  const missing = row.days?.filter(d => d.state === 'unconfirmed') ?? [];
  return <>
    {row.status === 'no-password' && <Alert severity="warning">保留　パスワードでの本人確認が必要です。</Alert>}
    {row.status === 'incomplete' && <Alert severity="warning">
      保留　未確認の日が{missing.length}日あります。実働の合計は未確定です。
      <Typography variant="body2">{missing.map(d => d.day).join('、')}</Typography>
      <Typography variant="body2">期日前に解消できない場合は責任者へ代替確認を引き継いでください。確認票の有効期限は支払期限ではなく、支払延期や未確認時間のゼロ化を意味しません。</Typography>
    </Alert>}
    {row.status === 'ready' && row.confirmedWorkedSeconds != null &&
      <Typography>確定対象　確認済み実働 {secondsLabel(row.confirmedWorkedSeconds)}</Typography>}
    <details>
      <summary>日別の確認状況を表示</summary>
      <Box component="ul" sx={{ pl: 2 }}>
        {row.days?.map(d => <li key={d.day}>
          <time dateTime={d.day}>{d.day}</time>{' '}
          {d.state === 'confirmed-nonwork' ? '非勤務確認済み'
            : d.confirmedWorkedSeconds === null ? '未確認' : secondsLabel(d.confirmedWorkedSeconds)}
        </li>)}
      </Box>
    </details>
  </>;
}

export function MonthCloseBatchPanel({ view, inboxHref, action }: Readonly<{
  view: MonthBatchView;
  inboxHref: string;
  action?: (form: FormData) => Promise<BatchReceipt>;
}>) {
  const [receipt, submit, pending] = useActionState<BatchReceipt | null, FormData>(async (previous, form) => {
    if (previous || !action) return previous;
    try { return await action(form); } catch {
      return { rows: view.rows.map(row => row.status === 'ready' ? 'unknown' : 'excluded') };
    }
  }, null);
  useManualExitWarning(pending);
  const ready = view.rows.filter(row => row.status === 'ready').length;
  const back = receipt ? receipt.inboxHref : inboxHref;

  return <PageLayout>
    <InnerPageHeader title="初回月締めの事前検査" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <Typography component="h2" variant="h6">{view.month} の勤怠（日本時間）</Typography>
        {pending ? <Alert severity="info" role="status">1件ずつ本人確認と締めを行っています。再送せずお待ちください。</Alert>
          : receipt ? <>
            <Typography role="status">今回の締めを確認できたのは{receipt.rows.filter(s => s === 'confirmed').length}件です。事前検査と同じ順番で結果を表示します。</Typography>
            {receipt.rows.includes('unknown') && <Alert severity="warning">結果不明の票があります。再送せず、現在の状態を確認してください。</Alert>}
          </> : <>
            <Typography role="status">担当確認票{view.rows.length}件のうち、確定対象{ready}件、保留{view.rows.length - ready}件です。</Typography>
            <Typography variant="body2">この月の担当票のうち、現在有効なものだけを表示しています。未確認はゼロにせず、保留した票は個別に確認してください。給与の確定・出力は行いません。</Typography>
          </>}
        {!pending && view.rows.map((row, index) => {
          const status = receipt?.rows[index];
          return <SectionCard key={row.href}>
            <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
              <Typography component="h3" variant="subtitle1">{index + 1}番{!receipt && '　' + row.workerLabel + '　' + row.officeLabel}</Typography>
              {status ? <Typography>{outcome[status]}</Typography> : <>
                <Typography variant="body2">有効期限　<time dateTime={row.expiresAt}>{deadline.format(new Date(row.expiresAt))}</time></Typography>
                <Checks row={row} />
              </>}
              <AppButton href={row.href} variant="outlined" intent="secondary" sx={{ minHeight: 44 }}>
                {index + 1}番の確認票を開く
              </AppButton>
            </Stack>
          </SectionCard>;
        })}
        {!pending && !receipt && ready > 0 && action && <SectionCard>
          <Box component="form" action={submit}>
            <Stack spacing={2}>
              <Typography>各票で権限と勤務の版を再確認します。条件が変わった票は除外し、確定済みの結果は保持します。本人確認の失敗や結果不明の場合は後続の処理を止めます。</Typography>
              <FormControlLabel label={'表示された確定対象' + ready + '件をすべて確認し、勤怠を締めます'}
                control={<Checkbox name="consent" value="all-ready" required />} />
              <input type="hidden" name="intent" value="confirm-assigned-month" />
              <AppTextField type="password" required name="password" label="現在のパスワード"
                autoComplete="current-password" slotProps={{ htmlInput: { maxLength: 1024 } }} />
              <AppButton type="submit" sx={{ minHeight: 44 }}>本人確認して{ready}件を締める</AppButton>
            </Stack>
          </Box>
        </SectionCard>}
        {!pending && back && <AppButton href={back} variant="outlined" intent="secondary">担当の確認票一覧に戻る</AppButton>}
        {!pending && <AppButton href="/app/attendance-v2" variant="text" intent="secondary">勤怠V2へ戻る</AppButton>}
      </Stack>
    </PageBody>
  </PageLayout>;
}
