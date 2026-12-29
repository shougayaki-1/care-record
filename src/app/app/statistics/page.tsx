'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import React, { useDeferredValue, useEffect, useState, useMemo, useCallback, useTransition } from 'react';
import { Alert, Box, Typography, Paper, CircularProgress, LinearProgress, Tabs, Tab, Stack, Button, Chip } from '@/components/ui/mui';
import DownloadIcon from '@mui/icons-material/Download';
import AssessmentIcon from '@mui/icons-material/Assessment';
import { useRouter } from 'next/navigation';

import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { AppButton, MonthField, TablePageSkeleton } from '@/components/ui';
import { getStatisticsData } from '@/app/actions/statistics';
import { initialStatisticsSourceData, toStatisticsSource, type StatisticsSourceData } from '@/utils/statisticsSource';
import {
    buildShiftVarianceRows,
    buildStatisticsCsv,
    getJstMonthBounds,
    getStatisticsRowKey,
    summarizeStatisticsRows,
    type PremiumComparison,
    type StaffDetailItem,
    type ShiftVarianceRow,
} from '@/utils/statisticsAggregation';
import { useFetchData } from '@/hooks/useFetchData';
import { downloadBlob } from '@/utils/downloadBlob';
import { aggregateStatisticsForDisplay } from '@/utils/overtimeReferenceDisplay';
import { OvertimeReferenceSummary } from '@/components/statistics/OvertimeReferenceValues';
import { PremiumHoursChip } from '@/components/statistics/PremiumHours';
import { StaffReportView } from '@/components/statistics/StaffReportView';
import { ShiftVarianceView } from '@/components/statistics/ShiftVarianceView';
import { buildRecordPath } from '@/utils/recordNavigation';
import { isSelectableStatisticsMonth, rememberStatisticsRecordReturn, takeStatisticsRecordReturn } from '@/utils/statisticsRecordReturn';



type StatisticsSnapshot = {
    scope: string;
    source: StatisticsSourceData;
};

export default function StatisticsPage() {
    const router = useRouter();
    const { currentOrg, loading: wsLoading, userId } = useWorkspace();
    const { showToast } = useToast();

    const [targetMonth, setTargetMonth] = useState<string>(() => {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit',
        }).formatToParts(new Date());
        const year = parts.find(part => part.type === 'year')!.value;
        const month = parts.find(part => part.type === 'month')!.value;
        return `${year}-${month}`;
    });
    const [tabIndex, setTabIndex] = useState(0); 
    const [isPending, startTransition] = useTransition();

    const [staffIdentityPreview, setStaffIdentityPreview] = useState(false);
    const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

    const organizationId = currentOrg?.id;
    useEffect(() => {
        if (wsLoading || !userId || !organizationId) return;
        const token = new URLSearchParams(window.location.search).get('recordReturn');
        if (!token) return;
        // The receipt exists only in this browser document. Delay consumption
        // until the mounted workspace is settled, including StrictMode remounts.
        const frame = requestAnimationFrame(() => {
            const month = takeStatisticsRecordReturn({ userId, organizationId }, token);
            if (month !== null) {
                setTargetMonth(month);
                setTabIndex(2);
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [organizationId, userId, wsLoading]);
    const selectedMonth = isSelectableStatisticsMonth(targetMonth) ? targetMonth : null;
    const scope = `${organizationId ?? ''}:${selectedMonth ?? ''}`;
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

    const navigateVarianceRecord = (href: string) => {
        const match = /^\/app\/record\/([^/?#]+)\?reportId=([^&#]+)$/.exec(href);
        if (!match || !userId || !organizationId || tabIndex !== 2 || loading || selectedMonth === null) {
            router.push(href);
            return;
        }
        const [, clientId, reportId] = match;
        const path = buildRecordPath(clientId, { reportId });
        const draftKey = new URL(path, 'https://care-record.invalid').searchParams.get('draftKey');
        if (!draftKey || !rememberStatisticsRecordReturn({ userId, organizationId, clientId, reportId, draftKey }, selectedMonth)) {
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
        startTransition(() => setTabIndex(value));
    }, [startTransition]);

    const handleTargetMonthChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
        const value = event.target.value;
        startTransition(() => setTargetMonth(value));
    }, [startTransition]);

    const handleExportCSV = () => {
        if (!canExport) return;
        const { rows: aggRows, premiumComparisonPerStaff } = visibleAggregatedData;
        const csvContent = buildStatisticsCsv(aggRows, premiumComparisonPerStaff, premiumTypes, tabIndex);
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        downloadBlob(blob, `稼働集計_${targetMonth}_${tabIndex === 0 ? 'スタッフ別' : '利用者別'}.csv`);
    };

    if (loadError != null && needsActionRecovery(loadError)) return <Box p={3}><Alert severity="error" action={<RecoveryLogoutButton />}>{getActionErrorMessage(loadError)}</Alert></Box>;
    if (wsLoading || !currentOrg) return <TablePageSkeleton />;

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
            <Box sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper', px: { xs: 2, sm: 3 }, pt: 2, flexShrink: 0 }}>
                <Stack direction="row" alignItems="center" spacing={1} mb={1}>
                    <AssessmentIcon color="action" />
                    <Typography variant="h6" fontWeight="bold" color="text.primary">統計・予実管理</Typography>
                </Stack>
                <Tabs value={tabIndex} onChange={handleTabChange} variant="scrollable" allowScrollButtonsMobile>
                    <Tab label="スタッフ別" />
                    <Tab label="利用者別" />
                    <Tab label="シフト差異" />
                </Tabs>
            </Box>

            <Box sx={{ flexGrow: 1, overflowY: 'auto', p: { xs: 2, sm: 3 }, bgcolor: 'background.default' }}>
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
                        <MonthField
                            label="対象月" size="small" value={targetMonth} onChange={handleTargetMonthChange}
                            // Native month names can obscure the year at large text sizes.
                            helperText={selectedMonth && `${selectedMonth.replace('-', '年')}月`}
                            sx={{
                                minWidth: { xs: 0, sm: 200 }, maxWidth: '100%',
                                '& .MuiFormHelperText-root': { display: 'none', '@container (max-width: 13rem)': { display: 'block' } },
                            }}
                        />
                        {!loading && (
                            <Chip
                                size="small"
                                color={unregisteredCount > 0 ? 'warning' : 'default'}
                                variant={unregisteredCount > 0 ? 'filled' : 'outlined'}
                                label={`未登録の実績 ${unregisteredCount}件`}
                            />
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
                    <Paper sx={{ p: { xs: 1.5, sm: 2 }, mb: 2, borderRadius: 2, boxShadow: 'none', border: '1px solid', borderColor: 'divider' }}>
                        <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 2 }} alignItems={{ xs: 'stretch', md: 'center' }} justifyContent="space-between">
                            <Box>
                                <Typography variant="subtitle2" fontWeight="bold">{tabIndex === 0 ? '全職員合計' : '全利用者合計'}</Typography>
                                <Typography variant="caption" color="text.secondary">選択月に重なる時間だけで集計しています</Typography>
                            </Box>
                            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                                <Chip size="small" color="default" variant="outlined" label={`予定 ${aggregatedTotals.plannedHours.toFixed(2)}h${heldPlannedShiftCount > 0 ? '（確認済み分）' : ''}`} />
                                <Chip size="small" color="primary" label={`実績 ${aggregatedTotals.actualHours.toFixed(2)}h`} />
                                {heldPlannedShiftCount === 0 && <Chip
                                    size="small"
                                    color={Math.abs(aggregatedTotals.actualHours - aggregatedTotals.plannedHours) >= 0.01 ? 'warning' : 'default'}
                                    variant="outlined"
                                    label={`差異 ${(aggregatedTotals.actualHours - aggregatedTotals.plannedHours) >= 0 ? '+' : ''}${(aggregatedTotals.actualHours - aggregatedTotals.plannedHours).toFixed(2)}h`}
                                />}
                                <Chip size="small" variant="outlined" label={`サービス ${aggregatedTotals.serviceHours.toFixed(1)}h`} />
                                <Chip size="small" variant="outlined" label={`移動 ${aggregatedTotals.travelHours.toFixed(1)}h`} />
                                {tabIndex === 0 && aggregatedTotals.internalHours > 0 && <Chip size="small" variant="outlined" label={`内勤 ${aggregatedTotals.internalHours.toFixed(1)}h`} />}
                                {tabIndex === 0 && heldPlannedShiftCount === 0 && premiumTypes.map((type) => {
                                    const premium = premiumTotals[type.id] ?? { planned: 0, actual: 0, diff: 0 };
                                    return (
                                        <PremiumHoursChip key={type.id} name={type.name} premium={premium}
                                            reference={overtimeReference?.totals.has(type.id) ?? false} alertColor="warning" />
                                    );
                                })}
                            </Stack>
                        </Stack>
                        {overtimeReference && heldPlannedShiftCount === 0 && visibleAggregatedData.rows.length > 0 && (
                            <OvertimeReferenceSummary premiumTypes={premiumTypes} totals={overtimeReference.totals} />
                        )}
                    </Paper>
                )}

                {selectedMonth === null ? (
                    <Alert severity="info" role="status" id="statistics-month-required">対象月を指定してください。選択するまで集計とCSVは利用できません。</Alert>
                ) : hasLoadError ? (
                    <Alert severity="error" action={
                        <Button color="inherit" size="small" onClick={() => void retryStatistics()} sx={{ whiteSpace: 'nowrap' }}>再試行</Button>
                    }>
                        {getActionErrorMessage(loadError)}
                        {tabIndex < 2 && (
                            <Typography component="p" variant="caption" id="statistics-export-unavailable">
                                データを読み込めるまでCSVは出力できません。
                            </Typography>
                        )}
                    </Alert>
                ) : (
                <Paper sx={{ p: 0, minHeight: 400, borderRadius: 1, overflow: 'hidden', boxShadow: 'none', border: '1px solid', borderColor: 'divider' }}>
                    {(tabIndex < 2 ? summaryLoading : loading) ? <Box display="flex" justifyContent="center" alignItems="center" height={300}><CircularProgress /></Box> : (
                        tabIndex < 2 ? (
                        <StaffReportView
                            tabIndex={tabIndex}
                            premiumTypes={premiumTypes}
                            visibleAggregatedData={visibleAggregatedData}
                            overtimeReference={overtimeReference}
                            expandedRows={expandedRows}
                            setExpandedRows={setExpandedRows}
                            getDetailRecordHref={getDetailRecordHref}
                            getDetailShiftHref={getDetailShiftHref}
                        />
                        ) : (
                        <ShiftVarianceView
                            shiftVarianceRows={shiftVarianceRows}
                            shiftVarianceTotals={shiftVarianceTotals}
                            getRecordHref={getRecordHref}
                            getShiftHref={getShiftHref}
                            onNavigate={navigateVarianceRecord}
                        />
                        )
                    )}
                </Paper>
                )}
            </Box>
        </Box>
    );
}
