'use client';

import { useState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { checkConfirmedHolidays, checkProposedHolidays, restWindow, type PeriodKind } from '@/features/attendance-v2/holidays/holidayPeriodCheck';
import type { CalendarHead } from '@/features/attendance-v2/holidays/holidayCalendarContract';

const fields = [
  ['week', '法定週の初日'], ['four-weeks', '4週の初日'],
  ['premium', '割増算定月の初日'], ['payroll', '給与期間の初日'], ['until', '給与期間の終了翌日'],
] as const;
const labels = { week: '週', 'four-weeks': '4週', premium: '割増算定月', payroll: '給与期間' };
const reason = {
  coverage: '対象日が表示範囲に揃っていません。期間を広げてください。',
  unconfirmed: '全日の区分・調整・根拠を確認してください。',
  conflict: '日付または確定版が重複・矛盾しています。',
  adjustment: '原日と変更先の双方が必要です。対応する調整を確認してください。',
  schedule: '勤務表の確定版を確認してください。',
  range: '対象期間を確認してください。',
};

function Result({ title, check }: Readonly<{ title: string; check: ReturnType<typeof checkConfirmedHolidays> }>) {
  if (check.status === 'held') return <Typography variant="body2">{title}を保留中。{reason[check.reason]}</Typography>;
  if (check.shortfall) return <Alert severity="warning">{title}の法定休日は{check.count}日で、{check.shortfall}日不足しています。</Alert>;
  return <Typography variant="body2">{title}の法定休日は{check.count}日です。</Typography>;
}

type Props = { current: readonly CalendarHead[]; proposed?: unknown; scheduleCurrent: boolean };
export function HolidayPeriodCheck({ current, proposed, scheduleCurrent }: Readonly<Props>) {
  const [open, setOpen] = useState(false);
  const [dates, setDates] = useState({ week: '', 'four-weeks': '', premium: '', payroll: '', until: '' });
  const kinds: PeriodKind[] = ['week', 'four-weeks', 'premium', 'payroll'];
  return <Stack spacing={1.5}>
    <AppButton type="button" variant="outlined" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '休日数の比較を閉じる' : '週・4週・割増月・給与期間の休日数を比較'}
    </AppButton>
    {open && <>
      <Typography variant="body2">照合する期間だけ、規則に沿って起算日を入力してください。週1日と4週4日の目安を個別に表示します。入力は保存されず、法定判定や給与には反映されません。</Typography>
      {fields.map(([key, label]) => <AppTextField type="date" key={key} label={label} value={dates[key]}
        slotProps={{ inputLabel: { shrink: true } }}
        onChange={e => { const value = e.target.value; setDates(old => ({ ...old, [key]: value })); }} />)}
      <Stack spacing={1.5} aria-live="polite">
        {kinds.filter(k => dates[k]).map(kind => {
          const window = restWindow(kind, dates[kind], dates.until);
          if (!window) return <Typography key={kind}>{labels[kind]}の期間を確認してください。{kind === 'premium' && '起算日は1〜28日を指定できます。'}</Typography>;
          return <Stack key={kind} spacing={0.5}>
            <Typography component="h4" variant="subtitle2">{labels[kind]}　{window.from} から {window.until} の前日まで</Typography>
            <Result title="確定履歴" check={checkConfirmedHolidays(window, current, scheduleCurrent)} />
            {proposed !== undefined && <Result title="候補" check={checkProposedHolidays(window, proposed, scheduleCurrent)} />}
          </Stack>;
        })}
      </Stack>
    </>}
  </Stack>;
}
