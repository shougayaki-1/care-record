'use client';

import { useSyncExternalStore } from 'react';
import { SelfAttendanceFreshReadForm } from './SelfAttendanceFreshReadForm';
import type { SelfAttendanceMonth } from './selfAttendanceMonth';
import { AppButton } from '@/components/ui/AppButton';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { OwnLeaveView } from './OwnLeavePageView';

const labels = { pending: '確認待ち', returned: '差戻し・要対応', approved: '承認済み', rejected: '不承認' } as const;
const formatter = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' });
function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{formatter.format(new Date(value))}</time>;
}

type Filter = keyof typeof labels | 'all' | 'awaitingEffect' | 'overdue' | 'unset';
const filters = { all: 'すべて', ...labels, overdue: '差戻しのうち取得時点で期限経過', unset: '差戻しのうち期限未設定', awaitingEffect: '承認済みのうち勤怠反映待ち' };

// Only a fixed display choice travels in the fragment. Never send it to the month reader.
const fragment = (key: Filter) => key === 'all' ? '' : `#leave-${key}` as const;
const filterKeys = Object.keys(filters) as Filter[];
const readFilter = () => filterKeys.find(key => fragment(key) === window.location.hash) ?? 'all';
const changeEvent = 'own-leave-filter-change';
function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener('hashchange', listener);
    window.removeEventListener(changeEvent, listener);
  };
}
function useLeaveFilter(): Filter {
  return useSyncExternalStore(subscribe, readFilter, () => 'all' as const);
}
function setFilter(key: Filter) {
  window.history.replaceState(null, '', fragment(key) || window.location.pathname + window.location.search);
  window.dispatchEvent(new Event(changeEvent));
}

export function OwnLeaveDashboardReturn({ month, ready }: { month: SelfAttendanceMonth; ready: boolean }) {
  const filter = useLeaveFilter();
  const anchor = ready && filter !== 'all' ? '#my-leave-title' : '';
  return <AppButton variant="text" intent="secondary" href={`/app/attendance-v2/me?month=${month.month}${anchor}`}
    sx={{ alignSelf: 'flex-start', minHeight: 44 }}>マイ勤怠へ戻る</AppButton>;
}

export function OwnLeaveNavigation({ month }: { month: SelfAttendanceMonth }) {
  const { previousMonth, nextMonth, label } = month;
  const hash = fragment(useLeaveFilter());
  const leavePath = (target?: string) => `/app/attendance-v2/me?view=leave${target ? '&month=' + target : ''}${hash}`;
  return (
    <Stack component="nav" aria-label="休暇申請の対象月" direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
      {previousMonth && <AppButton variant="text" href={leavePath(previousMonth)}>前の月</AppButton>}
      <Typography component="span" variant="subtitle1">{label}</Typography>
      {nextMonth && <AppButton variant="text" href={leavePath(nextMonth)}>次の月</AppButton>}
      <AppButton variant="text" href={leavePath()}>今月</AppButton>
      <SelfAttendanceFreshReadForm page="leave" leaveFragment={hash} month={month} />
    </Stack>
  );
}

export function OwnLeaveApplications({ view }: { view: Extract<OwnLeaveView, { state: 'ready' }> }) {
  const filter = useLeaveFilter();
  const { rows } = view;
  const returned = rows.filter(row => row.status === 'returned');
  const captured = Date.parse(view.snapshotAt);
  const isOverdue = (row: typeof rows[number]) =>
    row.status === 'returned' && !!row.responseDueAt && Date.parse(row.responseDueAt) < captured;
  const ordered = [
    ...returned.sort((a, b) => {
      if (!a.responseDueAt) return b.responseDueAt ? 1 : 0;
      if (!b.responseDueAt) return -1;
      return Date.parse(a.responseDueAt) - Date.parse(b.responseDueAt);
    }),
    ...rows.filter(row => row.status !== 'returned'),
  ];
  const groups = {
    all: ordered, returned,
    overdue: returned.filter(isOverdue),
    unset: returned.filter(row => row.responseDueAt === null),
    pending: rows.filter(row => row.status === 'pending'),
    approved: rows.filter(row => row.status === 'approved'),
    rejected: rows.filter(row => row.status === 'rejected'),
    awaitingEffect: rows.filter(row => row.status === 'approved' && row.attendanceEffect === 'pending'),
  };
  const active = groups[filter].length ? filter : 'all';
  const visible = groups[active];
  return <>
    <Typography variant="body2" color="text.secondary">取得日時：<Timestamp value={view.snapshotAt} />（日本時間）</Typography>
    <Stack role="group" aria-label="対象月の休暇申請件数" direction="row" spacing={1} useFlexGap flexWrap="wrap">
      {filterKeys.map(key => {
        const count = groups[key].length;
        if ((key === 'awaitingEffect' || key === 'overdue' || key === 'unset') && count === 0) return null;
        return <AppButton key={key} id={key === 'all' ? undefined : `leave-${key}`} type="button" intent="secondary" variant={active === key ? 'outlined' : 'text'}
          disabled={!count} aria-pressed={active === key} onClick={() => setFilter(key)}
          sx={{ minHeight: 44, whiteSpace: 'normal' }}>
          {filters[key]} {count}件
        </AppButton>;
      })}
    </Stack>
    {filter !== active && rows.length > 0 && <Typography variant="body2">
      「{filters[filter]}」に該当する申請がないため、すべて表示しています。
    </Typography>}
    {rows.length === 0 ? <Typography role="status">対象月の確認済み一覧に休暇申請はありません。</Typography> : <>
      <Typography role="status" variant="body2">{filters[active]}の申請を{visible.length}件表示中</Typography>
      {visible.some(row => row.status === 'returned') && <Typography variant="body2" color="text.secondary">
        差戻しは対応期限の早い順です。対応期限は申請手続きの期限であり、休暇を取得できる最終日ではありません。
        {visible.some(row => row.responseDueAt === null) && '未設定の期限は担当者に確認してください。'}
      </Typography>}
      <Stack component="ul" aria-label="表示中の休暇申請" spacing={2} sx={{ pl: 3, my: 0 }}>
        {visible.map(row => <Box component="li" key={row.key} sx={{ overflowWrap: 'anywhere' }}>
          <Typography>{labels[row.status]}</Typography>
          <Typography variant="body2">申請日時：<Timestamp value={row.submittedAt} /></Typography>
          {row.status === 'returned' && <Typography variant="body2">申請対応期限：{row.responseDueAt ? <Timestamp value={row.responseDueAt} /> : '未設定'}</Typography>}
          {isOverdue(row) && <Typography variant="body2" color="warning.main">取得時点で対応期限を過ぎています。担当者に対応方法を確認してください。</Typography>}
          {row.attendanceEffect && <Typography variant="body2">
            {row.attendanceEffect === 'pending' ? '勤怠への反映待ち' : '表示中の勤怠への反映は未確認'}
          </Typography>}
        </Box>)}
      </Stack>
    </>}
  </>;
}
