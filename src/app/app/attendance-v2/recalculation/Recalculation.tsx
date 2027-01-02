'use client';

import { useRef, useState } from 'react';
import RefreshIcon from '@mui/icons-material/Refresh';
import CalculateOutlinedIcon from '@mui/icons-material/CalculateOutlined';
import { AppButton, DateTimeField, FormPageSkeleton, InnerPageHeader, PageBody, PageLayout, SectionCard, SelectField } from '@/components/ui';
import { Alert, IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useFetchData } from '@/hooks/useFetchData';
import { ActionResultError, getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import {
  readRecalculation, rerunRecalculation,
  type RecalculationSelection, type RecalculationView,
} from '@/app/actions/attendanceRecalculation';

type Props = { initial: RecalculationSelection; originalMonth: string | null; payrollList?: string; workReturn?: string };
type Period = RecalculationView['periods'][number];
const root = '/app/attendance-v2';
const actionSize = { minHeight: 44 };
const kind = { time: '勤怠', payroll: '給与' };
const status = {
  unrequested: '未計算', queued: '更新待ち', retry: '自動再試行待ち', failed: '再計算に失敗しました',
  current: '計算済み', held: '確認が必要です', excluded: '勤怠対象外',
};
const reasons: Record<string, string> = {
  outside: 'この日は勤怠の対象期間外です。対象期間と在籍状況を確認してください。',
  unconfirmed: '勤務記録がありません。勤務の有無を確認してください。',
  planned: '予定があります。実際に勤務した時間を確認してください。',
  pending: '承認待ちの記録があります。元の記録の承認後に自動で更新します。',
  interrupted_break: '内勤の休憩と別の勤務が重なっています。勤怠管理で原本と補完を確認してください。',
  correction_changed: '訂正後に勤務が変わりました。休憩や勤務時間を確認してください。',
  continuation: '前日の勤務に変更があります。日付をまたぐ勤務の続きか、勤怠管理で確認してください。',
  source_conflict: '元の記録の時刻や担当者を確認してください。',
  leave_conflict: '勤務時間と休暇の範囲を確認してください。',
  nonwork_conflict: '非勤務の日に記録があります。勤務内容を確認してください。',
  future: '締日の翌日から計算できます。',
  unsealed: 'この給与期間の勤怠を確認して締めてください。',
  attendance: '締め後に勤務が変わりました。対象期間の勤怠を確認してください。',
  materials: '給与計算に必要な数量や外部結果を確認してください。',
  employer: '対象期間の雇用主と所属を確認してください。',
  terms: '給与規程と適用期間を確認してください。',
};
const dateTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'medium',
});

function previousDay(day: string) {
  return new Date(Date.parse(day + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
}

function periodLabel(period: Period) {
  const end = previousDay(period.end);
  return period.start === end ? end : period.start + ' 〜 ' + end;
}

function periodMessage(period: Period, effect: RecalculationSelection['effect']) {
  switch (period.state) {
    case 'current': {
      if (effect === 'payroll') return '給与の確認画面で計算結果を確認できます。';
      const value = period.workedSeconds;
      if (value === null) return '勤務時間は勤怠管理で確認してください。';
      const seconds = value % 60;
      return '実働 ' + Math.floor(value / 3600) + '時間' + Math.floor(value % 3600 / 60) + '分' + (seconds ? seconds + '秒' : '');
    }
    case 'held':
    case 'excluded':
      return reasons[period.reason ?? ''] ?? (effect === 'payroll'
        ? '対象期間の給与規程と計算条件を確認してください。'
        : '対象日の勤務内容と適用される勤務規則を確認してください。');
    case 'retry': return '時間をおいて自動で再試行します。';
    case 'failed': return 'もう一度再計算してください。解消しない場合は管理者にご連絡ください。';
    case 'queued': return '元の記録が更新されました。自動で反映されます。';
    case 'unrequested': return 'この期間は必要なときに再計算できます。';
  }
}

export default function Recalculation(props: Props) {
  const { currentOrg, loading } = useWorkspace();
  if (loading) return <FormPageSkeleton />;
  return (
    <PageLayout>
      <InnerPageHeader titleComponent="h1" icon={<CalculateOutlinedIcon />} title="再計算" />
      <PageBody maxWidth={720}>
        <Stack spacing={2}>
          {currentOrg
            ? <Selection key={currentOrg.id} {...props} organizationId={currentOrg.id} />
            : <Alert severity="warning">事業所を選択してください。</Alert>}
          <AppButton href={root} variant="text" sx={actionSize}>勤怠・給与に戻る</AppButton>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}

function Selection({ organizationId, initial, originalMonth, payrollList = '', workReturn }: Props & { organizationId: string }) {
  const [query, setQuery] = useState(initial);
  const [returnToWork, setReturnToWork] = useState(workReturn);
  const { day, effect, staff } = query;
  const scope = JSON.stringify(query);
  const request = useRef<string | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const { data, error, loading, refetch, setData } = useFetchData(
    async () => ({ scope, view: await readActionResult(readRecalculation(organizationId, query)) }),
    null as { scope: string; view: RecalculationView } | null, Boolean(day), undefined, scope,
  );
  const view = data?.scope === scope ? data.view : null;

  function choose(next: RecalculationSelection) {
    // Selecting the current target again is not a new task. Retain the
    // validated return coordinates and any outstanding request for it.
    if (next.staff === staff && next.day === day && next.effect === effect) return;
    setMessage(null);
    setFailure(null);
    request.current = null;
    setQuery(next);
    // Changing the subject/date/effect is a new task, so do not carry an
    // unrelated closing-period or payroll-row position into that selection.
    setReturnToWork(undefined);
    const params = new URLSearchParams(payrollList);
    params.set('kind', next.effect);
    params.set('day', next.day);
    if (next.staff) params.set('staff', next.staff);
    if (originalMonth && next.day === initial.day) params.set('month', originalMonth);
    window.history.replaceState(null, '', root + '/recalculation?' + params);
  }

  async function rerun() {
    if (!staff || running || !view?.enabled) return;
    setRunning(true);
    setMessage(null);
    setFailure(null);
    request.current ??= crypto.randomUUID();
    try {
      const next = await readActionResult(rerunRecalculation(organizationId, { ...query, staff, requestId: request.current }));
      setData({ scope, view: next });
      request.current = null;
      setMessage(next.periods.length ? '再計算後の状態を表示しています。' : '対象期間の給与規程が設定されると自動で反映します。');
    } catch (cause) {
      // A lost response may follow a successful commit. Keep the same
      // request key and hide any stale result until a fresh authorized read.
      setFailure(cause);
      setData(null);
      await refetch();
    } finally {
      setRunning(false);
    }
  }

  if (error) return (
    <>
      <Alert severity="warning">{getActionErrorMessage(error)}</Alert>
      {needsActionRecovery(error) ? <RecoveryLogoutButton /> : <AppButton sx={actionSize} onClick={refetch}>もう一度読み込む</AppButton>}
      {staff && <AppButton variant="outlined" href={root + '/recalculation' + (payrollList ? '?' + payrollList : '')} sx={actionSize}>担当職員を選び直す</AppButton>}
    </>
  );
  if (!day) return <DateTimeField label="対象日" kind="date" value="" onChange={e => choose({ ...query, day: e.target.value })} />;
  if (!view) return <FormPageSkeleton />;
  if (!view.people.length) return <Alert severity="info">再計算の対象職員がいません。</Alert>;
  const person = view.people.find(p => p.id === staff);
  const labels = new Map(view.people.map(p => [p.id,
    p.name + (view.people.some(q => p.name === q.name && p.id !== q.id) ? '（' + p.id.slice(-8) + '）' : '') + (p.archived ? '・退職' : ''),
  ]));
  const month = originalMonth && initial.day === day ? originalMonth : (
    view.periods.length ? previousDay(view.periods[0].end).slice(0, 7) : day.slice(0, 7)
  );
  const destination = effect === 'time'
    ? returnToWork ?? (root + '/work?staff=' + staff + '&day=' + day)
    : root + '/payroll?staff=' + staff + '&month=' + month + (payrollList ? '&' + payrollList : '');
  return (
    <>
      {!view.enabled && <Alert severity="info">事業所で勤怠・給与の利用を停止しています。再開後に未反映の変更を処理します。</Alert>}
      {view.failures.length > 0 && (
        <SectionCard>
          <Stack spacing={1}>
            <Typography component="h2" variant="subtitle1">再試行が必要な期間</Typography>
            {view.failures.map(item => (
              <AppButton key={item.staff + item.day + item.effect} variant="outlined" disabled={running}
                onClick={() => choose(item)} sx={actionSize}>
                {labels.get(item.staff)}　{kind[item.effect]}　{item.day}
              </AppButton>
            ))}
          </Stack>
        </SectionCard>
      )}
      <SectionCard>
        <Stack spacing={2}>
          <Typography>記録の承認や訂正は自動で反映されます。過去の期間や反映が遅れている場合は、ここで再計算できます。</Typography>
          <SelectField label="職員" value={staff ?? ''} disabled={running}
            options={view.people.map(p => ({ value: p.id, label: labels.get(p.id)! }))}
            onChange={id => {
              const selected = view.people.find(p => p.id === id);
              if (selected) choose({ day, staff: id, effect: selected[effect] ? effect : selected.time ? 'time' : 'payroll' });
            }} />
          {person && <>
            {person.time && person.payroll && (
              <SelectField label="再計算する内容" value={effect} disabled={running}
                options={[{ value: 'time', label: kind.time }, { value: 'payroll', label: kind.payroll }]}
                onChange={value => choose({ ...query, effect: value === 'payroll' ? 'payroll' : 'time' })} />
            )}
            <DateTimeField label={effect === 'payroll' ? '給与期間に含まれる日' : '対象日'} kind="date" value={day}
              disabled={running} onChange={e => choose({ ...query, day: e.target.value })} />
          </>}
        </Stack>
      </SectionCard>
      {person && (
        <SectionCard>
          <Stack spacing={2} aria-live="polite">
            <Typography component="h2" variant="h6">{kind[effect]}の反映状況</Typography>
            {failure ? <Alert severity="warning">{failure instanceof ActionResultError && failure.code !== 'UNEXPECTED_ERROR'
              ? getActionErrorMessage(failure) : '再計算の結果を確認できませんでした。最新の状態を確認してから再試行してください。'}</Alert> : null}
            {message && <Typography>{message}</Typography>}
            {view.periods.length === 0 && <Alert severity="info">対象日の給与規程がありません。給与設定の担当者に適用期間を確認してください。</Alert>}
            {view.periods.map(period => (
              <Stack key={period.start + period.end} spacing={0.5}>
                <Typography variant="subtitle1" fontWeight="bold">{periodLabel(period)}　{status[period.state]}</Typography>
                <Typography>{periodMessage(period, effect)}</Typography>
                {period.checkedAt && <Typography color="text.secondary" variant="body2">
                  最終確認　{dateTime.format(new Date(period.checkedAt))}（日本時間）
                </Typography>}
              </Stack>
            ))}
            {effect === 'payroll' && <Typography variant="body2">再計算では確定済みの給与や公開済みの明細は変更されません。</Typography>}
            <Stack spacing={1} direction={{ xs: 'column', sm: 'row' }}>
              <AppButton onClick={rerun} disabled={!view.enabled || loading} loading={running} sx={actionSize}>
                {effect === 'time' ? 'この日の勤怠を再計算' : 'この期間の給与を再計算'}
              </AppButton>
              <Tooltip title="再計算状況を更新"><span><IconButton aria-label="再計算状況を更新" aria-busy={loading}
                onClick={() => { setFailure(null); setMessage(null); void refetch(); }} disabled={running || loading}>
                <RefreshIcon />
              </IconButton></span></Tooltip>
            </Stack>
            <AppButton href={destination} variant="text" sx={actionSize}>{kind[effect]}管理に戻る</AppButton>
          </Stack>
        </SectionCard>
      )}
    </>
  );
}
