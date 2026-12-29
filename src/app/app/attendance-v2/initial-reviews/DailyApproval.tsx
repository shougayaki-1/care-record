'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AppButton, AppDialog, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Checkbox, FormControlLabel, Stack, Typography } from '@/components/ui/mui';
import { useAttendanceMenu } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { useManualExitWarning } from '../useManualExitWarning';
import { SubmittedIntervals } from './SubmittedIntervals';
import { dailyReviewHref, dailyReviewQuery } from './dailyReviewReturn';
import { INITIAL_REVIEW_PATH, type InitialReviewDisplay, type ReviewOutcome } from './reviewPresentation';

type Row = { caseId: string; view: InitialReviewDisplay; approve?: () => Promise<ReviewOutcome> };
const messages = {
  sending: '承認を送信中です。',
  approved: '承認しました。',
  changed: '権限・状態・版の変更により承認対象から外れました。',
  denied: '承認できません。権限を確認してください。',
  held: '承認を保留しました。現在の状態を確認してください。',
  unknown: '結果が不明です。再送せず、現在の状態を確認してください。',
};
type Result = keyof typeof messages;

type ApprovalScope = { workDate: string; monthPage?: never } | {
  workDate?: never;
  monthPage: { month: string; back: string; detailQuery: string; next?: string; corrections: number };
};

export function DailyApproval({ workDate, monthPage, rows }: ApprovalScope & { rows: readonly Row[] }) {
  const period = monthPage ? monthPage.month + ' の表示ページ' : workDate;
  return <ApprovalSelection subject="初回提出" period={period}
    prompt="勤務と休憩を確認した初回提出を選んでください。差し戻しは個別の審査で行います。"
    back={monthPage ? monthPage.back : dailyReviewHref(workDate)}
    backLabel={monthPage ? '対象月の担当案件へ' : '対象日の審査一覧へ'} next={monthPage?.next}
    rows={rows.map(({ caseId, view, approve }) => ({
      caseId, label: view.workerLabel + (monthPage ? ' / ' + view.workDate : ''),
      confirmation: view.workerLabel + (monthPage ? ' ' + view.workDate : '') + ' の勤務・休憩を確認済み',
      details: <SubmittedIntervals record={view} />,
      href: INITIAL_REVIEW_PATH + '/' + caseId + (monthPage ? monthPage.detailQuery : dailyReviewQuery(workDate)),
      approve: view.decisionState === 'pending' ? approve : undefined,
      exclusion: view.decisionState === 'approved' ? '承認済み' : view.decisionState === 'remanded'
        ? '差し戻し済み' : 'この日の初回審査待ちに含まれていません',
    }))}>
    {monthPage && <Typography>このページの初回提出{rows.length}件が対象です。別ページは含みません。
      {monthPage.corrections > 0 && '訂正' + monthPage.corrections + '件は対象外です。'}
    </Typography>}
  </ApprovalSelection>;
}

type ApprovalItem = Readonly<{
  caseId: string; label: string; confirmation: string; details: ReactNode; href: string;
  approve?: () => Promise<ReviewOutcome>; exclusion?: string; resultLabel?: string;
}>;

// Initial submissions and corrections have separate reads, actions and
// previews. Share only the explicit selection and single-dispatch workflow.
export function ApprovalSelection({ subject, period, prompt, rows, back, backLabel, next, nextLabel, closingHref, children }: Readonly<{
  subject: '初回提出' | '訂正申請'; period: string; prompt: string; rows: readonly ApprovalItem[];
  back: string; backLabel: string; next?: string; nextLabel?: string; closingHref?: string; children: ReactNode;
}>) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [phase, setPhase] = useState<'choose' | 'confirm' | 'sending' | 'done'>('choose');
  const [results, setResults] = useState<ReadonlyMap<string, Result>>(new Map());
  const [stopped, setStopped] = useState(false);
  const stop = useRef(false);
  const started = useRef(false);
  const summary = useRef<HTMLParagraphElement>(null);
  const sending = phase === 'sending';
  const editing = phase === 'choose' || phase === 'confirm';
  const chosen = rows.filter(row => row.approve && selected.has(row.caseId));
  const count = (...states: Result[]) => [...results.values()].filter(value => states.includes(value)).length;
  useAttendanceMenu(editing && selected.size > 0, sending);
  useManualExitWarning(sending || (editing && selected.size > 0));
  useLayoutEffect(() => {
    stop.current = false;
    return () => { stop.current = true; };
  }, []);
  useLayoutEffect(() => {
    if (phase === 'done') summary.current?.focus();
  }, [phase]);

  async function run() {
    if (started.current || phase !== 'confirm' || !chosen.length) return;
    started.current = true;
    setPhase('sending');
    for (const row of chosen) {
      if (stop.current || !row.approve) break;
      setResults(previous => new Map(previous).set(row.caseId, 'sending'));
      let result: Result = 'unknown';
      try {
        const status = await row.approve();
        if (status === 'approved' || status === 'held' || status === 'changed' || status === 'denied') result = status;
      } catch { /* Preserve the lock when the response is lost. */ }
      setResults(previous => new Map(previous).set(row.caseId, result));
      if (result === 'unknown' || result === 'denied') break;
    }
    setPhase('done');
  }

  return <PageLayout><PageBody maxWidth="sm">
    <PageHeader title={subject + 'の一括承認'} description={period + '（日本時間）の担当案件'} />
    <Stack spacing={2}>
      {editing && children}
      {editing ? <Typography>{prompt}</Typography> :
        <Typography ref={summary} component="p" variant="h6" tabIndex={-1} role="status">
          {sending ? '承認を送信中' : '送信終了'}　承認成功{count('approved')}件、未送信{chosen.length - results.size}件
          {count('changed', 'held', 'denied') > 0 && '、除外・保留' + count('changed', 'held', 'denied') + '件'}
          {count('unknown') > 0 && '、結果不明' + count('unknown') + '件'}
        </Typography>}
      {sending && !stopped && results.size < chosen.length && <AppButton variant="outlined" onClick={() => {
        stop.current = true;
        setStopped(true);
      }}>残りの送信を停止</AppButton>}
      {stopped && <Typography>後続の送信を停止しました。送信済みの操作は取り消されません。</Typography>}
      {rows.map(({ caseId, label, resultLabel, confirmation, details, approve, exclusion, href }) => {
        const result = results.get(caseId);
        const heading = !editing && resultLabel ? resultLabel : label;
        return <SectionCard key={caseId} component="section" aria-label={heading}><Stack spacing={1}>
          <Typography component="h2" variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>{heading}</Typography>
          {result ? <Alert severity={result === 'approved' ? 'success' : result === 'sending' ? 'info' : 'warning'}>
            {messages[result]}
          </Alert> : !approve ? <Typography>対象外：{exclusion}</Typography>
            : editing ? <>
              {details}
              <FormControlLabel label={confirmation} sx={{ overflowWrap: 'anywhere' }}
                control={<Checkbox checked={selected.has(caseId)} onChange={(_, checked) => setSelected(previous => {
                  const next = new Set(previous);
                  if (checked) next.add(caseId);
                  else next.delete(caseId);
                  return next;
                })} />} />
            </> : <Typography>{!selected.has(caseId) ? '選択対象外' : sending && !stopped ? '送信待ち' : '未送信'}</Typography>}
          {!sending && <AppButton variant="text" href={href} sx={{ minHeight: 44 }}
            aria-label={editing ? '個別の審査を開く' : '現在の状態を確認'}>
            {editing ? '個別の審査' : '状態を確認'}
          </AppButton>}
        </Stack></SectionCard>;
      })}
      {!rows.length && <Typography role="status">このページに承認対象の{subject}はありません。</Typography>}
      {editing && rows.length > 0 && <AppButton disabled={!chosen.length} onClick={() => setPhase('confirm')}>選択した{chosen.length}件を確認</AppButton>}
      {!sending && <AppButton variant="outlined" href={back}>{backLabel}</AppButton>}
      {!sending && closingHref && <AppButton variant="outlined" href={closingHref}>月締めに戻る</AppButton>}
      {!sending && next && <AppButton href={next} variant="text">{nextLabel ?? '続きの担当案件を確認'}</AppButton>}
    </Stack>
    <AppDialog open={phase === 'confirm'} onClose={() => setPhase('choose')} title={subject + 'を承認しますか？'}
      actionsSx={{ flexWrap: 'wrap', rowGap: 1 }}
      actions={<>
        <AppButton variant="outlined" onClick={() => setPhase('choose')}>選択に戻る</AppButton>
        <AppButton onClick={() => void run()}>{chosen.length}件を承認</AppButton>
      </>}>
      <Stack spacing={2}>
        <Typography>{period}（日本時間）。案件ごとに権限と版を再確認し、競合した案件は除外します。承認済みの結果は保持します。月締め・給与確定は行いません。</Typography>
        {editing && chosen.map(row => <Stack key={row.caseId}>
          <Typography component="h3" variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>{row.label}</Typography>
          {row.details}
        </Stack>)}
      </Stack>
    </AppDialog>
  </PageBody></PageLayout>;
}
