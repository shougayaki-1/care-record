'use client';
import { useFetchData } from '@/hooks/useFetchData';

import { useEffect, useState, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  Box, Typography, CircularProgress, Stack,
  IconButton, ToggleButton, ToggleButtonGroup, Tooltip
} from '@/components/ui/mui';
import { AppButton, CalendarPageSkeleton } from '@/components/ui';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ListIcon from '@mui/icons-material/List';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import type FullCalendar from '@fullcalendar/react';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/context/WorkspaceContext';
import { checkManagementPermission } from '@/utils/permissions';
import { clearPersonalShift, personalShiftPosition, rememberPersonalShift } from '@/features/shifts/personalShiftReturn';
import { getMyShiftsWithStatus, type MyShiftItem } from '@/app/actions/shift';
import { buildRecordPath } from '@/utils/recordNavigation';
import { convertToCalendarEvents } from '@/utils/shiftHelper';

import { ShiftListItem, formatDateLabel } from './ShiftListItem';

type ViewMode = 'list' | 'calendar';

const ShiftCalendarViewer = dynamic(
  () => import('@/components/shifts/ShiftCalendarViewer').then((mod) => mod.ShiftCalendarViewer),
  {
    ssr: false,
    loading: () => <CalendarPageSkeleton />,
  }
);


export default function MyShiftsPage() {
  const { currentOrg, userId, loading } = useWorkspace();
  if (loading || !currentOrg) return <CalendarPageSkeleton />;
  return <PersonalShifts key={JSON.stringify([userId, currentOrg.id])} organizationId={currentOrg.id}
    userId={userId} canViewReports={checkManagementPermission(currentOrg.effectivePermissions, 'reports')} />;
}

function PersonalShifts({ organizationId, userId, canViewReports }: {
  organizationId: string; userId: string | null; canViewReports: boolean;
}) {
  const router = useRouter();
  const calendarRef = useRef<FullCalendar>(null);
  const [origin] = useState(() => personalShiftPosition(userId, organizationId));
  useEffect(() => { clearPersonalShift(); }, []);
  const restored = useRef(false);
  const [viewMode, setViewMode] = useState<ViewMode>(origin?.mode ?? 'list');
  const [currentMonth, setCurrentMonth] = useState<string>(() => {
    if (origin) return origin.month;
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  const scope = `${userId}:${organizationId}:${currentMonth}`;
  const { data, loading: fetching, refetch } = useFetchData(async () => {
    if (!organizationId) return null;
    try {
      const [year, mon] = currentMonth.split('-').map(Number);
      const startDate = new Date(year, mon - 1, 1).toISOString();
      const endDate = new Date(year, mon, 1).toISOString();
      const result = await getMyShiftsWithStatus(organizationId, startDate, endDate);
      const paths = new Map<string, string>();
      if (result.ok) {
        for (const shift of result.data) {
          if (shift.status !== 'cancelled' && shift.client_id) {
            // A native new tab generates its own key when the record mounts.
            paths.set(shift.id, `/app/record/${shift.client_id}?${new URLSearchParams({ shiftId: shift.id })}`);
          }
        }
      }
      return { scope, result, paths };
    } catch {
      return { scope, result: {
        ok: false as const,
        error: { code: 'UNEXPECTED_ERROR', message: 'シフトの取得に失敗しました。時間をおいて再度お試しください。' },
      } };
    }
  }, null, Boolean(organizationId), undefined, scope);

  const result = data?.scope === scope ? data.result : null;
  const loading = fetching || !result;
  const shifts = result?.ok ? result.data : [];
  const loadError = result && !result.ok ? result.error : null;

  const handlePrevMonth = () => {
    const [y, m] = currentMonth.split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    setCurrentMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleNextMonth = () => {
    const [y, m] = currentMonth.split('-').map(Number);
    const d = new Date(y, m, 1);
    setCurrentMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleShiftClick = (shift: MyShiftItem, calendarView = 'dayGridMonth') => {
    if (!data?.paths?.has(shift.id) || shift.status === 'cancelled') return;
    const path = buildRecordPath(shift.client_id, { shiftId: shift.id });
    if (userId) {
      rememberPersonalShift({ userId, organizationId, month: currentMonth, mode: viewMode, calendarView,
        shiftId: shift.id, clientId: shift.client_id, dateLabel: formatDateLabel(shift.start_at),
        draftKey: new URL(path, window.location.origin).searchParams.get('draftKey')! });
    }
    router.push(path);
  };

  const restore = (element: HTMLElement | null) => {
    if (!element || restored.current) return;
    element.focus();
    restored.current = document.activeElement === element;
  };

  const handleViewReports = (shiftId: string) => {
    router.push(`/app/reports?shiftId=${shiftId}`);
  };

  const [year, month] = currentMonth.split('-').map(Number);
  const monthLabel = `${year}年${month}月`;

  const calendarEvents = convertToCalendarEvents(shifts, true).map(event => ({
    ...event, interactive: Boolean(event.id && data?.paths?.has(event.id)),
    extendedProps: { ...event.extendedProps, recordHref: event.id ? data?.paths?.get(event.id) : undefined },
  }));
  const missing = origin && !loading && !loadError && currentMonth === origin.month
    && !shifts.some(shift => shift.id === origin.shiftId && shift.client_id === origin.clientId);
  const needsSessionRecovery = loadError?.code === 'UNAUTHENTICATED' || loadError?.code === 'SESSION_EXPIRED';



  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <Box sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper', px: { xs: 2, sm: 3 }, py: 2, flexShrink: 0 }}>
        <Box display="flex" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          <Typography variant="h6" fontWeight="bold">自分のシフト</Typography>
          <ToggleButtonGroup
            size="small"
            value={viewMode}
            exclusive
            onChange={(_, v) => { if (v) setViewMode(v as ViewMode); }}
          >
            <ToggleButton aria-label="リスト表示" value="list">
              <Tooltip title="リスト表示"><ListIcon fontSize="small" /></Tooltip>
            </ToggleButton>
            <ToggleButton aria-label="カレンダー表示" value="calendar">
              <Tooltip title="カレンダー表示"><CalendarMonthIcon fontSize="small" /></Tooltip>
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>

        {viewMode === 'list' && (
          <Stack direction="row" alignItems="center" spacing={1} mt={1} flexWrap="wrap" useFlexGap>
            <IconButton size="small" aria-label="前の月" onClick={handlePrevMonth}><ChevronLeftIcon /></IconButton>
            <Typography variant="subtitle1" fontWeight="bold" sx={{ minWidth: 100, textAlign: 'center' }}>
              {monthLabel}
            </Typography>
            <IconButton size="small" aria-label="次の月" onClick={handleNextMonth}><ChevronRightIcon /></IconButton>
          </Stack>
        )}
      </Box>

      <Box sx={{ flexGrow: 1, overflowY: 'auto', p: { xs: 2, sm: 3 }, bgcolor: 'background.default' }}>
        {missing && <Typography tabIndex={-1} ref={restore}>{origin.dateLabel} の元の予定は見つかりません。</Typography>}
        {loading ? (
          <Box display="flex" justifyContent="center" pt={8}><CircularProgress /></Box>
        ) : loadError ? (
          <Stack spacing={2} alignItems="flex-start" maxWidth={600} mx="auto">
            <Box role="alert"><Typography>{loadError.message}</Typography></Box>
            {loadError.code === 'STAFF_NOT_LINKED' && (
              <Typography>この事業所にスタッフとして紐付いていません。管理者に確認してください。</Typography>
            )}
            {needsSessionRecovery ? <RecoveryLogoutButton /> : (
              <AppButton intent="secondary" onClick={() => void refetch()}>再試行</AppButton>
            )}
          </Stack>
        ) : viewMode === 'list' ? (
          <Stack spacing={1.5} maxWidth={600} mx="auto">
            {shifts.length === 0 ? (
              <Typography color="text.secondary" textAlign="center" mt={6}>
                この月のシフトはありません
              </Typography>
            ) : (
              shifts.map(shift => (
                <ShiftListItem
                  key={shift.id}
                  shift={shift}
                  href={data?.paths?.get(shift.id)}
                  onClick={() => handleShiftClick(shift)}
                  restore={origin?.shiftId === shift.id && origin.clientId === shift.client_id ? restore : undefined}
                  onViewReports={canViewReports ? () => handleViewReports(shift.id) : undefined}
                />
              ))
            )}
          </Stack>
        ) : (
          <ShiftCalendarViewer
            calendarRef={calendarRef}
            events={calendarEvents}
            initialView={origin?.calendarView ?? 'dayGridMonth'}
            onEventMount={({ event, el }) => {
              if (origin?.shiftId !== event.id || origin.clientId !== event.extendedProps.clientId) return;
              // FullCalendar can mount the event before its React content is visible.
              requestAnimationFrame(() => {
                if (!el.isConnected || document.activeElement !== document.body) return;
                const target = el.querySelector<HTMLElement>('a[href]') ?? el;
                if (target === el && !el.hasAttribute('tabindex')) el.tabIndex = -1;
                restore(target);
              });
            }}
            initialDate={`${currentMonth}-01`}
            headerToolbar={{ left: 'prev,next today', center: 'title', right: 'listMonth,dayGridMonth' }}
            buttonText={{ listMonth: 'リスト', dayGridMonth: '月間' }}
            noEventsText="この月のシフトはありません"
            onDatesSet={(info) => {
              // `info.start` is the active range and may be in the previous month.
              // The visible month is `currentStart`.
              const d = info.view.currentStart;
              const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
              setCurrentMonth(m);
            }}
            onEventClick={(info) => {
              const click = info.jsEvent;
              if (click.ctrlKey || click.metaKey || click.shiftKey || click.altKey || click.button > 0) return;
              click.preventDefault();
              const shift = shifts.find(row => row.id === info.event.id);
              if (shift) handleShiftClick(shift, info.view.type);
            }}
          />
        )}
      </Box>
    </Box>
  );
}
