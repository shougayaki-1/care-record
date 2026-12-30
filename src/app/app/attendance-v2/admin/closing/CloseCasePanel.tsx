'use client';

import { useActionState, useState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { CloseCaseView, CloseLane, CloseOutcome } from './closeCaseWeb';
import type { CloseNavigation } from './closeNavigation';
import { secondsLabel } from './closePresentation';
import { MonthCloseDaySummary } from './MonthCloseReviewSummary';
import { CandidateRecheck } from '../ordinary-calculation/CandidateRecheck';
import type { CandidateRecheckAction } from '../ordinary-calculation/candidateRecheckServer';

type Result = Readonly<{ outcome: CloseOutcome; inboxHref?: string }>;
type Props = {
  lane: CloseLane;
  view: CloseCaseView;
  request?: (form: FormData) => Promise<boolean>;
  multiOffice?: readonly { day: string; workedSeconds: number }[];
  navigation?:CloseNavigation;
  nonworkReadbackHref?: string;
  inboxHref?: string;
  action?: (previous: CloseOutcome, form: FormData) => Promise<Result>;
  recheckAction?: CandidateRecheckAction;
};
export function CloseCasePanel({ lane, view, request, multiOffice, navigation, nonworkReadbackHref, inboxHref, action, recheckAction }: Readonly<Props>) {
  const [result, submit, pending] = useActionState<Result, FormData>(async (previous, form) => {
    if (previous.outcome !== 'idle' || !action) return previous;
    try { return await action(previous.outcome, form); } catch { return { outcome: 'unknown' }; }
  }, { outcome: 'idle' });
  const { outcome } = result;
  const returnHref = outcome === 'idle' ? inboxHref : result.inboxHref;
  return (
    <PageLayout>
      <InnerPageHeader title={lane === 'nonwork' ? '勤怠V2：非勤務の確認' : '勤怠V2：月次集計・締め'} titleComponent="h1" />
      <PageBody maxWidth="sm">
        <SectionCard>
          <Stack spacing={2}>
            {!pending && outcome === 'idle' && 'workerLabel' in view && <>
              <Box component="dl" sx={{ m: 0, overflowWrap: 'anywhere' }}>
                <Typography component="dt" variant="body2" color="text.secondary">対象事業所</Typography>
                <Typography component="dd" sx={{ m: 0, mb: 1 }}>{view.officeLabel}</Typography>
                <Typography component="dt" variant="body2" color="text.secondary">対象職員</Typography>
                <Typography component="dd" sx={{ m: 0 }}>{view.workerLabel}</Typography>
              </Box>
              {'workDate' in view && <>
                <Typography>対象日（日本時間）：<time dateTime={view.workDate}>{view.workDate}</time></Typography>
                <Typography>{view.kind === 'confirmed-holiday' ? '保護資料で確認された休日・非勤務' : '保護資料で確認された非勤務'}</Typography>
                <Typography variant="body2">受け取った証拠と照合してください。休日や未提出であることだけでは非勤務と確認できません。</Typography>
              </>}
              {'days' in view && <>
                <Typography>対象月（日本時間）：{view.periodStart.slice(0, 7)}</Typography>
                <Typography>確認済み実働合計：{view.confirmedWorkedSeconds === null ? '未確定' : secondsLabel(view.confirmedWorkedSeconds)}</Typography>
                {multiOffice?.length ? <Stack spacing={0.5}>
                  <Typography component="h2" variant="subtitle1">複数事業所の通算実働（参考）</Typography>
                  <Typography variant="body2">閲覧を許可された日のみ表示します。重複時間は一度だけ数え、この事業所の締めには加算しません。</Typography>
                  {multiOffice.map(row => <Typography key={row.day}>
                    <time dateTime={row.day}>{row.day}</time>　{secondsLabel(row.workedSeconds)}
                  </Typography>)}
                </Stack> : null}
                {request && <RequestTotals request={request} start={view.periodStart} />}
                <MonthCloseDaySummary days={view.days} />
                <MonthlyChecks key={view.periodStart + view.status} view={view} navigation={navigation} />
                <Typography variant="body2">勤怠のみを締めます。給与計算・出力は行いません。</Typography>
              </>}
            </>}
            {pending ? <Alert severity="info" role="status">本人確認と記録の処理中です。再送せずお待ちください。</Alert>
              : outcome === 'confirmed' ? <Alert severity="success" role="status">{lane === 'nonwork' ? 'この日の非勤務確認を記録しました。' : '対象月の勤怠締めを記録しました。'}</Alert>
              : view.status === 'finalized' ? <CandidateRecheck recheckAction={recheckAction}>
                <Alert severity="info" role="status">対象月は締め済みです。今回の操作による確定かは確認できません。</Alert>
                {(navigation?.timeHref || navigation?.amountHref) && <Typography component="h2" variant="subtitle1">締め後の算定候補</Typography>}
                {navigation?.timeHref&&<AppButton href={navigation.timeHref} variant="outlined">この案件の時間候補を確認</AppButton>}
                {navigation?.amountHref&&<AppButton href={navigation.amountHref} variant="outlined">この案件の支給額候補を確認</AppButton>}
                {navigation&&<Typography variant="body2">算定候補の確認と正式給与・支払・出力は別です。候補を確認できない場合も、締め済みの表示から金額や支払状況を推定しません。</Typography>}
              </CandidateRecheck>
              : view.status === 'confirmed' ? <Alert severity="info" role="status">この日の非勤務確認は記録済みです。今回の操作による記録かは確認できません。</Alert>
              : outcome === 'unknown' ? <Alert severity="warning">結果を確認できません。同じ操作を再送せず、ページを読み直して記録の状態を確認してください。</Alert>
              : outcome === 'unavailable' || view.status === 'held' ? <Alert severity="warning">現在この確認は行えません。内容と有効期限を保全担当に確認してください。</Alert>
              : view.status === 'incomplete' ? null
              : action ? <Box component="form" action={submit}>
                <Stack spacing={1.5} sx={{ alignItems: { xs: 'stretch', sm: 'flex-start' } }}>
                  <input type="hidden" name="intent" value="confirm-fixed-close-case" />
                  <AppTextField type="password" name="password" label="現在のパスワード" required
                    autoComplete="current-password" slotProps={{ htmlInput: { maxLength: 1024 } }} />
                  <AppButton type="submit">{lane === 'nonwork' ? '本人確認して非勤務を記録' : '本人確認して勤怠を締める'}</AppButton>
                </Stack>
              </Box> : <Alert severity="info">このアカウントではこの操作のパスワード再認証を利用できません。</Alert>}
            {navigation && outcome !== 'idle' &&<AppButton href={navigation.readbackHref} variant="outlined">現在の締め状態を確認</AppButton>}
            {lane === 'nonwork' && nonworkReadbackHref && outcome !== 'idle' &&
              <AppButton href={nonworkReadbackHref} variant="outlined">この日の非勤務確認を読み直す</AppButton>}
            {!pending && returnHref && <AppButton href={returnHref} variant="outlined" sx={{ minHeight: 44 }}>
              担当の確認票一覧に戻る
            </AppButton>}
            {navigation && <>
              {!pending && outcome === 'idle' && view.status === 'finalized' && <Stack spacing={0.5}>
                <Typography component="h2" variant="subtitle1">締め後の訂正を確認</Typography>
                <Typography variant="body2">承認済みの訂正がある場合、対象月の締め解除・締め直しの担当一覧で確認します。対象職員の案件があるとは限りません。</Typography>
              </Stack>}
              <AppButton href={navigation.listHref} variant="text">締め解除・締め直し一覧へ</AppButton>
            </>}
          </Stack>
        </SectionCard>
      </PageBody>
    </PageLayout>
  );
}

function MissingDayLink({ href, day, label, number, total }: {
  href: string; day: string; label: string; number: number; total: number;
}) {
  return <Stack spacing={0.5}>
    <Typography variant="body2">
      <time dateTime={day}>{day}</time> の担当確認先（未確認日の{number}件目／{total}件）
    </Typography>
    <AppButton href={href} variant="outlined" aria-label={label + 'へ（' + day + 'の担当確認先）'}
      sx={{ minHeight: 44, px: 0.5 }}>
      {label}へ
    </AppButton>
  </Stack>;
}

function MonthlyChecks({ view, navigation }: Readonly<{
  view: Extract<CloseCaseView, { days: unknown }>;
  navigation?: CloseNavigation;
}>) {
  type Filter = 'all' | typeof view.days[number]['state'];
  const [filter, setFilter] = useState<Filter>('all');
  const incomplete = view.status === 'incomplete';
  const missing = view.days.filter(day => day.state === 'unconfirmed');
  const selected = incomplete ? navigation?.dayReview : undefined;
  const index = missing.findIndex(d => d.day === selected?.day);
  const previous = index > 0 ? missing[index - 1] : undefined;
  const previousHref = previous && navigation?.missingDayLinks?.[previous.day];
  const next = index < 0 ? undefined : missing[index + 1];
  const nextHref = next && navigation?.missingDayLinks?.[next.day];
  const first = missing[0];
  const firstHref = first && navigation?.missingDayLinks?.[first.day];
  const groups = [
    { value: 'all', label: 'すべて', days: view.days },
    { value: 'unconfirmed', label: '未確認のみ', days: missing },
    { value: 'work', label: '勤務確認済み', days: view.days.filter(d => d.state === 'work') },
    { value: 'confirmed-nonwork', label: '非勤務確認済み', days: view.days.filter(d => d.state === 'confirmed-nonwork') },
  ] as const;
  const options = groups.filter(group => group.days.length > 0);
  const active = (incomplete && options.find(group => group.value === filter)) || groups[0];
  const visible = active.days;
  return <>
    {incomplete && <>
      <Alert severity="info">未確認の日が{view.missingDays}日あります。未確認はゼロにせず、全日がそろうまで締めません。</Alert>
      <Alert severity="warning">
        締め・支払の期日は確認票の有効期限とは別です。解消できない場合は期日前に責任者へ代替確認を引き継ぎ、支払期限の延期や未確認時間のゼロ化を行わないでください。
      </Alert>
      <Typography variant="body2">
        未確認の日は、提供元や担当者に確認してください。未提出だけで非勤務と判断できません。手入力の非勤務は保護資料と確認票、訪問勤務の非勤務は本人の申告と別の担当者による確認が必要です。
      </Typography>
      {!selected && firstHref && <MissingDayLink href={firstHref} day={first.day} label="最初の未確認日"
          number={1} total={missing.length} />}
      {selected && index >= 0 && <Stack spacing={1}>
        <Typography component="h2" variant="subtitle1" id="closing-day-review" tabIndex={-1} sx={{ scrollMarginTop: 12 }}>
          <time dateTime={selected.day}>{selected.day}</time> の担当確認先（未確認日の{index + 1}件目／{missing.length}件）
        </Typography>
        {selected.href || selected.visitHref ? <>
          <Typography variant="body2">同日の審査担当一覧です。対象職員の案件があるとは限りません。</Typography>
          {selected.summary && <Typography role="status" variant="body2">
            担当一覧の先頭ページ：初回提出 {selected.summary.initial}件、訂正 {selected.summary.correction}件。
            {selected.summary.hasMore && '担当一覧で続きを確認できます。'}
            {!selected.summary.initial && !selected.summary.correction && '表示できる案件がなくても、非勤務や確認済みとはみなしません。'}
          </Typography>}
          {selected.href && <AppButton href={selected.href} variant="outlined" sx={{ minHeight: 44 }}>この日の担当審査を開く</AppButton>}
          {selected.visitHref && <AppButton href={selected.visitHref} variant="outlined" sx={{ minHeight: 44 }}>
            この日の訪問勤務の確認を開く
          </AppButton>}
        </> : <Alert severity="info">この日の担当審査を確認できません。保全担当にご確認ください。</Alert>}
        {previousHref && <MissingDayLink href={previousHref} day={previous.day} label="前の未確認日"
          number={index} total={missing.length} />}
        {nextHref && <MissingDayLink href={nextHref} day={next.day} label="次の未確認日"
          number={index + 2} total={missing.length} />}
      </Stack>}
      {options.length > 2 && <Stack role="group" aria-label="確認状況で日を絞り込む"
        direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {options.map(option => <AppButton key={option.value} type="button" aria-pressed={active.value === option.value}
          variant={active.value === option.value ? 'contained' : 'outlined'} sx={{ minHeight: 44 }}
          onClick={() => setFilter(option.value)}>{option.label} {option.days.length}日</AppButton>)}
      </Stack>}
    </>}
    <Box component="ul" aria-label="日ごとの確認状況" sx={{ pl: 2, m: 0 }}>
      {visible.map(d => <li key={d.day}>
        <time dateTime={d.day}>{d.day}</time>{' '}
        {d.state === 'unconfirmed' ? '未確認' : d.state === 'confirmed-nonwork' ? '非勤務確認済み'
          : secondsLabel(d.confirmedWorkedSeconds!)}
        {d.state === 'unconfirmed' && navigation?.missingDayLinks?.[d.day] &&
          <AppButton variant="text" href={navigation.missingDayLinks[d.day]}
            aria-label={d.day + 'の担当確認先を探す'} sx={{ minHeight: 44 }}>担当確認先を探す</AppButton>}
      </li>)}
    </Box>
  </>;
}

function RequestTotals({ request, start }: { request: (form: FormData) => Promise<boolean>; start: string }) {
  const [message, send, pending] = useActionState(async (_: string, form: FormData) => {
    try {
      if (await request(form)) return '申請を受け付けました。許可された日だけ再読後に表示します。';
    } catch { /* Keep the same message for unavailable cases. */ }
    return '申請できませんでした。対象日と権限を確認してください。';
  }, '');
  return <details><summary>通算実働の閲覧を申請</summary>
    <form action={send}><Stack spacing={1}>
      <AppTextField label="通算の対象日" name="workDate" type="date" defaultValue={start} required />
      <AppButton type="submit" disabled={pending}>この日の閲覧を申請</AppButton>
      <Typography role="status">{message}</Typography>
    </Stack></form>
  </details>;
}
