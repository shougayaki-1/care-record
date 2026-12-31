import { AppButton, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { reviewWorkedDuration } from '../initial-reviews/reviewPresentation';
import { headline, warningReasons, type Warning } from './warnings';

export function WorkWarningSummary({ rows }: { rows: Warning[] }) {
  if (!rows.length) return null;
  const own = rows.find(row => !row.worker && (row.serious || row.reached));
  const count = rows.filter(row => row.worker && (row.serious || row.reached)).length;
  return <Stack spacing={1} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
    {own && <Alert severity="warning">{headline(own)}</Alert>}
    {count > 0 && <Alert severity="warning">担当する勤務時間の確認が{count}件あります。</Alert>}
    <AppButton href="/app/attendance-v2/work-limits" variant="outlined">勤務目標と上限を確認</AppButton>
  </Stack>;
}

function duration(seconds: number | null) {
  return seconds === null ? '未判定' : reviewWorkedDuration(seconds);
}

export function WorkWarningCard({ row }: { row: Warning }) {
  const { review, unknown } = warningReasons(row);
  const forecast = row.actual === null || row.plan === null ? null : row.actual + row.plan;
  return <SectionCard>
    <Stack spacing={1}>
      <Typography component="h2" variant="h6">{row.worker ?? '自分の勤務'}　{row.from} 〜 {row.until}</Typography>
      <Typography color={row.serious ? 'warning.main' : 'text.primary'} variant="subtitle1">{headline(row)}</Typography>
      <Typography>承認済み実績 {duration(row.actual)} ＋ 未消化予定 {duration(row.plan)}</Typography>
      <Typography>見込み {duration(forecast)}　目標 {duration(row.target)}</Typography>
      <Typography variant="body2">見込みの時間外 {duration(row.overtime)}　法定休日の勤務 {duration(row.holiday)}</Typography>
      {review.length > 0 && <Alert severity="warning">
        <Typography>要確認　{review.join('、')}</Typography>
        <Typography>{row.worker ? '勤務の調整や健康管理の対応を検討してください。' : '必要な調整を担当者にご相談ください。'}</Typography>
        {row.hold && <Typography>上限超過を招く勤務予定の確定は保留されます。実績はそのまま提出できます。</Typography>}
      </Alert>}
      {row.missing > 0 && <Typography>未確認の日が{row.missing}日あります。実績の承認状況と予定の確定状況をご確認ください。</Typography>}
      {row.incomplete && <Typography color="text.secondary" variant="body2">
        規程や履歴が不足する指標は未判定です。{unknown.join('、')}
      </Typography>}
    </Stack>
  </SectionCard>;
}
