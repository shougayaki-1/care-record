import { Typography } from '@/components/ui/mui';
import { reviewWorkedDuration } from './initial-reviews/reviewPresentation';

const labels = {
  approved: null,
  withdrawn: null,
  preview: '今回入力した実働（提出前）',
  pending: '訂正後の実働（未承認）',
  remanded: '差し戻された申請の実働（未承認）',
};

export function ManualCorrectionTotals({ previous, proposed, stage }: Readonly<{
  previous: number | null;
  proposed: number | null;
  stage: keyof typeof labels;
}>) {
  const label = labels[stage];
  const difference = label && proposed !== null && previous !== null ? proposed - previous : null;
  return <>
    <Typography>直近承認版の実働：{previous === null ? '承認済みの値なし' : reviewWorkedDuration(previous)}</Typography>
    {label && proposed !== null && <Typography>{label}：{reviewWorkedDuration(proposed)}</Typography>}
    {difference !== null && <Typography component="p" variant="subtitle2">
      {difference === 0 ? '実働合計に増減はありません。勤務・休憩の区間も確認してください。'
        : `直近承認版との差：${reviewWorkedDuration(Math.abs(difference))}${difference > 0 ? '増加' : '減少'}`}
    </Typography>}
  </>;
}
