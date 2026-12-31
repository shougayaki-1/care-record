'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AppButton } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import type { Punch, Pending } from './localJournal';

type Props = {
  journal?: string;
  sync: (punch: Punch) => Promise<{ syncedAtMs: number; clockReview: string | null } | null>;
};

export function PunchPanel({ journal, sync }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(Boolean(journal));
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!journal) return;
    let current = true;
    import('./localJournal').then(module => module.resume(journal)).then(saved => {
      if (current) { setPending(saved); setBusy(false); }
    }).catch(() => { if (current) setStatus('未送信の打刻を確認できません。'); });
    return () => { current = false; };
  }, [journal]);

  async function send(kind: Punch['kind']) {
    if (busy) return;
    setBusy(true);
    setStatus('');
    const punch = pending?.punch ?? { eventId: crypto.randomUUID(), kind, occurredAtMs: Date.now() };
    try {
      const local = journal ? await import('./localJournal') : null;
      const version = pending?.version ?? (local && journal ? await local.save(journal, punch) : undefined);
      setPending({ punch, version });
      const receipt = navigator.onLine ? await sync(punch) : null;
      if (!receipt) { setStatus('受付を確認できません。通信と権限を確認して再送してください。'); return; }
      if (local && journal && version) await local.clearPending(journal, version);
      setPending(local && journal ? await local.resume(journal) : null);
      const time = new Date(receipt.syncedAtMs).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
      router.refresh();
      setStatus({ clock_in: '出勤', clock_out: '退勤', break_start: '休憩開始', break_end: '休憩終了' }[kind] + 'を受け付けました。同期日時（日本時間）' + time
        + (receipt.clockReview ? '。端末の時刻を確認してください。' : ''));
    } catch {
      setStatus('受付を確認できません。未送信の打刻を確認してください。');
    } finally { setBusy(false); }
  }
  return <Stack spacing={2}>
    <Typography>端末の時刻を記録します。位置情報は取得しません。</Typography>
    {pending ? <AppButton disabled={busy} onClick={() => send(pending.punch.kind)}>未送信の打刻を再送</AppButton>
      : <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap">
        <AppButton disabled={busy} onClick={() => send('clock_in')}>出勤</AppButton>
        <AppButton disabled={busy} onClick={() => send('break_start')}>休憩開始</AppButton>
        <AppButton disabled={busy} onClick={() => send('break_end')}>休憩終了</AppButton>
        <AppButton disabled={busy} onClick={() => send('clock_out')}>退勤</AppButton>
      </Stack>}
    <details>
      <summary>同期できないときの手順</summary>
      <Typography>通信を戻し、本人と事業所を確認してください。未送信の打刻があれば、その打刻を再送してください。新しく打刻すると重複することがあります。</Typography>
      <Typography>受付応答と打刻時刻を確認し、欠落や重複は確認申請を利用してください。申請できない場合は発生時刻を担当者にお知らせください。</Typography>
    </details>
    <Typography role="status">{status}</Typography>
  </Stack>;
}
