'use client';

import { Typography } from '@/components/ui/mui';
import type { ActionResult } from '@/types/actionResult';
import { readActionResult } from '@/utils/actionResult';
import { ManualCorrectionTotals } from '../../../ManualCorrectionTotals';
import { ApprovalSelection } from '../../DailyApproval';
import { SubmittedIntervals } from '../../SubmittedIntervals';
import { INITIAL_REVIEW_PATH, type InitialReviewInterval, type ReviewOutcome } from '../../reviewPresentation';

type PendingCorrection = Readonly<{
  caseId: string; workDate: string; workerLabel: string; reason: string;
  previousApprovedSeconds: number | null; proposedSeconds: number;
  intervals: readonly InitialReviewInterval[];
  approve: () => Promise<ActionResult<ReviewOutcome>>;
}>;

export function CorrectionApproval({ rows, month, workDate, initialCount, back, next, detailQuery, closingHref }: Readonly<{
  rows: readonly PendingCorrection[]; month: string; workDate?: string; initialCount: number;
  back: string; next?: string; detailQuery: string; closingHref?: string;
}>) {
  return <ApprovalSelection subject="訂正申請" period={(workDate ?? month) + ' の表示ページ'}
    back={back} backLabel={workDate ? '対象日の担当案件へ' : '対象月の担当案件へ'}
    next={next} nextLabel="次の担当案件へ" closingHref={closingHref}
    prompt="申請理由と勤務・休憩を確認した訂正を選んでください。差し戻しは個別の審査で行います。"
    rows={rows.map((row, index) => {
      const resultLabel = (index + 1) + '件目';
      const label = resultLabel + '　' + row.workerLabel + ' / ' + row.workDate;
      return {
        caseId: row.caseId, label, resultLabel, confirmation: label + ' の訂正内容を確認済み',
        href: INITIAL_REVIEW_PATH + '/' + row.caseId + '/revision' + detailQuery,
        approve: () => readActionResult(row.approve()),
        details: <>
          <ManualCorrectionTotals previous={row.previousApprovedSeconds} proposed={row.proposedSeconds} stage="pending" />
          <Typography sx={{ overflowWrap: 'anywhere' }}>申請理由：{row.reason}</Typography>
          <SubmittedIntervals record={row} />
        </>,
      };
    })}>
    <Typography>このページの訂正{rows.length}件が対象です。別ページは含みません。
      {initialCount > 0 && '初回提出' + initialCount + '件は対象外です。'}
    </Typography>
    <Typography>承認しても以前の承認版と締めの記録は残ります。締め済みの月は別途、締め直しが必要です。</Typography>
  </ApprovalSelection>;
}
