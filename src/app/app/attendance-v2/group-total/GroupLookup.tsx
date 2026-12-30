'use client';

import { useState } from 'react';
import { z } from 'zod';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';

const result = z.strictObject({ totalSeconds: z.int().nonnegative() });
type Total = z.infer<typeof result>;
type Operation = 'web' | 'cache' | 'export';

export function GroupLookup({ lookup }: { lookup: (release: string) => Promise<Total | null> }) {
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Total | 'held' | 'saved' | null>(null);

  async function show(operation: Operation) {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const release = z.uuid().parse(id.trim());
      if (operation === 'web') {
        setStatus(result.parse(await lookup(release)));
        return;
      }
      const response = await fetch('/api/attendance-v2/group-total', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ release, operation }),
      });
      if (!response.ok) return setStatus('held');
      if (operation === 'cache') {
        setStatus(result.parse(await response.json()));
        return;
      }
      const csv = await response.text();
      if (!/^total_seconds\r\n[0-9]{1,16}\r\n$/.test(csv)) return setStatus('held');
      const link = document.createElement('a');
      const local = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      try {
        link.href = local;
        link.download = 'attendance-total.csv';
        link.click();
        setStatus('saved');
      } finally { URL.revokeObjectURL(local); }
    } catch { setStatus('held'); }
    finally { setBusy(false); }
  }
  return (
    <Stack spacing={2}>
      <AppTextField label="集計ID" helperText="公開時に指定された集計IDを入力してください。" autoComplete="off" value={id}
        disabled={busy} onChange={event => { setId(event.target.value); setStatus(null); }} />
      <Stack spacing={1} direction={{ xs: 'column', sm: 'row' }}>
        <AppButton disabled={!id.trim() || busy} onClick={() => show('web')}>集計を照会</AppButton>
        <AppButton variant="outlined" disabled={!id.trim() || busy} onClick={() => show('cache')}>作成済みの集計を確認</AppButton>
        <AppButton variant="outlined" disabled={!id.trim() || busy} onClick={() => show('export')}>CSVを取得</AppButton>
      </Stack>
      {busy && <Typography role="status">公開状況を確認中です。</Typography>}
      {status === 'held' && <Alert severity="warning">集計を表示できません。公開状況と集計IDを確認してください。</Alert>}
      {status === 'saved' && <Typography role="status">CSVを取得しました。</Typography>}
      {status && typeof status === 'object' && (
        <Typography variant="h6" component="p" role="status">確定実働　{Math.floor(status.totalSeconds / 3600)}時間
          {Math.floor(status.totalSeconds / 60) % 60}分{status.totalSeconds % 60}秒</Typography>
      )}
      <AppButton variant="text" href="/app/attendance-v2">勤怠に戻る</AppButton>
    </Stack>
  );
}
