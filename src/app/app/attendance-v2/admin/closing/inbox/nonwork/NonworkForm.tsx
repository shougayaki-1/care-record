'use client';

import { useActionState, useState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Box, Checkbox, FormControlLabel, Stack, Typography } from '@/components/ui/mui';
import { useManualExitWarning } from '../../../../useManualExitWarning';
import type { confirmNonwork, prepareNonwork, readSelectedNonwork } from './nonworkBatch';
import { maxNonworkSelection, selectedNonworkRows, type NonworkReadback, type NonworkStatus } from './nonworkSelection';

const messages: Record<NonworkStatus, string> = {
  confirmed: '確認済み', unknown: '結果不明', held: '個別確認', unsent: '未送信', 'not-selected': '対象外（選択なし）',
};
const observations: Record<NonNullable<NonworkReadback>, string> = {
  confirmed: '非勤務確認済み', unchanged: '確認可能なままです', changed: '確認票の内容が変わりました',
  unverified: '現在の状態を確認できません。再送しないでください',
};

export function NonworkForm({ rows, action, readbackAction }: {
  rows: NonNullable<Awaited<ReturnType<typeof prepareNonwork>>>['rows'];
  action: (form: FormData) => ReturnType<typeof confirmNonwork>;
  readbackAction: (form: FormData) => ReturnType<typeof readSelectedNonwork>;
}) {
  const eligible = rows.map(row => row.label !== '個別確認');
  const [selected, setSelected] = useState<number[]>([]);
  const [consent, setConsent] = useState(false);
  const [receipt, submit, pending] = useActionState(async (previous: NonworkStatus[] | null, form: FormData) => {
    if (previous) return previous;
    const chosen = selectedNonworkRows(form, eligible);
    try {
      const value = await action(form);
      if (chosen && value?.length === rows.length && value.every((status, i) =>
        !eligible[i] ? status === 'held' : chosen.has(i)
          ? Object.hasOwn(messages, status) && status !== 'not-selected' : status === 'not-selected')) return value;
    } catch { /* A missing reply cannot be treated as an unsuccessful write. */ }
    return eligible.map((ready, i) => !ready ? 'held' as const : chosen?.has(i) ? 'unknown' as const : 'not-selected' as const);
  }, null);
  const [readback, check, checking] = useActionState<NonworkReadback[] | 'idle' | null, FormData>(async (_, form) => {
    if (!receipt) return null;
    const chosen = selectedNonworkRows(form, eligible);
    if (!chosen) return null;
    try {
      const value = await readbackAction(form);
      return value?.length === rows.length && value.every((state, i) =>
        chosen.has(i) ? state !== null && Object.hasOwn(observations, state) : state === null) ? value : null;
    } catch { return null; }
  }, 'idle');
  useManualExitWarning(pending);
  const update = (index: number, enabled: boolean) => {
    setSelected(previous => enabled ? [...previous, index].sort((a, b) => a - b) : previous.filter(i => i !== index));
    setConsent(false);
  };
  if (pending) return <Alert role="status" severity="info">選択した票を順に確認しています。再送せずお待ちください。</Alert>;
  if (receipt) {
    const confirmed = receipt.filter(status => status === 'confirmed').length;
    const unknown = receipt.filter(status => status === 'unknown').length;
    const notConfirmed = receipt.filter((status, i) => selected.includes(i) && status !== 'confirmed').length;
    return <Stack spacing={2}>
      <Alert role="status" severity={unknown ? 'warning' : notConfirmed ? 'info' : 'success'}>
        {confirmed}件の確認を記録しました。選ばなかった票は処理していません。
        {unknown > 0 && ' 結果不明の票は再送せず、現在の状態を照合してください。'}
      </Alert>
      <Box component="ol" sx={{ pl: 3 }}>
        {receipt.map((status, i) => <Typography component="li" key={i}>
          {i + 1}番：{messages[status]}
          {selected.includes(i) && Array.isArray(readback) && readback[i] && !checking && '　照合時：' + observations[readback[i]]}
        </Typography>)}
      </Box>
      {selected.length > 0 && <Box component="form" action={check}>
        {selected.map(i => <input key={i} type="hidden" name="selected" value={i} />)}
        <AppButton type="submit" loading={checking} variant="outlined">選択した票の現在の状態を照合する</AppButton>
      </Box>}
      {checking ? <Typography role="status">確認票を読み直しています。再送は行いません。</Typography>
        : readback === null ? <Alert severity="warning">現在の状態を照合できません。再送はしないでください。</Alert>
        : Array.isArray(readback) && <Alert role="status" severity="info">
          現在、非勤務確認済みと確認できたのは{readback.filter(status => status === 'confirmed').length}件です。別の操作による確認も含みます。
        </Alert>}
    </Stack>;
  }
  return <Box component="form" action={submit}>
    <Stack spacing={2}>
      <Typography>根拠資料で非勤務と確認できた票を選んでください。未提出・未確認の日を自動的に非勤務にしません。</Typography>
      <Box component="ol" sx={{ pl: 3 }}>
        {rows.map((row, i) => <Box component="li" key={i}>
          {eligible[i] ? <FormControlLabel
            control={<Checkbox name="selected" value={i} checked={selected.includes(i)}
              disabled={!selected.includes(i) && selected.length >= maxNonworkSelection}
              onChange={(_, checked) => update(i, checked)} />}
            label={[row.day, row.office, row.worker, row.label].join('　')} />
            : <Typography>{[row.day, row.office, row.worker, row.label].join('　')}</Typography>}
        </Box>)}
      </Box>
      {eligible.some(Boolean) && <>
        <Typography role="status">選択済み{selected.length}件（1回に30件まで）。個別確認の票は処理しません。</Typography>
        <FormControlLabel control={<Checkbox required name="consent" value="nonwork"
          checked={consent} disabled={selected.length === 0}
          onChange={(_, checked) => setConsent(checked)} />}
          label={'選んだ' + selected.length + '件について、当日の勤務がなかったことを資料で確認しました'} />
        <AppTextField label="現在のパスワード" name="password" type="password" autoComplete="current-password" required
          slotProps={{ htmlInput: { maxLength: 1024 } }} />
        <AppButton type="submit" disabled={!selected.length || !consent}>選んだ{selected.length}件の非勤務確認を記録する</AppButton>
      </>}
    </Stack>
  </Box>;
}
