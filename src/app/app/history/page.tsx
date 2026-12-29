'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useCallback, useEffect, useState } from 'react';
import {
    Alert, Box, Typography, Paper, Stack, TextField, Tabs, Tab, Divider,
    IconButton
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

import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { HistoryCalendar, jstDateKey } from './HistoryCalendar';

const EMPTY_FEED: RecordFeedItem[] = [];
const logFeedError = (error: unknown) => console.error('Failed to load own record history', error);

// Keep a one-use position in this tab only. Re-read all rows after returning.
type Position = { organizationId: string; userId: string; day: string; key: string; session: AbortSignal; expires: number };
let position: Position | undefined;

export default function HistoryPage() {
    const { currentOrg, loading, userId } = useWorkspace();
    if (loading || !currentOrg) return <CalendarPageSkeleton />;
    return <History key={JSON.stringify([currentOrg.id, userId])} organizationId={currentOrg.id} userId={userId} />;
}

function History({ organizationId, userId }: { organizationId: string; userId: string | null }) {
    const router = useRouter();
    const [origin, setOrigin] = useState(() => position && !position.session.aborted && position.expires > Date.now()
        && position.organizationId === organizationId && position.userId === userId ? position : undefined);
    useEffect(() => { position = undefined; }, []);
    const [viewMode, setViewMode] = useState(origin ? 1 : 0);
    const [filterDate, setFilterDate] = useState('');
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
    const handleEdit = (record: RecordFeedItem) => {
        if (!record.href) return;
        if (viewMode === 1 && userId) {
            position = { organizationId, userId, day, key: record.kind + ':' + record.id,
                session: captureWorkspaceSession(), expires: Date.now() + 30 * 60 * 1000 };
        }
        router.push(record.href);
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
                <Tabs value={viewMode} onChange={(_, v) => setViewMode(v)} sx={{ minHeight: 0 }}>
                    <Tab icon={<ListIcon />} label="リスト" sx={{ py: 1, minHeight: 0, px: 1, minWidth: 0 }} />
                    <Tab icon={<CalendarMonthIcon />} label="カレンダー" sx={{ py: 1, minHeight: 0, px: 1, minWidth: 0 }} />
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
