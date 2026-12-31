import { SectionCard, StatusChip } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import type { PunchSyncReadbackRow, PunchSyncReadbackView } from './projectPunchSyncReadback';

const status: Record<PunchSyncReadbackRow['phase'], { label: string; guidance: string }> = {
  queued: { label: '未同期', guidance: '同期の機会を待ちます。原記録への受付は未確認です。' },
  in_flight: { label: '同期処理中', guidance: '処理結果を待ち、同じ打刻を新たに作らないでください。' },
  retryable: { label: '同期結果不明', guidance: '通信の回復後、元の打刻の状態を確認してください。新しい打刻を作らないでください。' },
  review_required: { label: '確認待ち', guidance: '同じ打刻を再送せず、担当者と状況を確認してください。' },
  acknowledged: { label: '受付応答あり', guidance: 'この履歴に受付応答があります。承認済みの勤務を意味するものではありません。' },
};

/** A passive view of a supplied snapshot. No route, input, clocks, sensors, storage or write callbacks. */
export function PunchSyncReadback({ view }: { view: PunchSyncReadbackView }) {
  return <SectionCard component="section" aria-label="打刻の同期状況">
    <Stack spacing={1.5}>
      <Typography component="h2" variant="h6">打刻の同期状況</Typography>
      {view.state === 'unavailable' ? <Typography role="status">同期履歴は未確認です。打刻が無いという意味ではありません。</Typography>
        : view.rows.length === 0 ? <Typography role="status">この照会範囲の同期履歴はありません。勤務なしの確認ではありません。</Typography>
        : <Stack component="ol" spacing={1.5} sx={{ p: 0, m: 0, listStyle: 'none' }}>
          {view.rows.map((row, index) => <Stack component="li" key={index} spacing={0.75} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography component="h3" variant="subtitle1">{{ clock_in: '出勤', clock_out: '退勤', break_start: '休憩開始', break_end: '休憩終了' }[row.kind]}</Typography>
              <StatusChip label={status[row.phase].label} size="small" />
            </Stack>
            <Typography variant="body2">打刻時刻（日本時間）：{row.occurredAt ?? '確認できません'}</Typography>
            <Typography variant="body2">初回受付時刻（日本時間）：{row.receivedAt ?? '未確認'}</Typography>
            <Typography variant="body2">{status[row.phase].guidance}</Typography>
            {row.clockDiscrepancy && <Typography variant="body2" role="status">打刻時刻より受付時刻が早いため、時刻の確認が必要です。勤務時刻は変更しません。</Typography>}
          </Stack>)}
        </Stack>}
      <Typography variant="body2" color="text.secondary">表示は照会時点の履歴です。打刻し忘れた場合は既存の勤務申告・訂正手順で確認してください。</Typography>
    </Stack>
  </SectionCard>;
}
