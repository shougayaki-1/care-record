'use client';

import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Alert, Box, Stack } from '@/components/ui/mui';
import { REVIEW_REASON_MAX_CODE_POINTS, validManualReviewReason } from '../../../initial-reviews/reviewPresentation';
import type { ReopenOutcome, requestAttendanceReseal } from '../../../manualRevisionServer';

const root = '/app/attendance-v2/admin/closing';
export function ReopenAttendanceForm({ confirm, href, children, recovery = false }: Readonly<{
  recovery?: boolean;
  confirm: (previous: ReopenOutcome, form: FormData) => Promise<ReopenOutcome>; href: string; children: ReactNode;
}>) {
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  const valid = validManualReviewReason(trimmed);
  const subject = recovery ? '再確認の理由' : '解除理由';
  const feedback = !trimmed ? `${subject}を入力してください。`
    : Array.from(trimmed).length > REVIEW_REASON_MAX_CODE_POINTS ? `${subject}は${REVIEW_REASON_MAX_CODE_POINTS}文字以内で入力してください。`
      : `${subject}に改行や使用できない文字が含まれています。1行で入力してください。`;
  const receipt = useRef<HTMLDivElement>(null);
  const attempted = useRef(false);
  const [result, submit, pending] = useActionState<ReopenOutcome, FormData>(async (previous, form) => {
    if (attempted.current || previous !== 'idle') return previous;
    attempted.current = true;
    try { return await confirm(previous, form); } catch { return 'unknown'; }
  }, 'idle');
  useEffect(() => {
    if (result !== 'idle' && document.activeElement === document.body) receipt.current?.focus();
  }, [result]);
  if (pending) return <Alert role="status" severity="info">本人確認と{recovery ? '変更の再確認' : '締めの解除'}処理中です。再送せずお待ちください。</Alert>;
  if (result !== 'idle') return <Stack spacing={1.5}>
    <Alert ref={receipt} tabIndex={-1} role="status" severity={result === 'reopened' || result === 'recovered' ? 'success' : 'warning'}>{result === 'reopened'
      ? '勤怠の締めを解除しました。旧版は保全されています。締め直しは別の権限と確認が必要です。'
      : result === 'recovered' ? '解除後の変更を再確認しました。まだ締めていません。締め直し一覧で確認票を準備してください。'
      : result === 'unknown' ? '結果を確認できません。再送せず、現在の状態を確認してください。'
        : recovery ? '変更を再確認できませんでした。最新の状態を確認してください。' : '締めを解除できませんでした。最新の状態を確認してください。'}</Alert>
    <AppButton href={href} variant="outlined">現在の状態を確認</AppButton>
  </Stack>;
  return <>{children}<Box component="form" action={submit} onSubmit={event => {
    if (!valid || attempted.current) event.preventDefault();
  }}><Stack spacing={1.5}>
    <AppTextField label={recovery ? '再確認の理由' : '締めを解除する理由'} name="reason" required multiline minRows={2}
      value={reason} onChange={event => setReason(event.target.value)} error={reason.length > 0 && !valid}
      helperText={reason.length > 0 && !valid ? feedback : `1行、${REVIEW_REASON_MAX_CODE_POINTS}文字以内で入力してください。`} />
    <AppTextField label="現在のパスワード" name="password" type="password" required
      autoComplete="current-password" slotProps={{ htmlInput: { maxLength: 1024 } }} />
    <AppButton type="submit" disabled={!valid}>{recovery ? '本人確認して全変更を再確認' : '本人確認して勤怠の締めを解除'}</AppButton>
  </Stack></Box></>;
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
