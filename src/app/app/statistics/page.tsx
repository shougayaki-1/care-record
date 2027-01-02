'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import React, { Suspense, useDeferredValue, useEffect, useState, useMemo, useCallback, useTransition } from 'react';
import { Alert, Box, Typography, CircularProgress, LinearProgress, Tabs, Tab, Stack, IconButton, Tooltip } from '@/components/ui/mui';
import DownloadIcon from '@mui/icons-material/Download';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { monthRange } from '@/features/attendance/work/format';
import { useAttendanceMenu } from '@/features/attendance/AttendanceNavigation';
import { destinations, listLocation } from '@/features/attendance/navigation';
import { useRouter, useSearchParams } from 'next/navigation';

import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { AppButton, MonthField, PageBody, PageHeader, PageLayout, TablePageSkeleton } from '@/components/ui';
import { getStatisticsData } from '@/app/actions/statistics';
import { initialStatisticsSourceData, toStatisticsSource, type StatisticsSourceData } from '@/utils/statisticsSource';
import {
    buildShiftVarianceRows,
    buildStatisticsCsv,
    getJstMonthBounds,
    getStatisticsRowKey,
    summarizeStatisticsRows,
    type AggregatedRow,
    type PremiumComparison,
    type StaffDetailItem,
    type ShiftVarianceRow,
} from '@/utils/statisticsAggregation';
import { useFetchData } from '@/hooks/useFetchData';
import { downloadBlob } from '@/utils/downloadBlob';
import { aggregateStatisticsForDisplay } from '@/utils/overtimeReferenceDisplay';
import { OvertimeReferenceSummary } from '@/components/statistics/OvertimeReferenceValues';
import { PremiumHoursSummary } from '@/components/statistics/PremiumHours';
import { StaffReportView } from '@/components/statistics/StaffReportView';
import { ShiftVarianceView } from '@/components/statistics/ShiftVarianceView';
import { buildRecordPath } from '@/utils/recordNavigation';
import { isSelectableStatisticsMonth, rememberStatisticsRecordReturn, takeStatisticsRecordReturnLocation } from '@/utils/statisticsRecordReturn';



type StatisticsSnapshot = {
    scope: string;
    source: StatisticsSourceData;
};

type McpStatisticsHandoff = { organizationId: string; month: string; tabIndex: 0 | 1 | 2 };

export default function StatisticsPage() {
    return <Suspense fallback={<TablePageSkeleton />}><ScopedStatisticsPage /></Suspense>;
}

function ScopedStatisticsPage() {
    const params = useSearchParams();
    if (!params.has('mcpOrg')) return <StatisticsWorkspace />;
    const organizations = params.getAll('mcpOrg'), months = params.getAll('month'), views = params.getAll('view');
    const view = views[0];
    const valid = organizations.length === 1 && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(organizations[0])
        && months.length === 1 && /^(?:19\d{2}|20\d{2}|2100)-(?:0[1-9]|1[0-2])$/.test(months[0])
        && views.length === 1 && (view === 'staff' || view === 'client' || view === 'variance') && !params.has('recordReturn');
    if (!valid) return <PageLayout><PageBody><Alert severity="warning">集計の対象を確認できません。会話または通常の統計画面から開き直してください。</Alert></PageBody></PageLayout>;
    const handoff: McpStatisticsHandoff = { organizationId: organizations[0], month: months[0], tabIndex: view === 'staff' ? 0 : view === 'client' ? 1 : 2 };
    return <StatisticsWorkspace key={JSON.stringify(handoff)} handoff={handoff} />;
}

function StatisticsWorkspace({ handoff }: { handoff?: McpStatisticsHandoff }) {
    const router = useRouter();
    const { currentOrg, loading: wsLoading, userId, workspaceSelectionPending } = useWorkspace();
    const { showToast } = useToast();
    const attendanceMenu = useAttendanceMenu();

    const [targetMonth, setTargetMonth] = useState<string>(() => {
        if (handoff) return handoff.month;
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit',
        }).formatToParts(new Date());
        const year = parts.find(part => part.type === 'year')!.value;
        const month = parts.find(part => part.type === 'month')!.value;
        return `${year}-${month}`;
    });
    const [tabIndex, setTabIndex] = useState<number>(handoff?.tabIndex ?? 0);
    const [isPending, startTransition] = useTransition();

    const [staffIdentityPreview, setStaffIdentityPreview] = useState(false);
    const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
    const [showSummaryDetails, setShowSummaryDetails] = useState(false);

    const handoffMismatch = Boolean(handoff && currentOrg && currentOrg.id.toLowerCase() !== handoff.organizationId.toLowerCase());
    const organizationId = workspaceSelectionPending || handoffMismatch ? undefined : currentOrg?.id;
    useEffect(() => {
        if (wsLoading || !userId || !organizationId) return;
        const token = new URLSearchParams(window.location.search).get('recordReturn');
        if (!token) return;
        // The receipt exists only in this browser document. Delay consumption
        // until the mounted workspace is settled, including StrictMode remounts.
        const frame = requestAnimationFrame(() => {
            const origin = takeStatisticsRecordReturnLocation({ userId, organizationId }, token);
            if (origin !== null) {
                setTargetMonth(origin.month);
                setTabIndex(origin.tabIndex);
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [organizationId, userId, wsLoading]);
    const selectedMonth = isSelectableStatisticsMonth(targetMonth) ? targetMonth : null;
    const scope = JSON.stringify([userId, organizationId, currentOrg?.role, currentOrg?.effectivePermissions, selectedMonth]);
    const [displayScope, setDisplayScope] = useState(scope);
    if (displayScope !== scope) {
        setDisplayScope(scope);
        setExpandedRows({});
        setShowSummaryDetails(false);
        setStaffIdentityPreview(false);
    }
    const fetchStatisticsData = useCallback(async (): Promise<StatisticsSnapshot | null> => {
        if (!organizationId || selectedMonth === null) return null;

        const { monthStart, monthEnd } = getJstMonthBounds(selectedMonth);
        const dayMs = 24 * 60 * 60 * 1000;
        // Keep the existing one-day padding and inclusive query end.
        const shiftStartRange = new Date(monthStart.getTime() - dayMs).toISOString();
        const shiftEndRange = new Date(monthEnd.getTime() + dayMs - 1).toISOString();

        const data = await readActionResult(getStatisticsData(organizationId, shiftStartRange, shiftEndRange));
        return { scope, source: toStatisticsSource(data) };
    }, [organizationId, scope, selectedMonth]);

    const {
        data: snapshot,
        loading: fetching, error: loadError, refetch: retryStatistics,
    } = useFetchData<StatisticsSnapshot | null>(fetchStatisticsData, null, !wsLoading && Boolean(organizationId) && selectedMonth !== null, (message) => {
        showToast(`データの取得に失敗しました: ${message}`, 'error');
    }, scope);
    // The fetch hook clears state in an effect. Do not consume a result from the
    // previous organization/month in the render before the new effect runs.
    const hasLoadError = selectedMonth !== null && loadError != null;
    const currentSource = selectedMonth !== null && !hasLoadError && snapshot?.scope === scope ? snapshot.source : null;
    const loading = fetching || currentSource === null;
    const { rawShifts, rawReports, premiumTypes, rawShiftsWithLinks, internalWorkRecords, staffIdentityPreviewEnabled } = currentSource ?? initialStatisticsSourceData;
    // The preview only affects the staff aggregate. Its screen visibility
    // follows the tab, but moving between tabs does not change the aggregates.
    const staffIdentityPreviewActive = staffIdentityPreviewEnabled && staffIdentityPreview;
    const showStaffIdentityPreview = tabIndex === 0 && staffIdentityPreviewActive;

    const displayByTab = useMemo(() => aggregateStatisticsForDisplay({
        rawShifts,
        rawReports,
        internalWorkRecords,
        targetMonth: selectedMonth ?? '',
        premiumTypes,
        staffIdentityPreview: staffIdentityPreviewActive,
    }), [rawShifts, rawReports, internalWorkRecords, selectedMonth, premiumTypes, staffIdentityPreviewActive]);

    const display = tabIndex === 0 ? displayByTab.byStaff : displayByTab.byClient;
    const deferredDisplay = useDeferredValue(display);
    const isAggregatedStale = display !== deferredDisplay;
    const visibleAggregatedData = deferredDisplay.data;
    const overtimeReference = tabIndex === 0 && !isAggregatedStale ? deferredDisplay.overtimeReference : null;
    // Wait until the visible rows and current filter/column metadata agree.
    const summaryLoading = loading || isPending || isAggregatedStale;
    const heldPlannedShiftCount = showStaffIdentityPreview && !summaryLoading
        ? visibleAggregatedData.heldPlannedShiftCount ?? 0
        : 0;
    const canExport = tabIndex < 2 && !showStaffIdentityPreview && !summaryLoading
        && visibleAggregatedData.rows.length > 0;

    const shiftVarianceRows = useMemo(() => buildShiftVarianceRows({
        rawShiftsWithLinks,
        rawReports,
        targetMonth: selectedMonth ?? '',
    }), [rawShiftsWithLinks, rawReports, selectedMonth]);

    const unregisteredCount = useMemo(
        () => shiftVarianceRows.filter(row => !row.reportId).length,
        [shiftVarianceRows],
    );

    const aggregatedTotals = useMemo(() => {
        return summarizeStatisticsRows(visibleAggregatedData.rows);
    }, [visibleAggregatedData.rows]);

    const premiumTotals = useMemo(() => {
        if (tabIndex !== 0) return {} as PremiumComparison;
        return premiumTypes.reduce((totals, type) => {
            const total = visibleAggregatedData.rows.reduce((sum, row) => {
                const premium = visibleAggregatedData.premiumComparisonPerStaff[getStatisticsRowKey(row)]?.[type.id] ?? { planned: 0, actual: 0, diff: 0 };
                return {
                    planned: sum.planned + premium.planned,
                    actual: sum.actual + premium.actual,
                    diff: sum.diff + premium.diff,
                };
            }, { planned: 0, actual: 0, diff: 0 });
            totals[type.id] = total;
            return totals;
        }, {} as PremiumComparison);
    }, [visibleAggregatedData.premiumComparisonPerStaff, visibleAggregatedData.rows, premiumTypes, tabIndex]);

    const shiftVarianceTotals = useMemo(() => {
        return shiftVarianceRows.reduce(
            (total, row) => ({
                plannedH: total.plannedH + (row.plannedH ?? 0),
                actualH: total.actualH + (row.actualH ?? 0),
            }),
            { plannedH: 0, actualH: 0 },
        );
    }, [shiftVarianceRows]);

    const getRecordHref = (row: ShiftVarianceRow) => (
        row.reportId
            ? `/app/record/${row.clientId}?reportId=${row.reportId}`
            : row.shiftId
                ? `/app/record/${row.clientId}?shiftId=${row.shiftId}${row.segmentId ? `&segmentId=${row.segmentId}` : ''}`
                : null
    );

    const getShiftHref = (row: ShiftVarianceRow) => (
        row.shiftId
            ? `/app/shifts/manage?shiftId=${row.shiftId}&start=${encodeURIComponent(row.startAt)}&month=${targetMonth}`
            : null
    );

    const navigateStatisticsRecord = (href: string) => {
        const match = /^\/app\/record\/([^/?#]+)\?reportId=([^&#]+)$/.exec(href);
        if (!match || !userId || !organizationId || (tabIndex !== 0 && tabIndex !== 1 && tabIndex !== 2) || loading || selectedMonth === null) {
            router.push(href);
            return;
        }
        const [, clientId, reportId] = match;
        const path = buildRecordPath(clientId, { reportId });
        const draftKey = new URL(path, 'https://care-record.invalid').searchParams.get('draftKey');
        if (!draftKey || !rememberStatisticsRecordReturn({ userId, organizationId, clientId, reportId, draftKey }, selectedMonth, tabIndex)) {
            router.push(href);
            return;
        }
        router.push(path);
    };

    const getDetailRecordHref = (item: StaffDetailItem) => (
        item.reportId && item.clientId
            ? `/app/record/${item.clientId}?reportId=${item.reportId}`
            : item.shiftId && item.clientId
                ? `/app/record/${item.clientId}?shiftId=${item.shiftId}${item.segmentId ? `&segmentId=${encodeURIComponent(item.segmentId)}` : ''}`
                : null
    );

    const getDetailShiftHref = (item: StaffDetailItem) => (
        item.shiftId
            ? `/app/shifts/manage?shiftId=${item.shiftId}&start=${encodeURIComponent(item.startAt)}&month=${targetMonth}`
            : null
    );

    const handleTabChange = useCallback((_: React.SyntheticEvent, value: number) => {
        startTransition(() => {
            setExpandedRows({});
            setShowSummaryDetails(false);
            setTabIndex(value);
        });
    }, [startTransition]);

    const handleTargetMonthChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
        const value = event.target.value;
        startTransition(() => setTargetMonth(value));
    }, [startTransition]);

    const adjacentMonth = (offset: number) => {
        if (selectedMonth === null) return null;
        const month = monthRange(selectedMonth, offset).start.slice(0, 7);
        return isSelectableStatisticsMonth(month) ? month : null;
    };
    // These are display coordinates, never authorization or payroll results.
    // A legacy name aggregate can contain multiple subjects; only the existing
    // resolved identity-preview key may supply an exact employee ID.
    const workLocation = (row?: AggregatedRow) => {
        if (!selectedMonth || !attendanceMenu?.paths.has(destinations.work)) return null;
        const range = monthRange(selectedMonth);
        const params = new URLSearchParams({ ...range, workMode: 'actuals' });
        if (row) {
            // An any-subject grant opens the scoped monthly list, not every
            // individual staff member visible in the separate statistics role.
            if (!attendanceMenu.allStaffAttendance || !showStaffIdentityPreview || row.staffIdentity !== 'resolved' || !row.staffKey?.startsWith('staff:')) return null;
            const staff = row.staffKey.slice('staff:'.length);
            params.set('staff', staff);
            const href = listLocation(destinations.work, params);
            return href && new URLSearchParams(href.split('?')[1]).get('staff') === staff ? href : null;
        }
        return listLocation(destinations.work, params);
    };
    const workHref = tabIndex === 0 && !summaryLoading ? workLocation() : null;
    const previousMonth = adjacentMonth(-1);
    const nextMonth = adjacentMonth(1);
    const handleExportCSV = () => {
        if (!canExport) return;
        const { rows: aggRows, premiumComparisonPerStaff } = visibleAggregatedData;
        const csvContent = buildStatisticsCsv(aggRows, premiumComparisonPerStaff, premiumTypes, tabIndex);
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        downloadBlob(blob, `稼働集計_${targetMonth}_${tabIndex === 0 ? 'スタッフ別' : '利用者別'}.csv`);
    };

    if (loadError != null && needsActionRecovery(loadError)) return <Box p={3}><Alert severity="error" action={<RecoveryLogoutButton />}>{getActionErrorMessage(loadError)}</Alert></Box>;
    if (wsLoading || workspaceSelectionPending || !currentOrg) return <TablePageSkeleton />;
    if (handoffMismatch) return <PageLayout><PageBody><PageHeader title="統計・予実管理" /><Alert severity="warning">MCPで選択した事業所へ切り替えてください。この事業所の集計は取得していません。</Alert></PageBody></PageLayout>;

    return (
        <PageLayout>
            <PageBody maxWidth={false} sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                <PageHeader title="統計・予実管理" />
                <Tabs aria-label="集計の種類" value={tabIndex} onChange={handleTabChange} variant="scrollable"
                    allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
                    <Tab label="スタッフ別" id="statistics-tab-0" aria-controls="statistics-panel-0" />
                    <Tab label="利用者別" id="statistics-tab-1" aria-controls="statistics-panel-1" />
                    <Tab label="シフト差異" id="statistics-tab-2" aria-controls="statistics-panel-2" />
                </Tabs>
                {[0, 1, 2].filter(tab => tab !== tabIndex).map(tab => <Box key={tab} role="tabpanel"
                    id={'statistics-panel-' + tab} aria-labelledby={'statistics-tab-' + tab} hidden />)}
                <Box role="tabpanel" id={'statistics-panel-' + tabIndex} aria-labelledby={'statistics-tab-' + tabIndex} sx={{ minWidth: 0 }}>
                {(isPending || isAggregatedStale) && <LinearProgress sx={{ mb: 2 }} />}
                <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    justifyContent="space-between"
                    alignItems={{ xs: 'stretch', sm: 'center' }}
                    mb={3} spacing={2} useFlexGap
                    flexWrap={{ xs: 'nowrap', sm: 'wrap' }}
                    sx={{ containerType: 'inline-size', '& > button': { flexShrink: 0 } }}
                >
                    <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap">
                        <Stack direction="row" flexWrap="wrap" useFlexGap alignItems="center" gap={0.5} sx={{ maxWidth: '100%', minWidth: 0 }}>
                        <Tooltip title="前月"><span><IconButton aria-label="前月" disabled={!previousMonth}
                            onClick={() => { if (previousMonth) startTransition(() => setTargetMonth(previousMonth)); }}><ChevronLeftIcon /></IconButton></span></Tooltip>
                        <MonthField
                            label="対象月" size="small" value={targetMonth} onChange={handleTargetMonthChange}
                            // Native month names can obscure the year at large text sizes.
                            helperText={selectedMonth && `${selectedMonth.replace('-', '年')}月`}
                            sx={{
                                minWidth: { xs: 0, sm: 200 }, maxWidth: '100%',
                                '& .MuiFormHelperText-root': { display: 'none', '@container (max-width: 13rem)': { display: 'block' } },
                            }}
                        />
                        <Tooltip title="翌月"><span><IconButton aria-label="翌月" disabled={!nextMonth}
                            onClick={() => { if (nextMonth) startTransition(() => setTargetMonth(nextMonth)); }}><ChevronRightIcon /></IconButton></span></Tooltip>
                        </Stack>
                        {!loading && (
                            <Typography variant="body2" color="text.secondary">未登録の実績 {unregisteredCount}件</Typography>
                        )}
                    </Stack>
                    {tabIndex === 0 && staffIdentityPreviewEnabled && !loading && (
                        <AppButton
                            variant="outlined"
                            aria-pressed={showStaffIdentityPreview}
                            onClick={() => {
                                setExpandedRows({});
                                setStaffIdentityPreview(!staffIdentityPreview);
                            }}
                        >
                            職員ID別の試算
                        </AppButton>
                    )}
                    {tabIndex < 2 && !showStaffIdentityPreview && (
                        <AppButton
                            variant="outlined" startIcon={<DownloadIcon />} onClick={handleExportCSV} disabled={!canExport}
                            aria-describedby={selectedMonth === null ? 'statistics-month-required' : hasLoadError ? 'statistics-export-unavailable' : undefined}
                            sx={{
                                bgcolor: 'background.paper', px: { xs: 0.5, sm: 2 },
                                '& .MuiButton-startIcon': { display: { xs: 'none', sm: 'inherit' } },
                            }}
                        >
                            CSVダウンロード
                        </AppButton>
                    )}
                </Stack>

                {showStaffIdentityPreview && (
                    <Alert severity="info" sx={{ mb: 2 }}>
                        閲覧できる職員IDだけで区別します。担当未解決の時間は明細に残し、割増は試算しません。
                        勤怠や給与の確定には使えません。CSVは試算をオフにして従来表示から出力できます。
                    </Alert>
                )}

                {heldPlannedShiftCount > 0 && (
                    <Alert severity="warning" sx={{ mb: 2 }}>
                        予定を確認できないシフトが{heldPlannedShiftCount}件あります。該当する予定・差異・割増は保留です。
                        確認できた予定と実績は引き続き表示します。
                    </Alert>
                )}

                {tabIndex < 2 && !summaryLoading && (
                    <Box component="section" sx={{ py: 2, mb: 2, borderBlock: '1px solid', borderColor: 'divider' }}>
                        <Stack direction="row" alignItems="baseline" gap={1} flexWrap="wrap">
                            <Typography component="h2" variant="subtitle1">{tabIndex === 0 ? '全職員合計' : '全利用者合計'}</Typography>
                            <Typography variant="body2" color="text.secondary">対象月に重なる記録・予定の参考集計（給与・勤怠の確定値ではありません）</Typography>
                        </Stack>
                        <Stack direction="row" gap={2} useFlexGap flexWrap="wrap" alignItems="baseline" my={1}>
                            <Typography variant="h5" component="p">予定 {aggregatedTotals.plannedHours.toFixed(2)}h{heldPlannedShiftCount > 0 && '（確認済み分）'}</Typography>
                            <Typography variant="h5" component="p">実績 {aggregatedTotals.actualHours.toFixed(2)}h</Typography>
                            {heldPlannedShiftCount === 0 && <Typography variant="h5" component="p">
                                差異 {aggregatedTotals.actualHours >= aggregatedTotals.plannedHours ? '+' : ''}{(aggregatedTotals.actualHours - aggregatedTotals.plannedHours).toFixed(2)}h
                            </Typography>}
                        </Stack>
                        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
                            <AppButton variant="text" aria-expanded={showSummaryDetails} aria-controls="statistics-summary-details"
                                onClick={() => setShowSummaryDetails(value => !value)}>
                                {showSummaryDetails ? '合計の内訳を閉じる' : '合計の内訳を確認'}
                            </AppButton>
                            {workHref && <AppButton variant="text" href={workHref}>対象月の正式な勤務実績を確認</AppButton>}
                        </Stack>
                        {showSummaryDetails && <Stack id="statistics-summary-details" spacing={1.5} sx={{ pt: 1 }}>
                            <Stack direction="row" gap={2} useFlexGap flexWrap="wrap">
                                <Typography variant="body2">サービス {aggregatedTotals.serviceHours.toFixed(1)}h</Typography>
                                <Typography variant="body2">移動 {aggregatedTotals.travelHours.toFixed(1)}h</Typography>
                                {tabIndex === 0 && aggregatedTotals.internalHours > 0 && <Typography variant="body2">内勤 {aggregatedTotals.internalHours.toFixed(1)}h</Typography>}
                            </Stack>
                            {tabIndex === 0 && heldPlannedShiftCount === 0 && premiumTypes.length > 0 && (
                                <Stack direction="row" gap={2} flexWrap="wrap">
                                    {premiumTypes.map(type => <PremiumHoursSummary key={type.id} name={type.name}
                                        premium={premiumTotals[type.id] ?? { planned: 0, actual: 0, diff: 0 }}
                                        reference={overtimeReference?.totals.has(type.id) ?? false} />)}
                                </Stack>
                            )}
                            {overtimeReference && heldPlannedShiftCount === 0 && visibleAggregatedData.rows.length > 0 && (
                                <OvertimeReferenceSummary premiumTypes={premiumTypes} totals={overtimeReference.totals} />
                            )}
                        </Stack>}
                    </Box>
                )}

                {selectedMonth === null ? (
                    <Alert severity="info" role="status" id="statistics-month-required">対象月を指定してください。選択するまで集計とCSVは利用できません。</Alert>
                ) : hasLoadError ? (
                    <Alert severity="error" action={
                        <AppButton variant="text" onClick={() => void retryStatistics()}>再試行</AppButton>
                    }>
                        {getActionErrorMessage(loadError)}
                        {tabIndex < 2 && (
                            <Typography component="p" variant="caption" id="statistics-export-unavailable">
                                データを読み込めるまでCSVは出力できません。
                            </Typography>
                        )}
                    </Alert>
                ) : (
                <Box sx={{ minWidth: 0 }}>
                    {(tabIndex < 2 ? summaryLoading : loading) ? <Box display="flex" justifyContent="center" alignItems="center" height={300}><CircularProgress /></Box> : (
                        tabIndex < 2 ? (
                        <StaffReportView
                            key={tabIndex + String(showStaffIdentityPreview)}
                            tabIndex={tabIndex}
                            premiumTypes={premiumTypes}
                            visibleAggregatedData={visibleAggregatedData}
                            overtimeReference={overtimeReference}
                            expandedRows={expandedRows}
                            setExpandedRows={setExpandedRows}
                            getDetailRecordHref={getDetailRecordHref}
                            getDetailShiftHref={getDetailShiftHref}
                            onNavigateRecord={navigateStatisticsRecord}
                            getStaffWorkHref={workLocation}
                        />
                        ) : (
                        <ShiftVarianceView
                            shiftVarianceRows={shiftVarianceRows}
                            shiftVarianceTotals={shiftVarianceTotals}
                            getRecordHref={getRecordHref}
                            getShiftHref={getShiftHref}
                            onNavigate={navigateStatisticsRecord}
                        />
                        )
                    )}
                </Box>
                )}
                </Box>
            </PageBody>
        </PageLayout>
    );
}
