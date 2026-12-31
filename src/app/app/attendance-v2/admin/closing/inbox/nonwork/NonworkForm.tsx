'use client';
import { useActionState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Box, Checkbox, FormControlLabel, Stack, Typography } from '@/components/ui/mui';
import { useManualExitWarning } from '../../../../useManualExitWarning';
import type { confirmNonwork, prepareNonwork } from './nonworkBatch';

const messages = { confirmed: '確認済み', unknown: '結果不明', held: '個別確認', unsent: '未送信' };
export function NonworkForm({ rows, action }: {
  rows: NonNullable<Awaited<ReturnType<typeof prepareNonwork>>>['rows'];
  action: (form: FormData) => ReturnType<typeof confirmNonwork>;
}) {
  const [receipt, submit, pending] = useActionState(async (previous: Awaited<ReturnType<typeof confirmNonwork>> | null, form: FormData) => {
    if (previous) return previous;
    try { return await action(form); } catch { return rows.map(() => 'unknown' as const); }
  }, null);
  useManualExitWarning(pending);
  const count = rows.filter(row => row.label !== '個別確認').length;
  return <Stack spacing={2}>
    <Box component="ol" sx={{ pl: 3 }}>
      {rows.map((row, i) => <Typography component="li" key={i}>
        {receipt ? messages[receipt[i]] : [row.day, row.office, row.worker, row.label].join('　')}
      </Typography>)}
    </Box>
    {receipt ? <Alert role="status" severity={receipt.every(r => r === 'confirmed') ? 'success' : 'info'}>
      {receipt.filter(r => r === 'confirmed').length}件の確認を記録しました。結果不明のときは再送せず、担当票を読み直してください。
    </Alert> : count > 0 && <Box component="form" action={submit}>
      <Stack spacing={2}>
        <Typography>1回に30件まで確認できます。個別確認の票は処理しません。</Typography>
        <FormControlLabel control={<Checkbox required name="consent" value="nonwork" />}
          label={'対象の' + count + '件すべてについて、当日の勤務がなかったことを資料で確認しました'} />
        <AppTextField label="現在のパスワード" name="password" type="password" autoComplete="current-password" required />
        <AppButton type="submit" loading={pending}>非勤務の確認を記録する</AppButton>
      </Stack>
    </Box>}
  </Stack>;
}
