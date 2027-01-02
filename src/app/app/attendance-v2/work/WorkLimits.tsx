import { Alert, Stack, Typography } from '@/components/ui/mui';
import type { WorkStaff } from '@/features/attendance/work/contract';
import { dateShift, duration } from '@/features/attendance/work/format';

const messages = {
  actual:'実働が目標を超えています。',
  forecast:'予定を含めると目標を超える見込みです。',
  rest:'勤務間の休息が設定時間を下回っています。',
  run:'連続勤務が設定日数を超えています。',
  off:'休日日数が設定日数に達していません。',
  planned_cap:'勤務予定を含めると、時間外または休日勤務の上限を超える見込みです。',
  cap:'時間外勤務や休日勤務の上限を確認してください。',
};

export function WorkLimits({limits}:{limits:WorkStaff['limits']}) {
  if (!limits.length) return null;
  return <Stack spacing={1}>
    <Typography variant="subtitle1">勤務上限と予定</Typography>
    {limits.map(l=>{
      const key=l.start+l.end;
      const caution=l.alerts.length>0 || Boolean(l.reached) || l.holdExcess;
      const content=<Stack spacing={0.5}>
        <Typography variant="subtitle2">{l.start}〜{dateShift(l.end,-1)}</Typography>
        {l.reached!=null && <Typography variant="body2">勤務予定を含めて目標の{l.reached}%に達しています。</Typography>}
        {l.holdExcess && <Typography variant="body2">上限超過を増やすシフトの確定は保留します。</Typography>}
        {l.alerts.map(a=><Typography variant="body2" key={a}>{messages[a]}</Typography>)}
        <Typography variant="body2">確認済み {duration(l.actual)}　未消化の予定 {duration(l.planned)}
          {l.target!==null && '　目標 '+duration(l.target)}
          {l.cap!==null && '　時間外の上限 '+duration(l.cap)}
        </Typography>
        <Typography variant="body2">最長連続勤務 {l.run}日　勤務なし {l.off}日
          {l.rest!==null && '　最短の休息 '+duration(l.rest)}
        </Typography>
        {l.incomplete && <Typography variant="body2">一部の判定に必要な勤務履歴・予定が未確認です。
          {l.missing>0 && ' 実績未確認 '+l.missing+'日'}
          {l.missingPlan>0 && ' 予定未確認 '+l.missingPlan+'日'}
        </Typography>}
      </Stack>;
      // Ordinary status is part of the working surface, not a blue alert.
      // Keep the actual warnings immediately visible.
      return caution ? <Alert key={key} severity="warning">{content}</Alert>
        : <Stack key={key} sx={{borderTop:1,borderColor:'divider',pt:1}}>{content}</Stack>;
    })}
  </Stack>;
}
