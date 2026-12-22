'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useCallback, useState } from 'react';
import {
    Alert, Box, Typography, Paper, Stack, TextField, Tabs, Tab, Divider,
    Grid, IconButton, Tooltip
} from '@/components/ui/mui';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ListIcon from '@mui/icons-material/List';
import HistoryIcon from '@mui/icons-material/History';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/context/WorkspaceContext';
import { AppButton, CalendarPageSkeleton, InnerPageHeader, PageLayout } from '@/components/ui';
import { getMyRecordFeed } from '@/app/actions/recordFeed';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import type { RecordFeedItem } from '@/utils/recordFeed';
import { RecordFeedCard } from '@/components/record/RecordFeedCard';

const EMPTY_FEED: RecordFeedItem[] = [];
const jstDate = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const jstTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function jstDateKey(date: Date): string {
    const parts = jstDate.formatToParts(date);
    const part = (type: 'year' | 'month' | 'day') => parts.find((value) => value.type === type)!.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
}
const logFeedError = (error: unknown) => console.error('Failed to load own record history', error);

// 簡易カレンダーコンポーネント
const SimpleCalendar = ({ year, month, events, onSelect }: { year: number, month: number, events: RecordFeedItem[], onSelect: (report: RecordFeedItem) => void }) => {
    // UTC is used only for arithmetic on calendar labels, not for classifying records.
    const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const today = jstDateKey(new Date());
    const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
    const eventsByDate = new Map<string, RecordFeedItem[]>();
    for (const event of events) {
        const instant = new Date(event.startAt);
        if (!Number.isFinite(instant.getTime())) continue;
        const day = jstDateKey(instant);
        const sameDay = eventsByDate.get(day) ?? [];
        sameDay.push(event);
        eventsByDate.set(day, sameDay);
    }
    
    // カレンダーのマス目作成
    const days: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) days.push(null);
    for (let i = 1; i <= daysInMonth; i++) days.push(i);

    return (
        <Grid container spacing={1}>
            {/* ★修正: Grid item を削除し、xs を size に変更 (MUI v6対応) */}
            {['日','月','火','水','木','金','土'].map(d => (
                <Grid size={{ xs: 12/7 }} key={d} textAlign="center" fontWeight="bold" fontSize={12} color="text.secondary" sx={{ py: 1 }}>{d}</Grid>
            ))}
            {days.map((d, i) => {
                const dateKey = d === null ? undefined : `${monthKey}-${String(d).padStart(2, '0')}`;
                const dayEvents = dateKey ? eventsByDate.get(dateKey) ?? EMPTY_FEED : EMPTY_FEED;
                return (
                    <Grid size={{ xs: 12/7 }} key={i}>
                        <Box 
                            sx={{ 
                                height: 80, border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 0.5,
                                bgcolor: d ? 'white' : 'transparent',
                                display: 'flex', flexDirection: 'column'
                            }}
                        >
                            {d && (
                                <>
                                    <Typography component="time" dateTime={dateKey} aria-current={dateKey === today ? 'date' : undefined} variant="caption" fontWeight="bold" color={dateKey === today ? 'primary' : 'textSecondary'}>
                                        {d}
                                    </Typography>
                                    <Box sx={{ flexGrow: 1, overflowY: 'auto', '::-webkit-scrollbar': {width:0} }}>
                                        {dayEvents.map(ev => (
                                            <Tooltip key={`${ev.kind}:${ev.id}`} title={`${jstTime.format(new Date(ev.startAt))} ${ev.title}`}>
                                                <Box 
                                                    onClick={() => onSelect(ev)}
                                                    sx={{ 
                                                        bgcolor: ev.status === 'approved' ? 'background.success' : (ev.status === 'remanded' ? 'background.danger' : 'background.warning'),
                                                        fontSize: 10, p: 0.2, borderRadius: 0.5, mb: 0.5, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                                                        cursor: 'pointer',
                                                        '&:hover': { filter: 'brightness(0.95)' }
                                                    }}
                                                >
                                                    {ev.title}
                                                </Box>
                                            </Tooltip>
                                        ))}
                                    </Box>
                                </>
                            )}
                        </Box>
                    </Grid>
                );
            })}
        </Grid>
    );
};

export default function HistoryPage() {
    const router = useRouter();
    const { currentOrg, loading: wsLoading } = useWorkspace();
    const [viewMode, setViewMode] = useState(0); // 0: List, 1: Calendar
    const [filterDate, setFilterDate] = useState('');
    const [currentMonth, setCurrentMonth] = useState(() => {
        const [year, month] = jstDateKey(new Date()).split('-').map(Number);
        return Date.UTC(year, month - 1, 1);
    });
    const calendarMonth = new Date(currentMonth);
    const year = calendarMonth.getUTCFullYear();
    const month = calendarMonth.getUTCMonth();
    const jstMonthStart = (offset: number) => {
        const firstDay = new Date(Date.UTC(year, month + offset, 1)).toISOString().slice(0, 10);
        return new Date(`${firstDay}T00:00:00+09:00`).toISOString();
    };
    const startAt = viewMode === 0 ? (filterDate ? `${filterDate}T00:00:00+09:00` : undefined) : jstMonthStart(0);
    const endAt = viewMode === 0 ? (filterDate ? new Date(Date.parse(`${filterDate}T00:00:00+09:00`) + 86400000).toISOString() : undefined) : jstMonthStart(1);
    const organizationId = currentOrg?.id;
    const load = useCallback(() => readActionResult(getMyRecordFeed(organizationId!, { startAt, endAt })), [organizationId, startAt, endAt]);
    const { data: records, loading, error: loadError, refresh } = useRecordQuery({ organizationId: wsLoading ? undefined : organizationId, queryKey: `${startAt ?? ''}/${endAt ?? ''}`, load, empty: EMPTY_FEED, onError: logFeedError, refreshInterval: 30000 });
    const handleEdit = (record: RecordFeedItem) => { if (record.href) router.push(record.href); };

    const handleMonthChange = (diff: number) => {
        setCurrentMonth((previous) => {
            const date = new Date(previous);
            return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + diff, 1);
        });
    };

    if (wsLoading || !currentOrg) return <CalendarPageSkeleton />;

    return (
        <PageLayout>
            <InnerPageHeader
                icon={<HistoryIcon />}
                title="履歴"
                actions={(
                <Tabs value={viewMode} onChange={(_, v) => setViewMode(v)} sx={{ minHeight: 0 }}>
                    <Tab icon={<ListIcon />} label="リスト" sx={{ py: 1, minHeight: 0 }} />
                    <Tab icon={<CalendarMonthIcon />} label="カレンダー" sx={{ py: 1, minHeight: 0 }} />
                </Tabs>
                )}
            />

            <Box sx={{ flexGrow: 1, overflowY: 'auto', p: { xs: 2, sm: 3 } }}>
                {loading && <Typography>読み込み中...</Typography>}
                {loadError != null && <Alert severity="error" action={needsActionRecovery(loadError) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={() => void refresh()}>再試行</AppButton>}>{getActionErrorMessage(loadError)}</Alert>}
                {viewMode === 0 && !loading && loadError == null && (
                    <>
                        <Paper sx={{ p: 2, mb: 2 }}>
                            <TextField 
                                type="date" label="日付絞り込み" size="small" fullWidth 
                                slotProps={{ inputLabel: { shrink: true } }}
                                value={filterDate} onChange={(e) => setFilterDate(e.target.value)} 
                            />
                        </Paper>
                        <Stack spacing={2}>
                            {records.map((item) => <RecordFeedCard key={`${item.kind}:${item.id}`} item={item} onSelect={handleEdit} />)}
                            {records.length === 0 && (
                                <Box textAlign="center" py={5} color="text.secondary">
                                    <Typography>記録がありません</Typography>
                                </Box>
                            )}
                        </Stack>
                    </>
                )}

                {viewMode === 1 && !loading && loadError == null && (
                    <Paper sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column' }}>
                        <Box display="flex" alignItems="center" justifyContent="space-between" mb={2}>
                            <IconButton aria-label="前の月" onClick={() => handleMonthChange(-1)}><ChevronLeftIcon /></IconButton>
                            <Typography variant="h6" fontWeight="bold">
                                {year}年 {month + 1}月
                            </Typography>
                            <IconButton aria-label="次の月" onClick={() => handleMonthChange(1)}><ChevronRightIcon /></IconButton>
                        </Box>
                        <Divider sx={{ mb: 2 }} />
                        <SimpleCalendar 
                            year={year}
                            month={month}
                            events={records}
                            onSelect={handleEdit} 
                        />
                    </Paper>
                )}
            </Box>
        </PageLayout>
    );
}
