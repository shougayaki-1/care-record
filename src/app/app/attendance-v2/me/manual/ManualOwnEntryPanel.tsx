'use client';

import { useManualExitWarning } from '../../useManualExitWarning';
import { useEffect, useId, useRef, useState } from 'react';
import { AppButton, AppDialog, AppTextField, DateTimeField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { useAttendanceMenu } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { Alert, Box, Checkbox, FormControlLabel, Stack, Typography } from '@/components/ui/mui';
import {
  checkManualClockIntervals, maxManualDayIntervals, type ManualClockInterval, type ManualIntervalIssue,
  type ManualIntervalKind,
} from './manualIntervalInput';
import { CorrectionBreakDialog } from './CorrectionBreakDialog';
import { ManualCorrectionTotals } from '../../ManualCorrectionTotals';
import { SubmittedIntervals } from '../../initial-reviews/SubmittedIntervals';
import { REVIEW_REASON_MAX_CODE_POINTS, reviewWorkedDuration, validManualReviewReason } from '../../initial-reviews/reviewPresentation';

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
  const readbackId = useId();
  useEffect(() => {
    if (outcome === 'sending') return;
    // The confirmation dialog is removed in the same transition. Restore
    // focus after its cleanup, rather than competing with its focus trap.
    const frame = requestAnimationFrame(() => document.getElementById(readbackId)?.focus());
    return () => cancelAnimationFrame(frame);
  }, [outcome, readbackId]);
  if (outcome === 'sending') return <Typography role="status">提出中です。</Typography>;
  return (
    <Stack spacing={2} alignItems="flex-start">
      <Alert severity={outcome === 'submitted' ? 'success' : 'warning'} role={outcome === 'submitted' ? 'status' : 'alert'}>
        {outcomes[outcome]}
      </Alert>
      <AppButton id={readbackId} href={readbackHref} variant="outlined">現在の提出状況を確認</AppButton>
    </Stack>
  );
}

export function ManualWorkIntervalForm({ workDate, readbackHref, submitAction, amendment, returnHref }: Readonly<{
  workDate: string; readbackHref: string; submitAction: SubmitManualOwnEntry; returnHref?: string;
  amendment?: { initialRows: readonly ManualClockInterval[]; previousApprovedSeconds: number | null;
    submit: (input: ManualOwnEntryCommand, reason: string) => Promise<ManualOwnEntryOutcome> };
}>) {
  const [rows, setRows] = useState<Row[]>(() => amendment ? amendment.initialRows.map((row, key) => ({ ...row, key })) : [unentered]);
  const [splitKey, setSplitKey] = useState<number | null>(null);
  const splitRow = rows.find(row => row.key === splitKey);
  const [reason, setReason] = useState('');
  const [triedPreview, setTriedPreview] = useState(false);
  const [verify, setVerify] = useState(false);
  const [complete, setComplete] = useState(false);
  const [outcome, setOutcome] = useState<EntryResult | null>(null);
  const original = amendment?.initialRows ?? [unentered];
  const edited = reason !== '' || complete || verify || splitKey !== null || rows.length !== original.length
    || rows.some((row, index) => {
      const initial = original[index];
      return row.kind !== initial.kind || row.from !== initial.from || row.until !== initial.until;
    });
  useManualExitWarning(outcome === 'sending' || (outcome === null && edited));
  const nextKey = useRef(amendment?.initialRows.length ?? 1);
  const baseline = amendment?.initialRows ?? [unentered];
  useAttendanceMenu(outcome === null && (reason !== '' || verify || complete || rows.length !== baseline.length
    || rows.some((row, index) => {
      const initial = baseline[index];
      return row.kind !== initial.kind || row.from !== initial.from || row.until !== initial.until;
    })), outcome === 'sending');
  const attempted = useRef(false);
  const dialogTitle = useId();
  const formId = useId();
  const fieldId = (key: number, field: 'from' | 'until' | 'midnight' | 'remove' | 'group') => `${formId}-${key}-${field}`;
  const reasonId = `${formId}-reason`;
  const formAlertId = `${formId}-validation`;
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);
  const focus = (id: string) => setFocusTarget({ id });
  const result = checkManualClockIntervals(workDate, rows);
  const workedSeconds = verify && 'intervals' in result
    ? result.intervals.reduce((sum, row) => row.kind === 'work' ? sum + (row.endSecond - row.startSecond) : sum, 0)
    : null;
  const issue = 'issue' in result ? result : null;
  const alertIndex = issue?.index ?? (issue?.issue === 'boundary-kind' ? rows[0]?.kind !== 'work' ? 0 : rows.length - 1 : undefined);
  const intervalAlert = triedPreview && issue ? (
    <Alert id={formAlertId} tabIndex={-1} severity="warning">
      {issue.index !== undefined && `区間${issue.index + 1}：`}{validation[issue.issue]}
    </Alert>
  ) : null;
  const hasBreak = rows.some(row => row.kind === 'break');

  function add(kind: ManualIntervalKind) {
    if (rows.length >= maxManualDayIntervals || attempted.current) return;
    const key = nextKey.current++;
    setRows(previous => previous.length < maxManualDayIntervals ? [...previous, { key, kind, from: '', until: '' }] : previous);
    focus(fieldId(key, 'from'));
  }

  function insertBreak(from: string, until: string) {
    if (!amendment || !splitRow || attempted.current || rows.length + 2 > maxManualDayIntervals) return;
    const rest: Row = { key: nextKey.current++, kind: 'break', from, until };
    const resume: Row = { ...splitRow, key: nextKey.current++, from: until };
    setRows(rows.flatMap(row => row.key === splitKey ? [{ ...row, until: from }, rest, resume] : [row]));
    setComplete(false);
    setSplitKey(null);
    focus(fieldId(rest.key, 'from'));
  }

  function remove(index: number) {
    const neighbor = rows[index + 1] ?? rows[index - 1];
    if (!neighbor) return;
    setRows(previous => previous.filter(item => item.key !== rows[index].key));
    focus(fieldId(neighbor.key, 'from'));
  }

  function setClock(key: number, field: 'from' | 'until', value: string) {
    setRows(previous => previous.map(row => row.key === key ? { ...row, [field]: value } : row));
  }

  const trimmedReason = reason.trim();
  const validReason = !amendment || validManualReviewReason(trimmedReason);
  const reasonError = !validReason
    ? !trimmedReason ? '訂正理由を入力してください。'
      : /[\p{Cc}\p{Cf}\p{Cs}]/u.test(trimmedReason) ? '訂正理由に改行や使用できない文字が含まれています。1行の文章にしてください。'
      : `訂正理由は${REVIEW_REASON_MAX_CODE_POINTS}文字以内で入力してください。`
    : undefined;

  function intervalError(index: number, field: 'from' | 'until') {
    if (!triedPreview || !issue) return false;
    if (issue.issue === 'boundary-kind') return false;
    if (issue.index === undefined) return false;
    if (issue.issue === 'gap' || issue.issue === 'overlap') {
      return (index === issue.index && field === 'from') || (index === issue.index - 1 && field === 'until');
    }
    return index === issue.index;
  }

  function preview() {
    setTriedPreview(true);
    if (issue) {
      if (issue.index !== undefined) {
        const row = rows[issue.index];
        const field = issue.issue === 'nonpositive' || (issue.issue === 'incomplete' && row.from)
          ? row.until === '24:00:00' ? 'midnight' : 'until'
          : 'from';
        focus(fieldId(row.key, field));
      } else if (issue.issue === 'boundary-kind') {
        const index = rows[0]?.kind !== 'work' ? 0 : rows.length - 1;
        focus(fieldId(rows[index].key, rows.length > 1 ? 'remove' : 'group'));
      } else {
        focus(formAlertId);
      }
      return;
    }
    if (!validReason) {
      focus(reasonId);
      return;
    }
    setComplete(false);
    setVerify(true);
  }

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
      {amendment && rows.length + 2 > maxManualDayIntervals && <Typography variant="body2">
        勤務を休憩で分けると区間が2つ増えるため、上限の{maxManualDayIntervals}区間を超えます。
      </Typography>}
      {rows.map((row, index) => {
        const atMidnight = row.until === '24:00:00';
        return (
          <SectionCard key={row.key}>
            <Box component="fieldset" id={fieldId(row.key, 'group')} tabIndex={-1}
              aria-describedby={triedPreview && issue?.issue === 'boundary-kind' && alertIndex === index ? formAlertId : undefined} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
              <Typography component="legend" variant="subtitle1">{index + 1}：{captions[row.kind]}</Typography>
              <Stack spacing={1.5}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <DateTimeField id={fieldId(row.key, 'from')} error={intervalError(index, 'from')} kind="time" label={`${index + 1}：${captions[row.kind]}の開始`} value={row.from} required
                    onChange={event => setClock(row.key, 'from', event.target.value)} slotProps={{ htmlInput: { step: 1, 'aria-describedby': intervalError(index, 'from') ? formAlertId : undefined } }} />
                  <DateTimeField id={fieldId(row.key, 'until')} error={!atMidnight && intervalError(index, 'until')} kind="time" label={`${index + 1}：${captions[row.kind]}の終了`} value={atMidnight ? '' : row.until}
                    required={!atMidnight} disabled={atMidnight} onChange={event => setClock(row.key, 'until', event.target.value)}
                    slotProps={{ htmlInput: { step: 1, 'aria-describedby': !atMidnight && intervalError(index, 'until') ? formAlertId : undefined } }} />
                </Stack>
                {row.kind === 'work' && (index === rows.length - 1 || atMidnight) &&
                  <FormControlLabel control={<Checkbox id={fieldId(row.key, 'midnight')} checked={atMidnight}
                    slotProps={{ input: { 'aria-describedby': atMidnight && intervalError(index, 'until') ? formAlertId : undefined, 'aria-invalid': atMidnight && intervalError(index, 'until') ? true : undefined } }}
                    onChange={(_, checked) => setClock(row.key, 'until', checked ? '24:00:00' : '')} />}
                    label="終了は24:00（翌日の0:00）" />}
                {amendment && row.kind === 'work' && 'intervals' in checkManualClockIntervals(workDate, [row]) &&
                  <Box><AppButton type="button" variant="outlined" aria-label={`区間${index + 1}の途中に休憩を入れる`}
                    disabled={rows.length + 2 > maxManualDayIntervals} sx={{ minHeight: { xs: 44, sm: 36 } }}
                    onClick={() => setSplitKey(row.key)}>途中に休憩を入れる</AppButton></Box>}
                {rows.length > 1 && <Box><AppButton id={fieldId(row.key, 'remove')} variant="text" type="button"
                  aria-label={`この区間を削除（${index + 1}：${captions[row.kind]}）`}
                  aria-describedby={triedPreview && issue?.issue === 'boundary-kind' && row.kind !== 'work' && (index === 0 || index === rows.length - 1) ? formAlertId : undefined}
                  sx={{ minHeight: { xs: 44, sm: 36 } }} onClick={() => remove(index)}>この区間を削除</AppButton></Box>}
                {alertIndex === index && intervalAlert}
              </Stack>
            </Box>
          </SectionCard>
        );
      })}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton type="button" variant="outlined" sx={{ minHeight: { xs: 44, sm: 36 } }} disabled={rows.length >= maxManualDayIntervals} onClick={() => add('work')}>勤務区間を追加</AppButton>
        <AppButton type="button" variant="outlined" sx={{ minHeight: { xs: 44, sm: 36 } }} disabled={rows.length >= maxManualDayIntervals} onClick={() => add('break')}>休憩区間を追加</AppButton>
      </Stack>
      {splitRow && <CorrectionBreakDialog day={workDate} row={splitRow}
        cancel={() => setSplitKey(null)} apply={insertBreak} />}
      {alertIndex === undefined && intervalAlert}
      {amendment && <AppTextField id={reasonId} error={triedPreview && !validReason} label="訂正理由" multiline minRows={2} value={reason} required
        onChange={event => setReason(event.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }}
        helperText={triedPreview && reasonError ? reasonError : "承認担当者に伝わる理由を500文字以内で入力します。"} />}
      <Box><AppButton type="button" sx={{ minHeight: { xs: 44, sm: 36 } }} onClick={preview}>入力内容を確認</AppButton></Box>
      {returnHref && <Box>
        <AppButton href={returnHref} intent="secondary" variant="text">同じ日のマイ勤怠へ戻る</AppButton>
        <Typography variant="body2" color="text.secondary">未提出の入力は保存されません。</Typography>
      </Box>}
      {verify && (
        <AppDialog open onClose={() => setVerify(false)} aria-labelledby={dialogTitle}
          title={<span id={dialogTitle}>{amendment ? 'この訂正を未承認として提出しますか？' : '未承認として提出しますか？'}</span>}
          actions={<>
            <AppButton type="button" variant="outlined" onClick={() => setVerify(false)}>入力に戻る</AppButton>
            <AppButton type="button" disabled={!complete} onClick={() => void submit()}>未承認として提出</AppButton>
          </>}>
          <Stack spacing={1}>
            <WorkDay day={workDate} />
            {workedSeconds !== null && (amendment
              ? <ManualCorrectionTotals stage="preview" previous={amendment.previousApprovedSeconds} proposed={workedSeconds} />
              : <Typography>今回入力した実働（提出前）：{reviewWorkedDuration(workedSeconds)}</Typography>)}
            {amendment && <>
              <Typography component="p" variant="subtitle2">訂正画面を開いた時の区間（承認版とは限りません）</Typography>
              <Box component="ol" aria-label="入力前の区間" sx={{ m: 0, pl: 3 }}>
                {amendment.initialRows.map((row, index) => <Typography component="li" key={index}>
                  {captions[row.kind]}：{row.from} ～ {row.until}
                </Typography>)}
              </Box>
              <Typography component="p" variant="subtitle2">今回提出する区間</Typography>
            </>}
            <SubmittedIntervals record={{ workDate, intervals: rows }} onEdit={index => {
              setComplete(false);
              setVerify(false);
              focus(fieldId(rows[index].key, 'from'));
            }} />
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

export function ManualOwnEntryPanel({ workDate, readbackHref, state, review, submitAction, revisionHref, returnHref, actualsHref }: Readonly<{
  workDate: string; readbackHref: string; state: AuthorizedView; review?: OwnManualReview; submitAction?: SubmitManualOwnEntry; revisionHref?: string; returnHref?: string;
  actualsHref?: string;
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
                  <Typography variant="body2" color="text.secondary" mt={1.5}>
                    {revisionHref
                      ? '「勤務の訂正を確認」で勤務日と訂正の状況を確認してください。入力欄がある場合は、差し戻し理由に沿って勤務・休憩の区間を見直してください。'
                      : '「現在の提出状況を確認」で最新の状態を確認してください。差し戻しが続き、対応方法が分からない場合は、勤務日を添えて担当者に相談してください。'}
                  </Typography>
                </SectionCard>
              )}
              {revisionHref && <Box><AppButton href={revisionHref}>勤務の訂正を確認</AppButton></Box>}
              <Box><AppButton href={readbackHref} variant="outlined">現在の提出状況を確認</AppButton></Box>
              {actualsHref && <Box><AppButton href={actualsHref} variant="outlined">この日の実働と日超過を確認</AppButton></Box>}
              {returnHref && <Box><AppButton href={returnHref} intent="secondary" variant="text">同じ日のマイ勤怠へ戻る</AppButton></Box>}
            </>
          ) :
            state === 'ready' && submitAction ? <ManualWorkIntervalForm workDate={workDate} readbackHref={readbackHref} submitAction={submitAction} returnHref={returnHref} /> :
              <>
                <Alert severity="info">この日の入力は提出できません。空欄や未確認を、勤務なしとして記録することはありません。</Alert>
                {state === 'held' && <Box><AppButton href={readbackHref} variant="outlined">この日の状態を再確認</AppButton></Box>}
              </>}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
