import { missingBreakSeconds } from '@/features/attendance-v2/comparison-service/reviewWarnings';
import { AppButton } from '@/components/ui/AppButton';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { checkManualClockIntervals } from '../me/manual/manualIntervalInput';
import { type InitialReviewDisplay, reviewWorkedDuration } from './reviewPresentation';

export function SubmittedIntervals({ record, onEdit }: Readonly<{
  onEdit?: (index: number) => void;
  record: Pick<InitialReviewDisplay, 'workDate' | 'intervals'> & { workedSeconds?: number };
}>) {
  const checked = checkManualClockIntervals(record.workDate, record.intervals);
  const breaks = 'intervals' in checked ? checked.intervals.filter(row => row.kind === 'break') : null;
  const shortage = 'intervals' in checked ? missingBreakSeconds(
    checked.intervals.reduce((sum, row) => sum + (row.kind === 'work' ? row.endSecond - row.startSecond : 0), 0),
    checked.intervals.reduce((sum, row) => sum + (row.kind === 'break' ? row.endSecond - row.startSecond : 0), 0),
  ) : 0;
  const midnight = record.intervals.at(-1)?.until === '24:00:00';
  return <Stack spacing={1}>
    {record.workedSeconds !== undefined && <Typography>提出された勤務時間：{reviewWorkedDuration(record.workedSeconds)}</Typography>}
    {breaks && (!onEdit || breaks.length > 0) && <Typography>{breaks.length
      ? '休憩区間の合計：' + reviewWorkedDuration(breaks.reduce((sum, row) => sum + (row.endSecond - row.startSecond), 0))
      : '休憩区間の申告はありません。休憩の有無は推測しません。'}</Typography>}
    {shortage > 0 && <Typography role="status" color="warning.main">
      申告された休憩が{reviewWorkedDuration(shortage)}不足しています。勤務時間からは差し引きません。休憩の申告内容を確認してください。
    </Typography>}
    <Box component="ol" aria-label={onEdit ? '今回提出する勤務・休憩（日本時間）' : '申告された勤務・休憩（日本時間）'} sx={{ m: 0, pl: 3 }}>
      {record.intervals.map((row, index) => (
        <li key={`${row.from}-${index}`}>
          <Typography component="span">{row.kind === 'work' ? '勤務' : '休憩'}：{row.from} ～ {row.until}</Typography>
          {onEdit && <AppButton type="button" variant="text" sx={{ minHeight: 44 }} onClick={() => onEdit(index)}>
            区間{index + 1}の入力に戻る
          </AppButton>}
        </li>
      ))}
    </Box>
    {midnight && <Typography variant="body2" color="text.secondary">
      24:00:00 は翌日0時です。ここで確認するのは、この勤務日（日本時間）の区間だけです。
    </Typography>}
  </Stack>;
}
