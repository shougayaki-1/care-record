import { SectionCard } from '@/components/ui/Layout';
import { Stack, Typography } from '@/components/ui/mui';
import type { deriveNeutralPunchReview } from './neutralPunchReview';

type ReviewStatus = ReturnType<typeof deriveNeutralPunchReview>['status'];
const descriptions: Record<ReviewStatus, string> = {
  not_evaluated: '未評価：確認候補の有無は不明です。',
  no_review_suggested: '追加確認の提案なし：勤務内容を確認済みという意味ではありません。',
  review_suggested: '確認候補あり：担当者と状況を確認してください。',
};

/** Display only the existing coarse outcome. No input reason, location mode, measurements or permission state. */
export function NeutralPunchReviewReadback({ status }: { status: ReviewStatus }) {
  return <SectionCard component="section" aria-label="打刻の確認候補">
    <Stack spacing={1}>
      <Typography component="h2" variant="h6">打刻の確認候補</Typography>
      <Typography>{descriptions[status]}</Typography>
      <Typography variant="body2" color="text.secondary">確認候補だけでは異常や違反を確定せず、勤務の受付・時刻・承認状態も変更しません。</Typography>
    </Stack>
  </SectionCard>;
}
