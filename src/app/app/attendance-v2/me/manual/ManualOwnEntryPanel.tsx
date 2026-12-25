'use client';

import { useId, useRef, useState } from 'react';
import { AppButton, AppDialog, AppTextField, DateTimeField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Checkbox, FormControlLabel, Stack, Typography } from '@/components/ui/mui';
import {
  checkManualClockIntervals, maxManualDayIntervals, type ManualClockInterval, type ManualIntervalIssue,
  type ManualIntervalKind,
} from './manualIntervalInput';
import { validManualReviewReason } from '../../initial-reviews/reviewPresentation';

export type ManualOwnEntryCommand = Readonly<{
  requestId: string;
  rows: readonly ManualClockInterval[];
  confirmComplete: true;
}>;
export type ManualOwnEntryOutcome = 'submitted' | 'held' | 'denied' | 'changed' | 'unknown';
export type SubmitManualOwnEntry = (command: ManualOwnEntryCommand) => Promise<ManualOwnEntryOutcome>;
type EntryResult = ManualOwnEntryOutcome | 'sending';

type Row = ManualClockInterval & Readonly<{ key: number }>;
type AuthorizedView = 'ready' | 'submitted' | 'held';
export type OwnManualReview = Readonly<{ state: 'pending' | 'approved' | 'unknown' }>
  | Readonly<{ state: 'remanded'; reason: string }>;
const ownReviewMessages: Record<OwnManualReview['state'], string> = {
  pending: '承認待ちです。提出は記録されていますが、この勤務はまだ承認されていません。',
  approved: 'この日の提出は承認済みです。月締め・給与確定とは別の状態です。',
  remanded: 'この日の提出は差し戻されました。',
  unknown: '提出は記録されていますが、現在の承認状況は確認できません。',
};
const captions: Record<ManualIntervalKind, string> = { work: '勤務', break: '休憩' };
const unentered: Row = { key: 0, kind: 'work', from: '', until: '' };
const validation: Record<ManualIntervalIssue, string> = {
  day: '勤務日を確認できません。',
  count: '勤務・休憩は合わせて32区間までです。勤務を1区間以上入力してください。',
  'boundary-kind': '最初と最後の区間は勤務にしてください。',
  incomplete: '開始と終了を両方入力してください。不明な時刻を0時に置き換えないでください。',
  nonpositive: '終了は開始より後の時刻にしてください。この画面では翌日へまたぐ区間を提出できません。',
  overlap: '時刻が前の区間と重複しています。休憩を挟む場合は勤務を分けてください。',
  gap: '前の区間とこの区間の間に空きがあります。勤務・休憩が確認できる場合だけ入力してください。',
};
const outcomes: Record<Exclude<EntryResult, 'sending'>, string> = {
  submitted: '未承認として提出しました。承認済みの勤怠と給与は変わりません。',
  held: '今回は提出できません。この日の状態を確認してください。',
  denied: 'この操作は利用できません。勤怠の担当者へ確認してください。',
  changed: '確認中にこの日の状態が変わりました。入力を再送せず、現在の提出状況を確認してください。',
  unknown: '提出結果を確認できません。再送せず、現在の提出状況を確認してください。',
};

function WorkDay({ day }: Readonly<{ day: string }>) {
  return <Typography>勤務日（日本時間）：<time dateTime={day}>{day}</time></Typography>;
}

function CurrentOutcome({ outcome, readbackHref }: Readonly<{ outcome: EntryResult; readbackHref: string }>) {
  if (outcome === 'sending') return <Typography role="status">提出中です。</Typography>;
  return (
    <Stack spacing={2} alignItems="flex-start">
      <Alert severity={outcome === 'submitted' ? 'success' : 'warning'} role={outcome === 'submitted' ? 'status' : 'alert'}>
        {outcomes[outcome]}
      </Alert>
      <AppButton href={readbackHref} variant="outlined">現在の提出状況を確認</AppButton>
    </Stack>
  );
}

export function ManualWorkIntervalForm({ workDate, readbackHref, submitAction, amendment }: Readonly<{
  workDate: string; readbackHref: string; submitAction: SubmitManualOwnEntry;
  amendment?: { initialRows: readonly ManualClockInterval[]; submit: (input: ManualOwnEntryCommand, reason: string) => Promise<ManualOwnEntryOutcome> };
}>) {
  const [rows, setRows] = useState<Row[]>(() => amendment ? amendment.initialRows.map((row, key) => ({ ...row, key })) : [unentered]);
  const [reason, setReason] = useState('');
  const [triedPreview, setTriedPreview] = useState(false);
  const [verify, setVerify] = useState(false);
  const [complete, setComplete] = useState(false);
  const [outcome, setOutcome] = useState<EntryResult | null>(null);
  const nextKey = useRef(amendment?.initialRows.length ?? 1);
  const attempted = useRef(false);
  const dialogTitle = useId();
  const result = checkManualClockIntervals(workDate, rows);
  const hasBreak = rows.some(row => row.kind === 'break');

  function add(kind: ManualIntervalKind) {
    if (rows.length >= maxManualDayIntervals || attempted.current) return;
    const key = nextKey.current++;
    setRows(previous => previous.length < maxManualDayIntervals ? [...previous, { key, kind, from: '', until: '' }] : previous);
  }

  function setClock(key: number, field: 'from' | 'until', value: string) {
    setRows(previous => previous.map(row => row.key === key ? { ...row, [field]: value } : row));
  }

  const validReason = !amendment || validManualReviewReason(reason.trim());

  async function submit() {
    if (!verify || !complete || 'issue' in result || !validReason || attempted.current) return;
    // Set the attempt lock before any asynchronous work in this mounted page.
    attempted.current = true;
    setVerify(false);
    setOutcome('sending');
    try {
      const input: ManualOwnEntryCommand = {
        rows: rows.map(({ kind, from, until }) => ({ kind, from, until })),
        confirmComplete: true,
        requestId: globalThis.crypto.randomUUID(),
      };
      const result = await (amendment ? amendment.submit(input, reason.trim()) : submitAction(input));
      setOutcome(Object.hasOwn(outcomes, result) ? result : 'unknown');
    } catch {
      setOutcome('unknown');
    }
  }

  if (outcome) return <CurrentOutcome outcome={outcome} readbackHref={readbackHref} />;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        休憩を取った場合は、勤務を前後に分けて休憩を間に入れてください。時刻の空白や重複から実働を推測することはありません。
      </Typography>
      {rows.map((row, index) => {
        const atMidnight = row.until === '24:00:00';
        return (
          <SectionCard key={row.key}>
            <Box component="fieldset" sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
              <Typography component="legend" variant="subtitle1">{index + 1}：{captions[row.kind]}</Typography>
              <Stack spacing={1.5}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <DateTimeField kind="time" label={`${index + 1}：${captions[row.kind]}の開始`} value={row.from} required
                    onChange={event => setClock(row.key, 'from', event.target.value)} slotProps={{ htmlInput: { step: 1 } }} />
                  <DateTimeField kind="time" label={`${index + 1}：${captions[row.kind]}の終了`} value={atMidnight ? '' : row.until}
                    required={!atMidnight} disabled={atMidnight} onChange={event => setClock(row.key, 'until', event.target.value)}
                    slotProps={{ htmlInput: { step: 1 } }} />
                </Stack>
                {row.kind === 'work' && (index === rows.length - 1 || atMidnight) &&
                  <FormControlLabel control={<Checkbox checked={atMidnight}
                    onChange={(_, checked) => setClock(row.key, 'until', checked ? '24:00:00' : '')} />}
                    label="終了は24:00（翌日の0:00）" />}
                {rows.length > 1 && <Box><AppButton variant="text" type="button" aria-label={`${index + 1}の${captions[row.kind]}区間を削除`}
                  onClick={() => setRows(previous => previous.filter(item => item.key !== row.key))}>この区間を削除</AppButton></Box>}
              </Stack>
            </Box>
          </SectionCard>
        );
      })}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton type="button" variant="outlined" disabled={rows.length >= maxManualDayIntervals} onClick={() => add('work')}>勤務区間を追加</AppButton>
        <AppButton type="button" variant="outlined" disabled={rows.length >= maxManualDayIntervals} onClick={() => add('break')}>休憩区間を追加</AppButton>
      </Stack>
      {triedPreview && 'issue' in result && <Alert severity="warning">
        {result.index !== undefined && `区間${result.index + 1}：`}{validation[result.issue]}
      </Alert>}
      {amendment && <AppTextField label="訂正理由" multiline minRows={2} value={reason} required
        onChange={event => setReason(event.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }}
        helperText="承認担当者に伝わる理由を500文字以内で入力します。" />}
      {triedPreview && !validReason && <Alert severity="warning">訂正理由を500文字以内で入力してください。</Alert>}
      <Box><AppButton type="button" onClick={() => {
        setTriedPreview(true);
        if ('issue' in result || !validReason) return;
        setComplete(false);
        setVerify(true);
      }}>入力内容を確認</AppButton></Box>
      {verify && (
        <AppDialog open onClose={() => setVerify(false)} aria-labelledby={dialogTitle}
          title={<span id={dialogTitle}>{amendment ? 'この訂正を未承認として提出しますか？' : '未承認として提出しますか？'}</span>}
          actions={<>
            <AppButton type="button" variant="outlined" onClick={() => setVerify(false)}>入力に戻る</AppButton>
            <AppButton type="button" disabled={!complete} onClick={() => void submit()}>未承認として提出</AppButton>
          </>}>
          <Stack spacing={1}>
            <WorkDay day={workDate} />
            <Box component="ol" sx={{ m: 0, pl: 3 }}>
              {rows.map(row => <Typography component="li" key={row.key}>
                {captions[row.kind]}：{row.from} ～ {row.until}
              </Typography>)}
            </Box>
            {amendment && <Typography>訂正理由：{reason.trim()}</Typography>}
            <Typography>提出しても、承認済みの勤怠と給与は変わりません。</Typography>
            {!hasBreak && <Typography>休憩は入力されていません。休憩を取った場合は入力に戻ってください。</Typography>}
            <FormControlLabel control={<Checkbox checked={complete} onChange={(_, checked) => setComplete(checked)} />}
              label={hasBreak ? 'この日の勤務と休憩をすべて入力しました' : '休憩はなく、この日の勤務をすべて入力しました'} />
          </Stack>
        </AppDialog>
      )}
    </Stack>
  );
}

export function ManualOwnEntryPanel({ workDate, readbackHref, state, review, submitAction, revisionHref }: Readonly<{
  workDate: string; readbackHref: string; state: AuthorizedView; review?: OwnManualReview; submitAction?: SubmitManualOwnEntry; revisionHref?: string;
}>) {
  return (
    <PageLayout>
      <InnerPageHeader title="自分の勤務を手入力" titleComponent="h1" />
      <PageBody maxWidth="sm">
        <Stack spacing={2}>
          <WorkDay day={workDate} />
          {state === 'submitted' ? (
            <>
              <Alert severity={review?.state === 'remanded' ? 'warning' : 'info'} role="status">
                {review ? ownReviewMessages[review.state] : ownReviewMessages.unknown}
              </Alert>
              {review?.state === 'remanded' && (
                <SectionCard>
                  <Typography component="h2" variant="subtitle1">差し戻し理由</Typography>
                  <Typography sx={{ overflowWrap: 'anywhere' }}>{review.reason}</Typography>
                </SectionCard>
              )}
              {revisionHref && <Box><AppButton href={revisionHref}>勤務の訂正を確認</AppButton></Box>}
              <Box><AppButton href={readbackHref} variant="outlined">現在の提出状況を確認</AppButton></Box>
            </>
          ) :
            state === 'ready' && submitAction ? <ManualWorkIntervalForm workDate={workDate} readbackHref={readbackHref} submitAction={submitAction} /> :
              <Alert severity="info">この日の入力は提出できません。空欄や未確認を、勤務なしとして記録することはありません。</Alert>}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
