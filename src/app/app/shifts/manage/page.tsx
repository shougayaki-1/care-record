'use client';

import React, { useEffect, useState, useRef, useCallback, useTransition } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { z } from 'zod';
import { Box, Typography, CircularProgress, Tabs, Tab, Stack, LinearProgress, Alert } from '@/components/ui/mui';
import { AppButton, CalendarPageSkeleton, PageLayout, PageBody, PageHeader } from '@/components/ui';
import AddIcon from '@mui/icons-material/Add';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import GridOnIcon from '@mui/icons-material/GridOn';
import BuildIcon from '@mui/icons-material/Build';
import SyncIcon from '@mui/icons-material/Sync';
import SettingsIcon from '@mui/icons-material/Settings';
import type FullCalendar from '@fullcalendar/react';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import type { ShiftData, ShiftPatternData } from '@/features/shifts/types';
import { useShiftData, type ShiftDateRange } from '@/hooks/useShiftData';
import { ShiftFetchStatus } from '@/components/shifts/ShiftFetchStatus';
import { useSyncProgress } from '@/hooks/useSyncProgress';
import type { DatesSetArg } from '@fullcalendar/core';
import { checkManagementPermission, checkShiftPermission } from '@/utils/permissions';
import { buildRecordPath } from '@/utils/recordNavigation';
import { useRouter, useSearchParams } from 'next/navigation';
import { staffReturnHref } from '@/features/people/staffLocation';
import { shiftContext, shiftMonth, shiftRulesPath, shiftTab } from '@/features/shifts/rulesNavigation';
import type { ShiftManageTab as TabId } from '@/features/shifts/manageTypes';
import { useShiftEditing } from '@/hooks/shifts/useShiftEditing';
import { useShiftMonthOperations } from '@/hooks/shifts/useShiftMonthOperations';
import { useShiftPdfExport } from '@/hooks/shifts/useShiftPdfExport';
import { ShiftPatternTable } from '@/components/shifts/manage/ShiftPatternTable';
import { ShiftMonthActions } from '@/components/shifts/manage/ShiftMonthActions';
import { ShiftMonthClearDialog, ShiftMonthPreviewDialog } from '@/components/shifts/manage/ShiftMonthDialogs';
import { ShiftManageFilters } from '@/components/shifts/manage/ShiftManageFilters';
import { ShiftDetail } from '@/components/shifts/manage/ShiftDetail';
import type { PatternReviewDays } from '@/features/shifts/mcpPatternDraftReview';
import { ShiftSyncProgress } from '@/components/shifts/manage/ShiftSyncProgress';

const ShiftCalendarViewer = dynamic(
    () => import('@/components/shifts/ShiftCalendarViewer').then((mod) => mod.ShiftCalendarViewer),
    {
        ssr: false,
        loading: () => <CalendarPageSkeleton />,
    }
);

const ShiftFormModal = dynamic(
    () => import('@/components/shifts/ShiftFormModal').then((mod) => mod.ShiftFormModal),
    { ssr: false, loading: () => null }
);

const ShiftPatternModal = dynamic(
    () => import('@/components/shifts/ShiftPatternModal').then((mod) => mod.ShiftPatternModal),
    { ssr: false, loading: () => null }
);

export default function ShiftManagePage() {
    const workspace = useWorkspace();
    const params = useSearchParams();
    const { currentOrg, userId, workspaceSelectionPending, loading } = workspace;
    if (loading || workspaceSelectionPending || !currentOrg || !userId) return <CalendarPageSkeleton />;
    const mcpOrg = params.getAll('mcpOrg');
    if (mcpOrg.length && (mcpOrg.length !== 1 || !z.uuid().safeParse(mcpOrg[0]).success || mcpOrg[0].toLowerCase() !== currentOrg.id.toLowerCase())) return <PageLayout><PageBody><Alert severity="warning">会話で選択した事業所に切り替えてください。現在の事業所のシフトは取得しません。</Alert></PageBody></PageLayout>;
    return <ShiftWorkspace workspace={workspace}
        key={JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions])} />;
}

function monthOf(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

const shiftStart = z.union([z.iso.date(), z.iso.datetime({ offset: true, local: true })]);

function linkedStartTime(params: Pick<URLSearchParams, 'getAll'>) {
    const values = params.getAll('start');
    if (values.length !== 1 || !shiftStart.safeParse(values[0]).success) return;
    // Date-only links identify a calendar day. A timestamp identifies an instant in the calendar's local zone.
    const value = values[0];
    const date = new Date(value.length === 10 ? value + 'T00:00' : value);
    if (date.getFullYear() >= 1000 && date.getFullYear() <= 9999) return date.getTime();
}

function ShiftWorkspace({ workspace }: { workspace: ReturnType<typeof useWorkspace> }) {
    const { currentOrg, userId } = workspace;
    const { showToast } = useToast();
    const confirm = useConfirm();
    const router = useRouter();
    const searchParams = useSearchParams();
    // Page owns the calendar ref and URL deep-link lifecycle; operation hooks only consume the ref.
    const calendarRef = useRef<FullCalendar>(null);
    const handledShiftParamRef = useRef<string | null>(null);
    const calendarInitializedRef = useRef(false);
    const generatedCalendarMonth = useRef<string | null>(null);
    const [isPending, startTransition] = useTransition();

    const shiftIds = searchParams.getAll('shiftId');
    const shiftIdParam = shiftIds.length === 1 ? shiftIds[0] : null;
    const startTime = shiftIdParam ? linkedStartTime(searchParams) : undefined;
    // Seed both the first read and initialDate before the lazy calendar exposes its ref.
    const [restoredCalendarMonth] = useState(() => {
        if (!searchParams.has('shiftId')) return shiftMonth(searchParams, 'calendarMonth');
        return startTime === undefined ? undefined : monthOf(new Date(startTime));
    });
    const [calendarMonth, setCalendarMonth] = useState(restoredCalendarMonth);
    const [showingWeek, setShowingWeek] = useState(false);
    const [requestedTab, setActiveTab] = useState<TabId>(() =>
        searchParams.has('shiftId') ? 'fullCalendar' : shiftTab(searchParams) ?? 'fullCalendar');
    const activeTab = currentOrg?.effectivePermissions.shifts.view === 'all' ? requestedTab : 'fullCalendar';
    const byPerson = activeTab === 'byStaff' || activeTab === 'byClient';
    const [linkedStaff] = useState(() => {
        if (activeTab !== 'byStaff' || !searchParams.has('staff')) return null;
        const ids = searchParams.getAll('staff');
        return ids.length === 1 ? z.uuid().safeParse(ids[0]).data ?? '' : '';
    });
    const [selectedStaffId, setSelectedStaffId] = useState(linkedStaff ?? 'all');
    const [linkedClient] = useState(() => {
        if (activeTab !== 'byClient' || !searchParams.has('client')) return null;
        const ids = searchParams.getAll('client');
        return ids.length === 1 ? z.uuid().safeParse(ids[0]).data ?? '' : '';
    });
    const [selectedClientId, setSelectedClientId] = useState(linkedClient ?? 'all');
    const candidate = (() => {
        const values = ['candidateStaff','candidateClient','candidateStart','candidateEnd'].map(key => searchParams.getAll(key));
        if (values.some(v => v.length !== 1) || !shiftIdParam || !searchParams.has('mcpOrg')) return null;
        const [staff,client,start,end] = values.map(v=>v[0]);
        if (!z.uuid().safeParse(staff).success || !z.uuid().safeParse(client).success || !z.iso.datetime({offset:true}).safeParse(start).success || !z.iso.datetime({offset:true}).safeParse(end).success || Date.parse(end)<=Date.parse(start)) return null;
        return {staff,client,start,end};
    })();
    const linkedCandidateClient=candidate?.client;
    const [search, setSearch] = useState('');
    const [detailId, setDetailId] = useState('');
    const origin = useRef<HTMLElement | null>(null);

    const [targetMonth, setTargetMonth] = useState<string>(() => {
        const monthParam = shiftMonth(searchParams, 'month');
        if (monthParam) return monthParam;
        const d = new Date();
        d.setMonth(d.getMonth() + 1, 1);
        return monthOf(d);
    });

    const [shiftModalOpen, setShiftModalOpen] = useState(false);
    const [patternModalOpen, setPatternModalOpen] = useState(false);

    const [selectedShift, setSelectedShift] = useState<ShiftData | null>(null);
    const [patternReviewDays,setPatternReviewDays]=useState<PatternReviewDays[]>([]);
    const reviewDays=patternReviewDays.filter(r=>r.month===targetMonth);
    const reviewDates=[...new Set(reviewDays.flatMap(r=>[...r.exceptions.map(e=>e.date),...r.unverifiedDays]))].sort();
    const [focusDay,setFocusDay]=useState('');
    const [selectedPattern, setSelectedPattern] = useState<ShiftPatternData | null>(null);

    const {
        rawShifts, patterns, events, clients, staffs,
        currentStaffId, initialLoading, isFetching,
        unsyncedCount, unsyncedCountStatus, masterDataStatus, setUnsyncedCount,
        shiftListFailure, retryShiftList,
        fetchData, fetchMasterData, fetchUnsyncedCount,
    } = useShiftData({ currentOrg, userId, showToast, calendarRef, activeTab, selectedStaffId, selectedClientId });

    const mastersReady = masterDataStatus === 'success';
    const matchedStaff = mastersReady && activeTab === 'byStaff' ? staffs.find(s => s.id === selectedStaffId) : undefined;
    // An explicit ID must resolve in the authorized, active roster. Never widen a stale link to all staff.
    const awaitingStaff = (activeTab === 'byStaff' && selectedStaffId !== 'all' && !matchedStaff) || (activeTab === 'byClient' && selectedClientId !== 'all' && (!mastersReady || !clients.some(c=>c.id===selectedClientId)));
    const terms = byPerson ? search.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    const visibleEvents = shiftListFailure || isFetching ? [] : !terms.length ? events : events.filter(event => {
        const { clientName, staffNames } = event.extendedProps ?? {};
        const names = [clientName, staffNames].join(' ').normalize('NFKC').toLowerCase();
        return terms.every(term => names.includes(term));
    });
    const detail = byPerson && detailId && visibleEvents.some(event => event.id === detailId)
        ? rawShifts.find(shift => shift.id === detailId) : undefined;
    useEffect(() => { calendarRef.current?.getApi().updateSize?.(); }, [detail?.id]);

    useEffect(() => {
        if (!shiftIdParam || handledShiftParamRef.current === shiftIdParam) return;
        if (activeTab !== 'fullCalendar') {
            queueMicrotask(() => setActiveTab('fullCalendar'));
            return;
        }
        if (!initialLoading && startTime !== undefined) calendarRef.current?.getApi().gotoDate(new Date(startTime));
    }, [activeTab, initialLoading, shiftIdParam, startTime]);

    useEffect(() => {
        if (!shiftIdParam || handledShiftParamRef.current === shiftIdParam) return;
        const targetShift = rawShifts.find((shift) => shift.id === shiftIdParam);
        if (!targetShift || (linkedCandidateClient && targetShift.client_id.toLowerCase() !== linkedCandidateClient.toLowerCase())) return;
        queueMicrotask(() => {
            setSelectedShift(targetShift);
            setShiftModalOpen(true);
            handledShiftParamRef.current = shiftIdParam;
        });
    }, [rawShifts, shiftIdParam, linkedCandidateClient]);

    const {
        syncProgress, setSyncProgress,
        repairingFromBanner, resyncingCal,
        runUnsyncedSyncLoop,
        handleRepairFromBanner, handleForceResyncCalendar,
    } = useSyncProgress({
        currentOrg,
        showToast,
        confirm,
        setUnsyncedCount,
        onDataRefresh: useCallback(() => fetchData(true), [fetchData]),
    });

    useEffect(() => {
        if (!currentOrg) return;
        if (currentOrg.effectivePermissions.shifts.view !== 'all') router.replace('/app/shifts/my');
        else queueMicrotask(() => void fetchMasterData());
    }, [currentOrg, fetchMasterData, router]);

    useEffect(() => {
        if (currentOrg?.effectivePermissions.shifts.view !== 'all' || awaitingStaff) return;
        const requestedMonth = generatedCalendarMonth.current ?? restoredCalendarMonth;
        if (!calendarRef.current && requestedMonth && activeTab !== 'patterns') {
            const [year, month] = requestedMonth.split('-').map(Number);
            void fetchData(!initialLoading, { start: new Date(year, month - 1, 1), end: new Date(year, month, 1) });
        } else void fetchData(!initialLoading);
    }, [currentOrg, activeTab, selectedStaffId, selectedClientId, currentStaffId, masterDataStatus,
        fetchData, initialLoading, awaitingStaff, restoredCalendarMonth]);

    const handleCalendarDatesSet = useCallback((info: DatesSetArg) => {
        if (activeTab === 'patterns' || currentOrg?.effectivePermissions.shifts.view !== 'all' || awaitingStaff) return;
        if (info.view?.currentStart) {
            const weekly = info.view.type === 'timeGridWeek';
            // The selected 1st can be in a week that starts in the preceding month.
            setCalendarMonth(monthOf(weekly ? info.view.calendar.getDate() : info.view.currentStart));
            setShowingWeek(weekly);
        }
        setDetailId('');
        generatedCalendarMonth.current = null;
        if (!calendarInitializedRef.current) {
            calendarInitializedRef.current = true;
            // The rendered grid can include days beyond the initially requested month.
            if (!calendarMonth) return;
        }
        const range: ShiftDateRange = { start: info.start, end: info.end };
        fetchData(true, range);
    }, [activeTab, currentOrg, fetchData, calendarMonth, awaitingStaff, setDetailId]);

    const { handleSaveShift, handleToggleCancel, handleDeleteShift, handleEventChange, handleSavePattern, handleDeletePattern } = useShiftEditing({
        mastersReady, showToast, confirm, setSyncProgress, onRefresh: () => fetchData(true),
        editSegments: shift => { setSelectedShift(shift); setShiftModalOpen(true); },
    });
    const month = useShiftMonthOperations({
        currentOrg, targetMonth, mastersReady, showToast, onRefresh: () => fetchData(true),
        onGenerated: month => {
            generatedCalendarMonth.current = month;
            setCalendarMonth(month);
            calendarInitializedRef.current = false;
            setDetailId('');
            setActiveTab('fullCalendar');
        }, runUnsyncedSyncLoop,
    });
    const { pdfGenerating, handleDownloadPdf, handleDownloadMatrixPdf } = useShiftPdfExport({
        calendarRef, currentOrg, activeTab, clients, staffs, rawShifts, selectedStaffId, selectedClientId, showToast,
    });

    const handleCreateRecord = (shift: ShiftData, segmentId?: string) => {
        if (shift.status === 'cancelled') {
            showToast('このシフトは現在キャンセル（お休み）されています。', 'info');
            return;
        }
        setShiftModalOpen(false);
        router.push(buildRecordPath(shift.client_id, {
            shiftId: shift.id, segmentId,
            ...Object.fromEntries(shiftContext(activeTab, targetMonth, calendarRef.current?.getApi().getDate())),
        }));
    };

    const openReviewDate=(date:string)=>{
        setFocusDay(date);setCalendarMonth(date.slice(0,7));calendarInitializedRef.current=false;setActiveTab('fullCalendar');
    };
    useEffect(()=>{
        if(activeTab==='fullCalendar'&&focusDay)calendarRef.current?.getApi().gotoDate(new Date(focusDay+'T00:00:00'));
    },[activeTab,focusDay]);

    const handleTabChange = useCallback((_: React.SyntheticEvent, value: TabId) => {
        if (value !== 'patterns' && activeTab === 'patterns') {
            calendarInitializedRef.current = false;
        }
        startTransition(() => { setActiveTab(value); setDetailId(''); });
    }, [activeTab, startTransition, setDetailId]);

    if (!currentOrg) return <CalendarPageSkeleton />;

    const canUseOrgWideTabs = currentOrg.effectivePermissions.shifts.view === 'all';
    // The calendar can still hold the previous range during a refresh or after a failed read.
    const pdfDisabled = pdfGenerating || resyncingCal || isFetching || Boolean(shiftListFailure);
    const canCreateShift = canUseOrgWideTabs && checkShiftPermission(currentOrg.effectivePermissions, 'create', true);
    const canEditShift = canUseOrgWideTabs && checkShiftPermission(currentOrg.effectivePermissions, 'edit', true);
    const canDeleteShift = canUseOrgWideTabs && checkShiftPermission(currentOrg.effectivePermissions, 'delete', true);
    const fixedStaff = matchedStaff?.id === linkedStaff && searchParams.get('from') === 'staff'
        && checkManagementPermission(currentOrg.effectivePermissions, 'staffs') ? matchedStaff : undefined;
    // New staff-origin links name the precise authorized target/month. Old
    // links retain their previous return contract; malformed new metadata must not fall back.
    const hasStaffOrigin = searchParams.has('originStaff') || searchParams.has('originMonth');
    const staffReturn = fixedStaff ? (hasStaffOrigin
        ? staffReturnHref(searchParams, fixedStaff.id)
        : `/app/staff?staff=${fixedStaff.id}&pane=work${restoredCalendarMonth ? '&month=' + restoredCalendarMonth : ''}`) : null;

    const candidateNotice= candidate ? (() => {
        const person=staffs.find(s=>s.id.toLowerCase()===candidate.staff.toLowerCase()), client=clients.find(c=>c.id.toLowerCase()===candidate.client.toLowerCase());
        const fmt=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
        return person&&client?'会話で選択した変更候補：'+client.name+'／'+person.name+'／'+fmt.format(new Date(candidate.start))+'〜'+fmt.format(new Date(candidate.end))+'。全区間・担当役割を確認して必要な変更を行ってください。自動反映はしません。':'会話の候補の対象を現在の選択肢で確認できません。別の対象に置き換えないでください。';
    })():undefined;
    return (
        <PageLayout>
            <PageBody maxWidth={false} sx={{ position: 'relative' }}>
                <PageHeader title="シフト管理" actions={<>
                    {staffReturn && <AppButton LinkComponent={Link} variant="text"
                        href={staffReturn}>職員情報に戻る</AppButton>}
                    {canUseOrgWideTabs && checkManagementPermission(currentOrg.effectivePermissions, 'organization') &&
                        <AppButton variant="text" startIcon={<SettingsIcon />} onClick={() => router.push(shiftRulesPath(activeTab, targetMonth, calendarRef.current?.getApi().getDate()))}>勤務・記録ルール</AppButton>}
                    {canCreateShift && activeTab === 'fullCalendar' && (
                        <AppButton disabled={!mastersReady} startIcon={<AddIcon />} onClick={() => { setSelectedShift(null); setShiftModalOpen(true); }}>単発シフトを追加</AppButton>
                    )}
                    {canCreateShift && activeTab === 'patterns' && (
                        <AppButton disabled={!mastersReady} startIcon={<AddIcon />} onClick={() => { setSelectedPattern(null); setPatternModalOpen(true); }}>ひな形を追加</AppButton>
                    )}
                </>} />
                {canUseOrgWideTabs && <Tabs value={activeTab} onChange={handleTabChange} variant="scrollable" allowScrollButtonsMobile
                    aria-label="シフトの表示" sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
                    <Tab label="全体カレンダー" value="fullCalendar" id="shift-tab-fullCalendar" aria-controls="shift-panel-fullCalendar" />
                    <Tab label="スタッフ別" value="byStaff" id="shift-tab-byStaff" aria-controls="shift-panel-byStaff" />
                    <Tab label="利用者別" value="byClient" id="shift-tab-byClient" aria-controls="shift-panel-byClient" />
                    <Tab label="基本パターン(ひな形)" value="patterns" id="shift-tab-patterns" aria-controls="shift-panel-patterns" />
                </Tabs>}
                {candidateNotice && !shiftModalOpen && <Alert severity="info" sx={{ mb: 2 }}>{candidateNotice}</Alert>}
                {(isPending || (isFetching && !initialLoading)) && <LinearProgress aria-label="シフトを更新中" sx={{ mb: 1 }} />}

                {canUseOrgWideTabs && (['fullCalendar', 'byStaff', 'byClient', 'patterns'] as const)
                    .filter(tab => tab !== activeTab).map(tab => <Box key={tab} role="tabpanel" id={'shift-panel-' + tab} aria-labelledby={'shift-tab-' + tab} hidden />)}
                <Box sx={{ minWidth: 0 }} {...(canUseOrgWideTabs ? { role: 'tabpanel', id: 'shift-panel-' + activeTab, 'aria-labelledby': 'shift-tab-' + activeTab } : {})}>
                {reviewDates.length>0&&<Alert severity="warning" sx={{mb:2}}>
                    <Typography variant="body2">{targetMonth} の資料には例外・未確認日があります。月展開後に個別予定を確認・調整してください。この確認情報は画面を離れると残りません。再開する場合は元の候補を確認してください。</Typography>
                    {reviewDays.map((r,i)=><Box key={i} sx={{mt:1}}><Typography variant="body2">{clients.find(c=>c.id===r.clientId)?.name??'利用者未確認'}</Typography>{r.exceptions.map(e=><Typography key={e.line} variant="body2">{e.date}：例外 {e.start}〜{e.end}（資料 {e.line}行）／{e.segments.join('；')}</Typography>)}
                    {r.unverifiedDays.length>0&&<Typography variant="body2">未確認日：{r.unverifiedDays.join('、')}</Typography>}</Box>)}
                    <Stack direction="row" useFlexGap flexWrap="wrap">{reviewDates.map(d=><AppButton key={d} variant="text" onClick={()=>openReviewDate(d)}>{d.slice(5)} の予定を確認</AppButton>)}</Stack>
                </Alert>}
                {canUseOrgWideTabs && canCreateShift && month.generationReceipt && <Alert
                    severity={month.generationReceipt.failed||month.generationReceipt.sync==='unconfirmed'?'warning':'info'}
                    onClose={month.dismissGenerationReceipt}>
                    {month.generationReceipt.month} の展開結果：新規 {month.generationReceipt.count}件／更新 {month.generationReceipt.updated}件／手編集保持 {month.generationReceipt.skipped}件／失敗 {month.generationReceipt.failed}件。
                    Google同期：{month.generationReceipt.sync==='pending'?'処理中':month.generationReceipt.sync==='completed'?'事業所の同期処理完了（個別状態はシフトを確認）':'未確認・保留（連携状況を確認してください）'}。
                </Alert>}
                {canUseOrgWideTabs && canCreateShift && month.generationFailures && (
                    <Alert severity="warning" sx={{ mb: 2 }} closeText="閉じる" onClose={month.dismissGenerationFailures}>
                        <Typography variant="subtitle2">
                            一括生成で保存できなかったシフト　{month.generationFailures.count}件
                        </Typography>
                        {month.generationFailures.details.map(({ reason, dates }) => (
                            <Box key={reason} sx={{ mt: 0.5 }}>
                                <Typography variant="body2">{reason}</Typography>
                                <Typography variant="body2">{dates.join('、')}</Typography>
                            </Box>
                        ))}
                    </Alert>
                )}
                <ShiftFetchStatus
                    masterStatus={masterDataStatus}
                    countStatus={unsyncedCountStatus}
                    showCount={canEditShift && currentOrg.effectivePermissions.shifts.edit === 'all'}
                    onRetryMaster={() => void fetchMasterData()}
                    onRetryCount={() => void fetchUnsyncedCount()}
                    shiftListFailure={shiftListFailure}
                    onRetryShiftList={() => void retryShiftList()}
                />
                {awaitingStaff ? (
                    mastersReady && <Alert severity="warning" action={
                        <AppButton variant="text" onClick={() => setSelectedStaffId('all')}>全員を表示</AppButton>
                    }>指定された職員は現在の事業所で確認できません。</Alert>
                ) : initialLoading ? (
                    <Box display="flex" justifyContent="center" alignItems="center" height="100%"><CircularProgress /></Box>
                ) : (
                    <>
                        {unsyncedCountStatus === 'success' && unsyncedCount !== null && unsyncedCount > 0 && canEditShift && currentOrg.effectivePermissions.shifts.edit === 'all' && (
                            <Alert
                                severity="warning"
                                action={
                                    <AppButton
                                        variant="text" intent="warning"
                                        size="small"
                                        onClick={handleRepairFromBanner}
                                        disabled={repairingFromBanner}
                                        startIcon={repairingFromBanner ? <CircularProgress size={14} color="inherit" /> : <BuildIcon />}
                                    >
                                        {repairingFromBanner ? '修復中...' : '同期を修復する'}
                                    </AppButton>
                                }
                                sx={{ mb: 2 }}
                            >
                                Googleカレンダーと同期されていない予定が <strong>{unsyncedCount} 件</strong> あります。前回の自動展開が途中で中断された場合はこちらから同期を再開できます。
                            </Alert>
                        )}

                        {activeTab !== 'patterns' && (
                            <ShiftManageFilters activeTab={activeTab} selectedStaffId={selectedStaffId} selectedClientId={selectedClientId}
                                month={calendarMonth ?? monthOf(new Date())} onMonthChange={value => {
                                    // gotoDate within the same week does not change the range or emit datesSet.
                                    setCalendarMonth(value);
                                    setDetailId('');
                                    calendarRef.current?.getApi().gotoDate(value + '-01');
                                }}
                                search={search} onSearch={value => { setSearch(value); setDetailId(''); }}
                                staffs={staffs} clients={clients} fixedStaff={fixedStaff}
                                onStaffChange={id => { setDetailId(''); setSelectedStaffId(id); }}
                                onClientChange={id => { setDetailId(''); setSelectedClientId(id); }}>
                                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="flex-end" sx={{ ml: 'auto', minWidth: 0, '& > *': { flex: { xs: '1 1 100%', sm: '0 1 auto' } } }}>
                                    {canEditShift && currentOrg.effectivePermissions.shifts.edit === 'all' && (
                                        <AppButton
                                            variant="outlined" intent="secondary"
                                            startIcon={resyncingCal ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
                                            onClick={handleForceResyncCalendar}
                                            disabled={resyncingCal || pdfGenerating}
                                        >
                                            {resyncingCal ? '再同期中...' : 'Googleカレンダー全件再同期'}
                                        </AppButton>
                                    )}
                                    {activeTab === 'byStaff' && selectedStaffId === 'all' && (
                                        <AppButton variant="outlined" intent="secondary" startIcon={<GridOnIcon />} onClick={handleDownloadMatrixPdf} disabled={pdfDisabled || showingWeek}>
                                            {pdfGenerating ? '作成中...' : showingWeek ? '全体マトリックスPDF（月間・リストで出力）' : '全体マトリックスPDF'}
                                        </AppButton>
                                    )}
                                    <AppButton variant="outlined" intent="secondary" startIcon={<PictureAsPdfIcon />} onClick={handleDownloadPdf} disabled={pdfDisabled}>
                                        {pdfGenerating ? '作成中...' : '表示中の形式でPDF出力'}
                                    </AppButton>
                                </Stack>
                            </ShiftManageFilters>
                        )}

                        {canUseOrgWideTabs && (
                            <Box sx={{ display: activeTab === 'patterns' ? 'block' : 'none' }}>
                                <ShiftMonthActions targetMonth={targetMonth} onMonthChange={setTargetMonth}
                                    canGenerate={mastersReady && canCreateShift && currentOrg.effectivePermissions.shifts.create === 'all'}
                                    canClear={canDeleteShift && currentOrg.effectivePermissions.shifts.delete === 'all'}
                                    generating={month.generating} patternCount={patterns.length} onPreview={month.handleCalculatePreview} onClear={month.openClear} />

                                <ShiftPatternTable patterns={patterns} mastersReady={mastersReady} canEditShift={canEditShift} canDeleteShift={canDeleteShift}
                                    onEdit={pattern => { setSelectedPattern(pattern); setPatternModalOpen(true); }} onDelete={handleDeletePattern} />
                            </Box>
                        )}

                        {activeTab !== 'patterns' && (
                            <Box sx={{ containerType: 'inline-size' }}>
                                {byPerson && <Typography variant="body2" color="text.secondary" role="status" mb={1}>
                                    {isFetching ? 'シフトを確認中です' : shiftListFailure ? '予定件数は未確認です' : visibleEvents.length + '件の予定'}
                                </Typography>}
                                <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: 'minmax(0,1fr)',
                                    '@container (min-width: 58rem)': { gridTemplateColumns: detail ? 'minmax(0,2fr) minmax(18rem,1fr)' : undefined } }}>
                                <ShiftCalendarViewer
                                    key={byPerson ? 'person' : 'calendar'}
                                    calendarRef={calendarRef}
                                    events={visibleEvents}
                                    showEventAction={canUseOrgWideTabs}
                                    selectedEventId={byPerson ? detail?.id ?? '' : undefined}
                                    initialDate={focusDay&&focusDay.slice(0,7)===calendarMonth?focusDay:calendarMonth ? `${calendarMonth}-01` : undefined}
                                    initialView={byPerson ? 'listMonth' : 'dayGridMonth'}
                                    headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,listMonth' }}
                                    buttonText={{ listMonth: 'リスト', dayGridMonth: '月間', timeGridWeek: '週間' }}
                                    noEventsText={shiftListFailure ? '取得できませんでした' : isFetching ? '確認中です' : '該当するシフトはありません'}
                                    selectable={mastersReady && activeTab === 'fullCalendar' && canCreateShift}
                                    editable={mastersReady && activeTab === 'fullCalendar' && canEditShift}
                                    onEventDrop={handleEventChange}
                                    onEventResize={handleEventChange}
                                    onDatesSet={handleCalendarDatesSet}
                                    onDateSelect={(info) => {
                                        if (!mastersReady || activeTab !== 'fullCalendar' || !canCreateShift) return;
                                        setSelectedShift({
                                            id: '', client_id: '', title: '', start_at: info.startStr, end_at: info.endStr,
                                            status: 'published', cancel_reason: '', shift_staffs: []
                                        });
                                        setShiftModalOpen(true);
                                    }}
                                    onEventClick={(info) => {
                                        const { shiftData } = info.event.extendedProps;
                                        if (!shiftData || isFetching || shiftListFailure) return;
                                        if (byPerson) {
                                            origin.current = info.el.querySelector<HTMLElement>('button') ?? info.el;
                                            setDetailId(shiftData.id);
                                            return;
                                        }
                                        setSelectedShift(shiftData);
                                        setShiftModalOpen(true);
                                    }}
                                />
                                {detail && <ShiftDetail key={detail.id} shift={detail}
                                    onClose={() => { setDetailId(''); origin.current?.focus(); }}
                                    onOpen={() => { setSelectedShift(detail); setShiftModalOpen(true); }} />}
                                </Box>
                            </Box>
                        )}
                    </>
                )}
                </Box>
            </PageBody>

            <ShiftSyncProgress syncProgress={month.syncProgress ?? syncProgress} />

            <ShiftFormModal
                open={shiftModalOpen}
                onClose={() => setShiftModalOpen(false)}
                onSave={handleSaveShift}
                onToggleCancel={canEditShift ? handleToggleCancel : undefined}
                onDelete={canDeleteShift ? handleDeleteShift : undefined}
                onCreateRecord={handleCreateRecord}
                clients={clients}
                staffs={staffs}
                organizationId={currentOrg.id}
                initialData={selectedShift}
                candidateNotice={selectedShift?.id===shiftIdParam?candidateNotice:undefined}
                canSave={mastersReady && (selectedShift?.id ? canEditShift : canCreateShift)}
            />

            <ShiftPatternModal
                key={selectedPattern?.id ?? 'new_pattern'}
                open={patternModalOpen && mastersReady}
                onClose={() => setPatternModalOpen(false)}
                onSave={handleSavePattern}
                clients={clients}
                staffs={staffs}
                organizationId={currentOrg.id}
                initialData={selectedPattern}
                targetMonth={targetMonth}
                onReviewDays={days=>setPatternReviewDays(old=>[...old,days])}
            />

            <ShiftMonthClearDialog open={month.clearDialogOpen} targetMonth={targetMonth} clearMode={month.clearMode}
                onModeChange={month.setClearMode} onClose={month.closeClear} onConfirm={month.executeClearMonthShifts} />
            <ShiftMonthPreviewDialog key={targetMonth+String(month.previewDialogOpen)} reviewDates={reviewDates} open={month.previewDialogOpen} targetMonth={targetMonth} previewDetails={month.previewDetails} mastersReady={mastersReady}
                onClose={month.closePreview} onConfirm={month.executeGenerate} />
        </PageLayout>
    );
}
