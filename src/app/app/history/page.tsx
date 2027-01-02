'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Alert, Box, Typography, Paper, Stack, Tabs, Tab, Divider,
    IconButton
} from '@/components/ui/mui';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ListIcon from '@mui/icons-material/List';
import HistoryIcon from '@mui/icons-material/History';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/context/WorkspaceContext';
import { AppButton, CalendarPageSkeleton, DateTimeField, InnerPageHeader, PageLayout } from '@/components/ui';
import { getMyRecordFeed } from '@/app/actions/recordFeed';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import type { RecordFeedItem } from '@/utils/recordFeed';
import { RecordFeedCard } from '@/components/record/RecordFeedCard';

import { clearHistoryPosition, getHistoryPosition, openHistoryRecord } from '@/hooks/recordForm/historyReturn';
import { HistoryCalendar, jstDateKey } from './HistoryCalendar';

const EMPTY_FEED: RecordFeedItem[] = [];
const logFeedError = (error: unknown) => console.error('Failed to load own record history', error);

export default function HistoryPage() {
    const { currentOrg, loading, userId } = useWorkspace();
    if (loading || !currentOrg) return <CalendarPageSkeleton />;
    return <History key={JSON.stringify([currentOrg.id, userId])} organizationId={currentOrg.id} userId={userId} />;
}

function History({ organizationId, userId }: { organizationId: string; userId: string | null }) {
    const router = useRouter();
    const [origin, setOrigin] = useState(() => getHistoryPosition(userId, organizationId));
    useEffect(clearHistoryPosition, []);
    const [viewMode, setViewMode] = useState(origin && origin.mode !== 'list' ? 1 : 0);
    const [filterDate, setFilterDate] = useState(origin?.filterDate ?? '');
    const [day, setDay] = useState(() => origin?.day ?? jstDateKey(new Date()));
    const [year, selectedMonth] = day.split('-').map(Number);
    const month = selectedMonth - 1;
    const jstMonthStart = (offset: number) => {
        const firstDay = new Date(Date.UTC(year, month + offset, 1)).toISOString().slice(0, 10);
        return new Date(`${firstDay}T00:00:00+09:00`).toISOString();
    };
    const startAt = viewMode === 0 ? (filterDate ? `${filterDate}T00:00:00+09:00` : undefined) : jstMonthStart(0);
    const endAt = viewMode === 0 ? (filterDate ? new Date(Date.parse(`${filterDate}T00:00:00+09:00`) + 86400000).toISOString() : undefined) : jstMonthStart(1);
    const load = useCallback(() => readActionResult(getMyRecordFeed(organizationId, { startAt, endAt })), [organizationId, startAt, endAt]);
    const { data: records, loading, error: loadError, refresh } = useRecordQuery({ organizationId, queryKey: `${startAt ?? ''}/${endAt ?? ''}`, load, empty: EMPTY_FEED, onError: logFeedError, refreshInterval: 30000 });
    const listRef = useRef<HTMLDivElement>(null);
    const listRestored = useRef(false);
    useEffect(() => {
        if (viewMode !== 0 || origin?.mode !== 'list' || loading || loadError != null || listRestored.current) return;
        listRestored.current = true;
        const target = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-record-key]') ?? [])
            .find(element => element.dataset.recordKey === origin.key);
        (target?.querySelector('button') ?? listRef.current)?.focus();
    }, [viewMode, origin, loading, loadError]);
    const handleEdit = (record: RecordFeedItem) => {
        if (!record.href) return;
        const path = userId ? openHistoryRecord(userId, organizationId, day, record, viewMode === 1 ? 'calendar' : 'list', filterDate) : null;
        router.push(path ?? record.href);
    };

    const handleMonthChange = (diff: number) => {
        setDay(new Date(Date.UTC(year, month + diff, 1)).toISOString().slice(0, 10));
    };

    return (
        <PageLayout>
            <InnerPageHeader
                icon={<HistoryIcon />}
                title="履歴" titleComponent="h1"
                actions={(
                <Tabs value={viewMode} onChange={(_, v) => setViewMode(v)} aria-label="履歴の表示形式"
                    variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={{ minWidth: 0, maxWidth: '100%' }}>
                    <Tab icon={<ListIcon />} iconPosition="start" label="一覧" sx={{ minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }} />
                    <Tab icon={<CalendarMonthIcon />} iconPosition="start" label="カレンダー" sx={{ minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }} />
                </Tabs>
                )}
            />

            <Box sx={{ flexGrow: 1, overflowY: 'auto', p: { xs: 2, sm: 3 } }}>
                {loading && <Typography>読み込み中...</Typography>}
                {loadError != null && <Alert severity="error" action={needsActionRecovery(loadError) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={() => void refresh()}>再試行</AppButton>}>{getActionErrorMessage(loadError)}</Alert>}
                {!loading && loadError == null && records.length === 100 && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>取得した100件を表示しています。日付で絞り込んで確認できます。</Typography>}
                {viewMode === 0 && !loading && loadError == null && (
                    <>
                        <Box sx={{ width: '100%', maxWidth: '18rem', minWidth: 0, mb: 2 }}>
                            <DateTimeField kind="date" label="日付絞り込み" size="small"
                                value={filterDate} onChange={(e) => setFilterDate(e.target.value)}
                            />
                        </Box>
                        <Stack ref={listRef} tabIndex={-1} spacing={2}>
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
                    <Paper sx={{ p: { xs: 1, sm: 2 } }}>
                        <Box display="flex" alignItems="center" justifyContent="space-between" mb={2}>
                            <IconButton aria-label="前の月" onClick={() => handleMonthChange(-1)}><ChevronLeftIcon /></IconButton>
                            <Typography variant="h6" fontWeight="bold">
                                {year}年 {month + 1}月
                            </Typography>
                            <IconButton aria-label="次の月" onClick={() => handleMonthChange(1)}><ChevronRightIcon /></IconButton>
                        </Box>
                        <Divider sx={{ mb: 2 }} />
                        <HistoryCalendar day={day} onDay={setDay} events={records} onSelect={handleEdit}
                            restoreKey={origin?.day === day ? origin.key : undefined} onRestored={() => setOrigin(undefined)} />
                    </Paper>
                )}
            </Box>
        </PageLayout>
    );
}
