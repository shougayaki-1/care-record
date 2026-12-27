import { useId, useState } from 'react';
import { AppButton, AppDialog, DateTimeField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { checkManualClockIntervals, type ManualClockInterval } from './manualIntervalInput';

export function CorrectionBreakDialog({ day, row, cancel, apply }: Readonly<{
  day: string;
  row: ManualClockInterval;
  cancel: () => void;
  apply: (from: string, until: string) => void;
}>) {
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const title = useId();
  const error = useId();
  const valid = row.kind === 'work' && 'intervals' in checkManualClockIntervals(day, [
    { kind: 'work', from: row.from, until: from },
    { kind: 'break', from, until },
    { kind: 'work', from: until, until: row.until },
  ]);
  const invalid = Boolean(from && until && !valid);
  return <AppDialog open onClose={cancel} aria-labelledby={title}
    title={<span id={title}>勤務の途中に休憩を入れる</span>}
    actions={<>
      <AppButton type="button" variant="outlined" onClick={cancel}>キャンセル</AppButton>
      <AppButton type="button" disabled={!valid} onClick={() => valid && apply(from, until)}>勤務を前後に分ける</AppButton>
    </>}>
    <Stack spacing={2}>
      <Typography>{day} の勤務（日本時間）{row.from} ～ {row.until}</Typography>
      <Typography variant="body2">実際に休憩した時刻を入力してください。勤務の開始と終了は変わりません。</Typography>
      <DateTimeField kind="time" label="休憩の開始" required value={from} error={invalid}
        onChange={event => setFrom(event.target.value)}
        slotProps={{ htmlInput: { step: 1, 'aria-describedby': invalid ? error : undefined } }} />
      <DateTimeField kind="time" label="休憩の終了" required value={until} error={invalid}
        onChange={event => setUntil(event.target.value)}
        slotProps={{ htmlInput: { step: 1, 'aria-describedby': invalid ? error : undefined } }} />
      {invalid && <Alert severity="warning" id={error}>勤務の開始より後、終了より前の範囲で、休憩の終了を開始より後にしてください。</Alert>}
    </Stack>
  </AppDialog>;
}
