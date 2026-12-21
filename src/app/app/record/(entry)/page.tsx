'use client';

import { useCallback } from 'react';
import { 
    Box, Typography, Card, CardActionArea, Stack, Avatar,
    Alert, Chip
} from '@/components/ui/mui';
import PersonIcon from '@mui/icons-material/Person';
import EditNoteIcon from '@mui/icons-material/EditNote';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import ArrowForwardIosIcon from '@mui/icons-material/ArrowForwardIos';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import TodayIcon from '@mui/icons-material/Today';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useWorkspace, type Workspace } from '@/context/WorkspaceContext';
import { AppButton, InnerPageHeader, PageLayout, TablePageSkeleton } from '@/components/ui';
import { getMyShiftsWithStatus, type MyShiftItem } from '@/app/actions/shift';
import { checkRecordPermission, checkShiftPermission } from '@/utils/permissions';
import { getReportStatusChipColor, getReportStatusLabel } from '@/utils/reportStatus';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { buildRecordPath } from '@/utils/recordNavigation';
import { ActionResultError, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';

type Client = { id: string; name: string; };
type DraftReport = { id: string; created_at: string; };

const EMPTY_CLIENTS: Client[] = [];
const EMPTY_SHIFTS: MyShiftItem[] = [];
const EMPTY_DRAFTS: Record<string, DraftReport[]> = {};
const logSelectionError = () => console.error('record entry load failed');

function LoadError({ message, retryLabel, retry }: { message: string; retryLabel: string; retry: () => Promise<void> }) {
    return (
        <Alert severity="error" sx={{ mb: 2 }} action={
            <AppButton intent="secondary" size="small" onClick={() => void retry()}>{retryLabel}</AppButton>
        }>
            {message}
        </Alert>
    );
}

export default function RecordSelectPage() {
    const { currentOrg, userId, loading } = useWorkspace();
    if (loading || !currentOrg) return <TablePageSkeleton />;

    const { records, shifts } = currentOrg.effectivePermissions;
    return <RecordSelection key={JSON.stringify([currentOrg.id, userId, records.create, shifts.view])} workspace={currentOrg} userId={userId} />;
}

function RecordSelection({ workspace, userId }: { workspace: Workspace; userId: string | null }) {
    const router = useRouter();
    const { id: organizationId, effectivePermissions } = workspace;
    const createScope = effectivePermissions.records.create;
    const canCreateAnyRecord = checkRecordPermission(effectivePermissions, 'create', true);
    const canViewShifts = !!userId && checkShiftPermission(effectivePermissions, 'view', true);

    const loadClients = useCallback(async (): Promise<Client[]> => {
        if (!userId) return EMPTY_CLIENTS;
        if (createScope === 'all') {
            const { data, error } = await supabase.from('clients').select('id, name').eq('organization_id', organizationId);
            if (error) throw error;
            return data ?? EMPTY_CLIENTS;
        }
        if (createScope === 'assigned') {
            const { data, error } = await supabase.from('assignments').select('clients!inner(id, name)')
                .eq('helper_id', userId).eq('clients.organization_id', organizationId);
            if (error) throw error;
            return (data ?? [])
                .map(assignment => assignment.clients).filter((client): client is Client => client !== null);
        }
        return EMPTY_CLIENTS;
    }, [createScope, organizationId, userId]);

    const loadShifts = useCallback(async () => {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        end.setMilliseconds(end.getMilliseconds() - 1);
        const shifts = await readActionResult(getMyShiftsWithStatus(organizationId, start.toISOString(), end.toISOString()));
        return shifts.filter(shift => shift.status !== 'cancelled');
    }, [organizationId]);

    const { data: clients, loading: clientsLoading, error: clientsError, refresh: retryClients } = useRecordQuery({
        organizationId, queryKey: 'clients', load: loadClients, empty: EMPTY_CLIENTS, onError: logSelectionError,
    });
    const { data: todayShifts, loading: shiftsLoading, error: shiftsError, refresh: retryShifts } = useRecordQuery({
        organizationId: canViewShifts ? organizationId : undefined,
        queryKey: 'shifts', load: loadShifts, empty: EMPTY_SHIFTS, onError: logSelectionError,
    });

    // Client IDs are UUIDs. Keep the draft query stable when a refresh returns the same set.
    const clientIds = clients.map(client => client.id).sort().join(',');
    const loadDrafts = useCallback(async () => {
        if (!userId) return EMPTY_DRAFTS;
        const { data, error } = await supabase.from('reports')
            .select('id, client_id, created_at')
            .eq('helper_id', userId)
            .eq('status', 'draft')
            .is('deleted_at', null)
            .in('client_id', clientIds.split(','))
            .order('created_at', { ascending: false });
        if (error) throw error;

        const drafts: Record<string, DraftReport[]> = {};
        for (const draft of data ?? []) {
            (drafts[draft.client_id] ??= []).push({ id: draft.id, created_at: draft.created_at });
        }
        return drafts;
    }, [clientIds, userId]);
    const { data: clientDrafts, loading: draftsLoading, error: draftsError, refresh: retryDrafts } = useRecordQuery({
        organizationId: userId && clientIds ? organizationId : undefined,
        queryKey: clientIds, load: loadDrafts, empty: EMPTY_DRAFTS, onError: logSelectionError,
    });

    const formatTime = (dateStr: string) => {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        const now = new Date();
        const isToday = d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        return isToday ? `今日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    };

    const formatShiftTime = (startAt: string, endAt: string) => {
        const start = new Date(startAt);
        const end = new Date(endAt);
        return `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')} - ${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
    };

    if (clientsLoading && clients.length === 0 && shiftsLoading && todayShifts.length === 0) return <TablePageSkeleton />;

    return (
        <PageLayout>
            <InnerPageHeader icon={<EditNoteIcon />} title="記録を作成" />

            <Box sx={{ flexGrow: 1, overflowY: 'auto', p: { xs: 2, sm: 3 } }}>
                {canViewShifts && (
                    needsActionRecovery(shiftsError) ? (
                        <Alert severity="error" sx={{ mb: 2 }} action={<RecoveryLogoutButton />}>
                            セッションを確認できません。ログインし直してください。
                        </Alert>
                    ) : shiftsError ? <LoadError
                        message={shiftsError instanceof ActionResultError && shiftsError.code === 'STAFF_NOT_LINKED'
                            ? shiftsError.message : '今日のシフトを取得できませんでした。'}
                        retryLabel="シフトを再取得"
                        retry={retryShifts}
                    /> : shiftsLoading || todayShifts.length === 0 ? (
                        <Typography role="status" color="text.secondary" sx={{ mb: 2 }}>
                            {shiftsLoading ? '今日のシフトを取得中です。' : '今日の自分のシフトはありません。'}
                        </Typography>
                    ) : null
                )}
                {todayShifts.length > 0 && (
                    <Box sx={{ mb: 3 }}>
                        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                            <TodayIcon color="primary" fontSize="small" />
                            <Typography variant="subtitle1" fontWeight="bold">今日の自分のシフト</Typography>
                        </Stack>
                        <Stack spacing={1.5}>
                            {todayShifts.map((shift) => (
                                <Card key={shift.id} variant="outlined" sx={{ borderRadius: 2, borderColor: shift.report ? 'divider' : 'primary.light' }}>
                                    <CardActionArea onClick={() => router.push(buildRecordPath(shift.client_id, { shiftId: shift.id }))} sx={{ p: { xs: 1.5, sm: 2 } }}>
                                        <Box display="flex" alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between" gap={1.5}>
                                            <Box sx={{ minWidth: 0 }}>
                                                <Box display="flex" alignItems="center" gap={1} mb={0.5} flexWrap="wrap">
                                                    <Chip label={formatShiftTime(shift.start_at, shift.end_at)} color="primary" variant="outlined" size="small" />
                                                    {shift.report && (
                                                        <Chip label={getReportStatusLabel(shift.report.status)} color={getReportStatusChipColor(shift.report.status)} size="small" />
                                                    )}
                                                </Box>
                                                <Typography variant="h6" fontWeight="bold" sx={{ overflowWrap: 'anywhere', lineHeight: 1.3 }}>
                                                    {shift.clients?.name ?? shift.title ?? 'シフト'} 様
                                                </Typography>
                                            </Box>
                                            <Box display="flex" alignItems="center" gap={1} color="primary.main" flexShrink={0}>
                                                <Typography variant="body2" fontWeight="bold" sx={{ display: { xs: 'none', sm: 'block' }, whiteSpace: 'nowrap' }}>
                                                    {shift.report ? '開く' : '記録作成'}
                                                </Typography>
                                                <ArrowForwardIosIcon sx={{ fontSize: 16 }} />
                                            </Box>
                                        </Box>
                                    </CardActionArea>
                                </Card>
                            ))}
                        </Stack>
                    </Box>
                )}

                <Typography variant="subtitle1" fontWeight="bold" gutterBottom sx={{ mb: 2 }}>利用者を選択</Typography>
                {clientsError ? (
                    <LoadError message="利用者を取得できませんでした。" retryLabel="利用者を再取得" retry={retryClients} />
                ) : clientsLoading && (
                    <Typography role="status" color="text.secondary" sx={{ mb: 2 }}>利用者を取得中です。</Typography>
                )}
                {clients.length > 0 && (
                    draftsError ? <LoadError message="下書きを取得できませんでした。" retryLabel="下書きを再取得" retry={retryDrafts} />
                        : draftsLoading || Object.keys(clientDrafts).length === 0 ? (
                            <Typography role="status" color="text.secondary" sx={{ mb: 2 }}>
                                {draftsLoading ? '下書きを取得中です。' : '下書きはありません。'}
                            </Typography>
                        ) : null
                )}
                <Stack spacing={3}>
                    {clients.map((client) => {
                        const drafts = clientDrafts[client.id] || [];
                        return (
                            <Box key={client.id}>
                                <Card variant="outlined" sx={{ borderRadius: 1 }}>
                                    <CardActionArea onClick={() => router.push(buildRecordPath(client.id))} sx={{ p: { xs: 1.5, sm: 2 } }}>
                                        <Box display="flex" alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between" gap={1.5}>
                                            <Box display="flex" alignItems="center" gap={1.5} minWidth={0}>
                                                <Avatar sx={{ bgcolor: 'primary.light', flexShrink: 0 }}><PersonIcon /></Avatar>
                                                <Typography variant="h6" fontWeight="bold" sx={{ overflowWrap: 'anywhere', lineHeight: 1.3 }}>{client.name} 様</Typography>
                                            </Box>
                                            <Box display="flex" alignItems="center" gap={1} color="primary.main" flexShrink={0}>
                                                <Typography variant="body2" fontWeight="bold" sx={{ display: { xs: 'none', sm: 'block' }, whiteSpace: 'nowrap' }}>新規作成</Typography>
                                                <AddCircleOutlineIcon />
                                            </Box>
                                        </Box>
                                    </CardActionArea>
                                </Card>

                                {drafts.length > 0 && (
                                    <Box sx={{ mt: 1.5, ml: { xs: 0, sm: 2 }, display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1, '&::-webkit-scrollbar': { display: 'none' } }}>
                                        {drafts.map((draft) => (
                                            <Card key={draft.id} variant="outlined" sx={{ minWidth: { xs: 'min(220px, 75vw)', sm: 200 }, flexShrink: 0, borderRadius: 2, bgcolor: 'background.warning', borderColor: 'warning.light' }}>
                                                <CardActionArea onClick={() => router.push(buildRecordPath(client.id, { reportId: draft.id }))} sx={{ p: 1.5 }}>
                                                    <Stack spacing={0.5}>
                                                        <Box display="flex" alignItems="center" gap={1}>
                                                            <Chip label={getReportStatusLabel('draft')} color={getReportStatusChipColor('draft')} size="small" sx={{ height: 20, fontSize: '0.7rem' }} />
                                                        </Box>
                                                        <Box display="flex" alignItems="center" gap={0.5} color="text.secondary">
                                                            <AccessTimeIcon sx={{ fontSize: 16 }} />
                                                            <Typography variant="caption" fontWeight="bold">編集: {formatTime(draft.created_at)}</Typography>
                                                        </Box>
                                                        <Typography variant="caption" color="primary.main" sx={{ display: 'flex', alignItems: 'center', mt: 0.5 }}>
                                                            再開する <ArrowForwardIosIcon sx={{ fontSize: 10, ml: 0.5 }} />
                                                        </Typography>
                                                    </Stack>
                                                </CardActionArea>
                                            </Card>
                                        ))}
                                    </Box>
                                )}
                            </Box>
                        );
                    })}
                    {!clientsLoading && !clientsError && clients.length === 0 && (
                        <Typography color="text.secondary" textAlign="center" mt={4}>
                            {canCreateAnyRecord ? '表示できる利用者がいません' : '記録を作成する権限がありません'}
                        </Typography>
                    )}
                </Stack>
            </Box>
        </PageLayout>
    );
}
