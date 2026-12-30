import { Stack, Typography } from '@/components/ui/mui';
import { reviewWorkedDuration } from '../../../initial-reviews/reviewPresentation';

export type ApprovedCorrectionChange = Readonly<{ workDate: string; oldSeconds: number; newSeconds: number }>;
const confirmedDuration = (seconds: number) => seconds === 0 ? '確認済みの非勤務（0時間0分）' : reviewWorkedDuration(seconds);
function difference(subject: string, delta: number) {
  return delta === 0 ? subject + 'に増減はありません。'
    : subject + 'の差：' + reviewWorkedDuration(Math.abs(delta)) + (delta > 0 ? '増加' : '減少');
}
function ApprovedChange({ workDate, oldSeconds, newSeconds }: ApprovedCorrectionChange) {
  return <>
    <Typography>承認済みの訂正：<time dateTime={workDate}>{workDate}</time></Typography>
    <Typography>旧確定：{confirmedDuration(oldSeconds)} → 訂正承認後：{confirmedDuration(newSeconds)}</Typography>
    <Typography variant="body1" fontWeight="bold">{difference('訂正日の実働', newSeconds - oldSeconds)}</Typography>
  </>;
}

/** Read-only summary of the supplied existing ticket; does not resolve history or close a month. */
export function ApprovedCorrectionReadback({ view }: { view: ApprovedCorrectionChange | Readonly<{ changes: readonly ApprovedCorrectionChange[] }> }) {
  return <Stack component="section" aria-label="担当票の承認済み訂正" spacing={1.5}>
    {'changes' in view ? <>
      <Typography component="h2" variant="subtitle1">承認済みの訂正 {view.changes.length}日分</Typography>
      <Stack component="ul" role="list" aria-label="訂正日ごとの実働" spacing={1.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {view.changes.map(change => <Stack component="li" key={change.workDate} spacing={0.5}
          sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}><ApprovedChange {...change} /></Stack>)}
      </Stack>
      <Typography fontWeight="bold">{difference('訂正日全体の実働',
        view.changes.reduce((sum, change) => sum + change.newSeconds - change.oldSeconds, 0))}</Typography>
      <Typography>上記の全{view.changes.length}日分を確認してから、まとめてこの月の締めを解除してください。一部の日だけを選ぶことはできません。</Typography>
    </> : <ApprovedChange {...view} />}
    <Typography variant="body2" color="text.secondary">この画面で確認できるのは、今回の担当票に含まれる承認済み訂正とその前後の実働です。全ての過去の締め・訂正履歴や現在の月合計ではありません。</Typography>
  </Stack>;
}
