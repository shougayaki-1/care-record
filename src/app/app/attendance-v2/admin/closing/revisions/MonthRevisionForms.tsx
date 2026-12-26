'use client';

import { useActionState, useRef, useState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Box, Stack } from '@/components/ui/mui';
import type { ReopenOutcome, requestAttendanceReseal } from '../../../manualRevisionServer';

const root = '/app/attendance-v2/admin/closing';
export function ReopenAttendanceForm({ confirm, href, listHref }: Readonly<{
  confirm: (previous: ReopenOutcome, form: FormData) => Promise<ReopenOutcome>; href: string; listHref: string;
}>) {
  const attempted = useRef(false);
  const [result, submit, pending] = useActionState<ReopenOutcome, FormData>(async (previous, form) => {
    if (attempted.current || previous !== 'idle') return previous;
    attempted.current = true;
    try { return await confirm(previous, form); } catch { return 'unknown'; }
  }, 'idle');
  if (result !== 'idle') return <Stack spacing={1.5}>
    <Alert role="status" severity={result === 'reopened' ? 'success' : 'warning'}>{result === 'reopened'
      ? '勤怠の締めを解除しました。旧版は保全されています。締め直しは別の権限と確認が必要です。'
      : result === 'unknown' ? '結果を確認できません。再送せず、現在の状態を確認してください。'
        : '締めを解除できませんでした。最新の状態を確認してください。'}</Alert>
    <AppButton href={href} variant="outlined">現在の状態を確認</AppButton>
    <AppButton href={listHref} variant="text">締め直し一覧へ</AppButton>
  </Stack>;
  return <Box component="form" action={submit}><Stack spacing={1.5}>
    <AppTextField label="締めを解除する理由" name="reason" required multiline minRows={2}
      disabled={pending} slotProps={{ htmlInput: { maxLength: 1000 } }} />
    <AppTextField label="現在のパスワード" name="password" type="password" required disabled={pending}
      autoComplete="current-password" slotProps={{ htmlInput: { maxLength: 1024 } }} />
    <AppButton type="submit" loading={pending}>本人確認して勤怠の締めを解除</AppButton>
  </Stack></Box>;
}
type ResealReply = Awaited<ReturnType<typeof requestAttendanceReseal>>;
export function ResealPreparation({ prepare, href, returnQuery }: Readonly<{ prepare: () => Promise<ResealReply>; href: string; returnQuery?:string }>) {
  const once = useRef(false);
  const [result, setResult] = useState<ResealReply | 'sending' | null>(null);
  async function open() {
    if (once.current) return;
    once.current = true;
    setResult('sending');
    try { setResult(await prepare()); } catch { setResult({ status: 'unknown' }); }
  }
  if (result && result !== 'sending') return result.status === 'prepared' ? <Stack spacing={1}>
    <Alert severity="info" role="status">締め直しの確認票を用意しました。まだ締めていません。</Alert>
    <AppButton href={`${root}/approved-month/${result.caseId}${returnQuery??''}`}>月次集計・締めの確認へ</AppButton>
  </Stack> : <Stack spacing={1}>
    <Alert severity="warning" role="status">{result.status === 'unknown'
      ? '結果を確認できません。再送せず一覧を読み直してください。' : '確認票を準備できません。対象と権限を確認してください。'}</Alert>
    <AppButton href={href} variant="outlined">現在の一覧を確認</AppButton>
  </Stack>;
  return <AppButton type="button" loading={result === 'sending'} onClick={() => void open()}>締め直しの確認票を準備</AppButton>;
}
