'use client';

import { useCallback, useState } from 'react';
import { 
    Box, Typography, ListItemButton, Stack, Avatar,
    Alert
} from '@/components/ui/mui';
import PersonIcon from '@mui/icons-material/Person';
import EditNoteIcon from '@mui/icons-material/EditNote';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import ArrowForwardIosIcon from '@mui/icons-material/ArrowForwardIos';
import TodayIcon from '@mui/icons-material/Today';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useWorkspace, type Workspace } from '@/context/WorkspaceContext';
import { AppButton, AppTextField, InnerPageHeader, PageLayout, TablePageSkeleton } from '@/components/ui';
import { getMyShiftsWithStatus, type MyShiftItem } from '@/app/actions/shift';
import { checkRecordPermission, checkShiftPermission } from '@/utils/permissions';
import { getReportStatusLabel } from '@/utils/reportStatus';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { buildRecordPath } from '@/utils/recordNavigation';
import { ActionResultError, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { designTokens } from '@/theme';

type Client = { id: string; name: string; };
type DraftReport = { id: string; created_at: string; };

const EMPTY_CLIENTS: Client[] = [];
const EMPTY_SHIFTS: MyShiftItem[] = [];
const EMPTY_DRAFTS: Record<string, DraftReport[]> = {};
const logSelectionError = () => console.error('record entry load failed');
const selectionCardStyle = {
    width: '100%', minHeight: 84, px: { xs: 2, sm: 2.5 }, py: 1.5,
    textAlign: 'left', gap: 2, border: '1px solid', borderColor: 'divider', borderRadius: designTokens.radius.independent, bgcolor: 'background.paper',
    flexWrap: 'wrap', minWidth: 0,
    '&.Mui-focusVisible': { outlineOffset: -3 },
} as const;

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
    const [clientNameQuery, setClientNameQuery] = useState('');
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

    const visibleClients = clients.filter(client => client.name.toLocaleLowerCase().includes(clientNameQuery.trim().toLocaleLowerCase()));
    if (clientsLoading && clients.length === 0 && shiftsLoading && todayShifts.length === 0) return <TablePageSkeleton />;

    return (
        <PageLayout>
            <InnerPageHeader icon={<EditNoteIcon />} title="記録を作成" />

            <Box sx={{ flexGrow: 1, overflowY: 'auto', p: { xs: 2, sm: 3 }, containerType: 'inline-size', containerName: 'record-selection' }}>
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
                        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
                            {todayShifts.map((shift) => (
                                <Box component="li" key={shift.id}>
                                    <ListItemButton component="button" type="button" onClick={() => router.push(buildRecordPath(shift.client_id, { shiftId: shift.id }))} sx={selectionCardStyle}>
                                        <Box component="span" sx={{ minWidth: 0, flex: '1 1 10rem', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: { xs: 0.5, sm: 2 } }}>
                                            <Typography component="span" variant="body2" color="text.secondary" sx={{ minWidth: { sm: '8rem' }, maxWidth: '100%', overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
                                                {formatShiftTime(shift.start_at, shift.end_at)}
                                            </Typography>
                                            <Typography component="span" sx={{ flexGrow: 1, minWidth: { xs: '100%', sm: 0 }, overflowWrap: 'anywhere', fontWeight: 500, fontSize: '1.0625rem' }}>
                                                {shift.clients?.name ?? shift.title ?? 'シフト'} 様
                                            </Typography>
                                            {shift.report && (
                                                <Typography component="span" variant="body2" color={shift.report.status === 'remanded' ? 'warning.main' : 'text.secondary'} sx={{ overflowWrap: 'anywhere' }}>
                                                    {getReportStatusLabel(shift.report.status)}
                                                </Typography>
                                            )}
                                        </Box>
                                        <Box component="span" display="flex" alignItems="center" gap={0.5} color="primary.main" sx={{ ml: 'auto', maxWidth: '100%', flexWrap: 'wrap' }}>
                                            <Typography component="span" variant="body2">{shift.report ? '開く' : '記録作成'}</Typography>
                                            <ArrowForwardIosIcon sx={{ fontSize: 14 }} />
                                        </Box>
                                    </ListItemButton>
                                </Box>
                            ))}
                        </Box>
                    </Box>
                )}

                <Typography variant="subtitle1" fontWeight="bold" gutterBottom sx={{ mb: 2 }}>利用者を選択</Typography>
                {clients.length >= 8 && <AppTextField size="small" label="利用者名で検索" value={clientNameQuery}
                    onChange={event => setClientNameQuery(event.target.value)} sx={{ maxWidth: '24rem', mb: 2 }} />}
                {!clientsLoading && clients.length > 0 && visibleClients.length === 0 && <Typography role="status" color="text.secondary">該当する利用者がいません</Typography>}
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
                <Box component="ul" sx={{
                    listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2, alignItems: 'start',
                    '@container record-selection (min-width: 64rem)': { gridTemplateColumns: 'repeat(2,minmax(0,1fr))' },
                }}>
                    {visibleClients.map((client) => {
                        const drafts = clientDrafts[client.id] || [];
                        return (
                            <Box component="li" key={client.id} sx={{ minWidth: 0 }}>
                                <ListItemButton component="button" type="button" onClick={() => router.push(buildRecordPath(client.id))} sx={selectionCardStyle}>
                                    <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 2, flex: '1 1 10rem', minWidth: 0 }}>
                                        <Avatar sx={{ bgcolor: 'background.tint', color: 'primary.dark', flexShrink: 0 }}><PersonIcon /></Avatar>
                                        <Typography component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontWeight: 500, fontSize: '1.0625rem' }}>{client.name} 様</Typography>
                                    </Box>
                                    <Box component="span" display="flex" alignItems="center" gap={0.5} color="primary.main" sx={{ ml: 'auto', maxWidth: '100%', flexWrap: 'wrap' }}>
                                        <Typography component="span" variant="body2">新規作成</Typography>
                                        <AddCircleOutlineIcon fontSize="small" />
                                    </Box>
                                </ListItemButton>
                                {drafts.length > 0 && (
                                    <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 1, p: 0, pl: { xs: 2, sm: 4 }, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1, bgcolor: 'transparent' }}>
                                        {drafts.map((draft) => (
                                            <Box component="li" key={draft.id}>
                                                <ListItemButton component="button" type="button" onClick={() => router.push(buildRecordPath(client.id, { reportId: draft.id }))}
                                                    aria-label={`${client.name} 様 下書き 編集: ${formatTime(draft.created_at)} 再開する`}
                                                    sx={{ ...selectionCardStyle, minHeight: 58, bgcolor: 'background.subtle', borderRadius: '12px' }}>
                                                    <Typography component="span" variant="body2">{getReportStatusLabel('draft')}</Typography>
                                                    <Typography component="span" variant="body2" color="text.secondary" sx={{ flex: '1 1 8rem', minWidth: 0, overflowWrap: 'anywhere' }}>
                                                        編集: {formatTime(draft.created_at)}
                                                    </Typography>
                                                    <Box component="span" color="primary.main" display="flex" gap={0.5} alignItems="center" sx={{ ml: 'auto', maxWidth: '100%', flexWrap: 'wrap' }}>
                                                        <Typography component="span" variant="body2">再開する</Typography>
                                                        <ArrowForwardIosIcon sx={{ fontSize: 14 }} />
                                                    </Box>
                                                </ListItemButton>
                                            </Box>
                                        ))}
                                    </Box>
                                )}
                            </Box>
                        );
                    })}
                </Box>
                {!clientsLoading && !clientsError && clients.length === 0 && (
                        <Typography color="text.secondary" textAlign="center" mt={4}>
                            {canCreateAnyRecord ? '表示できる利用者がいません' : '記録を作成する権限がありません'}
                        </Typography>
                )}
            </Box>
        </PageLayout>
    );
}
