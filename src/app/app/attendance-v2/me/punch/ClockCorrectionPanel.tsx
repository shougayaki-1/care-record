import { refresh } from 'next/cache';
import { AppButton, AppTextField, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { withSafeError } from '@/utils/errors';
import { ClockCorrectionForm } from './ClockCorrectionForm';
import { requestClockCorrection, type ClockCorrection } from './clockCorrection';

const status = {
  'not-submitted': '未申請', pending: '審査中', approved: '承認済み', returned: '差し戻し',
  'source-changed': '打刻変更あり',
} as const;

function elapsed(ms: number) {
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor(ms / 60000) % 60;
  const seconds = (ms % 60000) / 1000;
  return hours + '時間' + minutes + '分' + (seconds ? seconds + '秒' : '');
}

function clock(ms: number) {
  return new Date(ms + 32400000).toISOString().slice(11, 23).replace(/\.000$/u, '');
}

export function ClockCorrectionPanel({ scope, view, requested }: {
  scope: string; view: ClockCorrection | null; requested: boolean;
}) {
  const date = view?.date;
  const pin = view?.pin;
  async function send(_state: 'idle' | 'held', form: FormData): Promise<'idle' | 'held'> {
    'use server';
    if (!date || !pin) return 'held';
    const accepted = await withSafeError('requestClockCorrection',
      () => requestClockCorrection(scope, date, pin, form)).catch(() => false);
    if (!accepted) return 'held';
    refresh();
    return 'idle';
  }
  return <SectionCard><Stack spacing={2} id="clock-correction">
    <Typography variant="h6" component="h2">退勤時刻の訂正と審査状況</Typography>
    <form method="get" action="/app/attendance-v2/me/punch#clock-correction">
      <Stack spacing={1}>
        <AppTextField type="date" name="correction" label="打刻した日" defaultValue={date} required
          slotProps={{ inputLabel: { shrink: true } }} />
        <AppButton type="submit" variant="outlined" intent="secondary">対象日を表示</AppButton>
      </Stack>
    </form>
    {view ? <>
      <Typography component="h3" variant="subtitle1">{view.date}　{status[view.state]}</Typography>
      <Typography>打刻原本　{elapsed(view.originalMs)}（退勤 {clock(view.originalUntil)}）</Typography>
      <Typography>暫定実働　{elapsed(view.provisionalMs)}</Typography>
      <Typography>承認済み実働　{view.approvedSeconds === null ? '未承認' : elapsed(view.approvedSeconds * 1000)}</Typography>
      {view.requestedUntil !== null && <Typography>申請した退勤時刻　{clock(view.requestedUntil)}</Typography>}
      {view.reason && <Typography sx={{ overflowWrap: 'anywhere' }}>申請理由　{view.reason}</Typography>}
      {view.state === 'source-changed' && <Alert severity="warning">打刻が変わりました。現在の原本と過去の承認を担当者と確認してください。</Alert>}
      {view.editable ? <>
        <Typography>当日の最後の退勤時刻を指定します。申請中は暫定実働に反映し、原本と承認済みの記録は残ります。</Typography>
        <ClockCorrectionForm key={view.date + view.state} send={send} />
      </> : <Typography>担当者の審査を待っています。審査中の時間は確定に使用しません。</Typography>}
    </> : requested && <Alert severity="warning">この日の訂正情報を確認できません。打刻の順序と対象日を確認してください。</Alert>}
  </Stack></SectionCard>;
}
