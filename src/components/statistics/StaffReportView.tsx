'use client';

import React, { useId } from 'react';
import { Button } from '@/components/ui/mui';
import type { Dispatch, SetStateAction } from 'react';
import type { LaborPremiumType } from '@/utils/laborPremium';
import type { OvertimeReferenceView } from '@/utils/overtimeReferenceDisplay';
import { getStatisticsRowKey, type AggregatedData, type StaffDetailItem } from '@/utils/statisticsAggregation';
import { Box, Chip, Collapse, Divider, IconButton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@/components/ui/mui';
import { AppButton } from '@/components/ui';
import EditNoteIcon from '@mui/icons-material/EditNote';
import EventNoteIcon from '@mui/icons-material/EventNote';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import { getReportStatusChipColor, getReportStatusLabel } from '@/utils/reportStatus';
import { formatDetailDateTime } from './formatDetailDateTime';
import { PremiumHours, PremiumHoursChip } from './PremiumHours';
import { OvertimeReferenceValues } from './OvertimeReferenceValues';

function reviewStatus(item: StaffDetailItem) {
  return item.status === 'pending' || item.status === 'remanded' ? getReportStatusLabel(item.status) : undefined;
}

type Props = {
  tabIndex: number;
  premiumTypes: LaborPremiumType[];
  visibleAggregatedData: AggregatedData;
  overtimeReference?: OvertimeReferenceView | null;
  expandedRows: Record<string, boolean>;
  setExpandedRows: Dispatch<SetStateAction<Record<string, boolean>>>;
  getDetailRecordHref: (item: StaffDetailItem) => string | null;
  getDetailShiftHref: (item: StaffDetailItem) => string | null;
};

export const StaffReportView = React.memo(function StaffReportView({ tabIndex, premiumTypes, visibleAggregatedData, overtimeReference, expandedRows, setExpandedRows, getDetailRecordHref, getDetailShiftHref }: Props) {
  const headingId = useId();
  const title = tabIndex === 0 ? 'スタッフ別明細' : '利用者別明細';
  // Both responsive layouts stay mounted; derive the same control state only once.
  const rows = visibleAggregatedData.rows.map((row) => {
    const key = getStatisticsRowKey(row);
    const diff = row.actualHours - row.plannedHours;
    const premiumDiff = !row.staffPlanHeld && premiumTypes.some(type => Math.abs(visibleAggregatedData.premiumComparisonPerStaff[key]?.[type.id]?.diff ?? 0) >= 1);
    const hasDifference = (!row.staffPlanHeld && Math.abs(diff) >= 0.01) || premiumDiff;
    const outstanding = row.statusCounts.pending > 0 || row.statusCounts.remanded > 0;
    const hasDetails = (visibleAggregatedData.detailItemsPerStaff[key]?.length ?? 0) > 0;
    const canExpand = hasDifference || (hasDetails && (!!row.staffIdentity || outstanding));
    const detailLabel = row.staffIdentity ? '担当明細' : hasDifference ? '差異詳細' : '記録明細';
    const rowName = `${row.name}${row.sameNameIndex ? `（同名 ${row.sameNameIndex}）` : ''}`;
    return { row, rowName, key, diff, canExpand, detailLabel, isExpanded: Boolean(expandedRows[key]), isAlert: !row.staffPlanHeld && (diff < -2 || diff > 2 || premiumDiff) };
  });

  return (
    <>
      <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, bgcolor: 'background.tint', borderBottom: '1px solid', borderColor: 'divider' }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 2 }} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
              <Typography id={headingId} variant="subtitle2" fontWeight="bold">{title}</Typography>
          </Stack>
      </Box>
      <TableContainer role="region" aria-labelledby={headingId} tabIndex={0}
          sx={{ display: { xs: 'none', sm: 'block' }, overflowX: 'auto', minWidth: 0, maxWidth: '100%',
              '&:focus-visible': { outlineOffset: -3 } }}>
          <Table aria-labelledby={headingId}>
              <TableHead sx={{ bgcolor: 'background.tint' }}>
                  <TableRow>
                      <TableCell sx={{ fontWeight: 'bold' }}>{tabIndex === 0 ? 'スタッフ名' : '利用者名'}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 'bold' }}>予定時間 (h)</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 'bold' }}>実績時間 (h)</TableCell>
                      <TableCell sx={{ fontWeight: 'bold' }}>実績内訳</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 'bold' }}>差異 (h)</TableCell>
                      <TableCell sx={{ fontWeight: 'bold' }}>状態</TableCell>
                      {tabIndex === 0 && premiumTypes.map(t => (
                          <TableCell key={t.id} align="right" sx={{ fontWeight: 'bold' }}>
                              {t.name}{overtimeReference?.totals.has(t.id) && '（従来集計）'}
                          </TableCell>
                      ))}
                  </TableRow>
              </TableHead>
              <TableBody>
                  {rows.length === 0 ? <TableRow><TableCell colSpan={6 + (tabIndex === 0 ? premiumTypes.length : 0)} align="center" sx={{ py: 5, color: 'text.secondary' }}>データがありません</TableCell></TableRow> : (
                      rows.map(({ row, rowName, key, diff, canExpand, detailLabel, isExpanded, isAlert }) => {
                          return (
                              <React.Fragment key={key}>
                                  <TableRow hover>
                                      <TableCell sx={{ fontWeight: 'bold' }}>
                                          <Stack direction="row" spacing={0.5} alignItems="center">
                                              <IconButton
                                                  size="small"
                                                  disabled={!canExpand}
                                                  onClick={() => setExpandedRows(prev => ({ ...prev, [key]: !prev[key] }))}
                                                  aria-label={`${detailLabel}を${isExpanded ? '閉じる' : '開く'}：${rowName}`}
                                                  aria-expanded={isExpanded}
                                              >
                                                  {isExpanded ? <KeyboardArrowDownIcon fontSize="small" /> : <KeyboardArrowRightIcon fontSize="small" />}
                                              </IconButton>
                                              <Typography fontWeight="bold">{rowName}</Typography>
                                          </Stack>
                                      </TableCell>
                                      <TableCell align="right">{row.staffPlanHeld ? '保留' : row.plannedHours.toFixed(2)}</TableCell>
                                      <TableCell align="right" sx={{ fontWeight: 'bold', color: 'primary.dark' }}>{row.actualHours.toFixed(2)}</TableCell>
                                      <TableCell>
                                          <Stack direction="row" spacing={0.5} flexWrap="wrap" justifyContent="flex-start">
                                              <Chip size="small" variant="outlined" label={`サービス ${row.serviceHours.toFixed(1)}h`} />
                                              <Chip size="small" variant="outlined" label={`移動 ${row.travelHours.toFixed(1)}h`} />
                                              {tabIndex === 0 && row.internalHours > 0 && <Chip size="small" variant="outlined" label={`内勤 ${row.internalHours.toFixed(1)}h`} />}
                                          </Stack>
                                      </TableCell>
                                      <TableCell align="right" sx={{ color: isAlert ? 'error.main' : 'inherit', fontWeight: isAlert ? 'bold' : 'normal' }}>{row.staffPlanHeld ? '—' : diff > 0 ? `+${diff.toFixed(2)}` : diff.toFixed(2)}</TableCell>
                                      <TableCell>
                                          <Stack direction="row" spacing={0.5} flexWrap="wrap">
                                              {row.statusCounts.pending > 0 && <Chip size="small" color={getReportStatusChipColor('pending')} label={`${getReportStatusLabel('pending')}あり ${row.statusCounts.pending}`} />}
                                              {row.statusCounts.remanded > 0 && <Chip size="small" color={getReportStatusChipColor('remanded')} label={`${getReportStatusLabel('remanded')}あり ${row.statusCounts.remanded}`} />}
                                              {row.statusCounts.pending === 0 && row.statusCounts.remanded === 0 && <Typography variant="caption" color="text.secondary">—</Typography>}
                                          </Stack>
                                      </TableCell>
                                      {tabIndex === 0 && premiumTypes.map(t => {
                                          if (row.staffIdentity === 'unresolved' || row.staffPlanHeld) return <TableCell key={t.id} align="right">—</TableCell>;
                                          const premium = visibleAggregatedData.premiumComparisonPerStaff[key]?.[t.id] ?? { planned: 0, actual: 0, diff: 0 };
                                          const diffHours = premium.diff / 60;
                                          const reference = overtimeReference?.byStaff.get(key)?.get(t.id);
                                          return (
                                              <TableCell key={t.id} align="right" sx={{ color: Math.abs(diffHours) >= 0.1 ? 'error.main' : 'inherit' }}>
                                                  <PremiumHours premium={premium} />
                                                  {reference && <OvertimeReferenceValues values={reference} />}
                                              </TableCell>
                                          );
                                      })}
                                  </TableRow>
                                  <TableRow>
                                      <TableCell colSpan={6 + (tabIndex === 0 ? premiumTypes.length : 0)} sx={{ p: 0, borderBottom: isExpanded ? undefined : 0 }}>
                                          <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                                              <Box sx={{ px: 3, py: 2, bgcolor: 'background.tint' }}>
                                                  <Typography variant="subtitle2" fontWeight="bold" mb={1}>{detailLabel === '差異詳細' ? '差異対象シフト・実績' : detailLabel}</Typography>
                                                  <Stack spacing={1}>
                                                      {(visibleAggregatedData.detailItemsPerStaff[key] ?? []).map((item, detailIndex, details) => {
                                                          const recordHref = getDetailRecordHref(item);
                                                          const shiftHref = getDetailShiftHref(item);
                                                          const detailOrdinal = details.length > 1 ? `（明細 ${detailIndex + 1}）` : '';
                                                          return (
                                                              <Box key={item.id} sx={{ display: 'grid', gridTemplateColumns: '90px minmax(180px, 1fr) 110px minmax(180px, auto)', gap: 1, alignItems: 'center' }}>
                                                                  <Chip size="small" label={item.kind === 'planned' ? '予定' : item.kind === 'internal' ? '内勤' : '実績'} color={item.kind === 'planned' ? 'default' : item.kind === 'internal' ? 'default' : 'primary'} variant={item.kind === 'planned' ? 'outlined' : 'filled'} />
                                                                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                                                                      {reviewStatus(item) && <Typography component="span" fontWeight="bold">{reviewStatus(item)}・</Typography>}
                                                                      {item.clientName} {formatDetailDateTime(item.startAt)} - {formatDetailDateTime(item.endAt)}
                                                                      {item.unresolvedStaffName && <>（記録上の氏名：{item.unresolvedStaffName}）</>}
                                                                      {detailOrdinal && <Typography component="span" variant="caption" color="text.secondary">{detailOrdinal}</Typography>}
                                                                      {item.isMonthClipped && <Chip size="small" label="月内分" variant="outlined" sx={{ ml: 1 }} />}
                                                                  </Typography>
                                                                  <Typography variant="body2" align="right">{item.hours.toFixed(2)}h</Typography>
                                                                  <Stack direction="row" spacing={0.75} justifyContent="flex-end" useFlexGap flexWrap="wrap">
                                                                      {recordHref && (
                                                                          <AppButton size="small" variant={item.reportId ? 'outlined' : 'contained'} startIcon={<EditNoteIcon />} aria-description={reviewStatus(item)} aria-label={`${item.reportId ? '実績確認' : '実績作成'}：${rowName}、${item.clientName}、${formatDetailDateTime(item.startAt)} - ${formatDetailDateTime(item.endAt)}${detailOrdinal}`} href={recordHref} component="a">
                                                                              {item.reportId ? '実績確認' : '実績作成'}
                                                                          </AppButton>
                                                                      )}
                                                                      {shiftHref && (
                                                                          <Button size="small" variant="outlined" color="inherit" startIcon={<EventNoteIcon />} aria-label={`シフト確認：${rowName}、${item.clientName}、${formatDetailDateTime(item.startAt)} - ${formatDetailDateTime(item.endAt)}${detailOrdinal}`} href={shiftHref} component="a">
                                                                              シフト確認
                                                                          </Button>
                                                                      )}
                                                                  </Stack>
                                                              </Box>
                                                          );
                                                      })}
                                                  </Stack>
                                              </Box>
                                          </Collapse>
                                      </TableCell>
                                  </TableRow>
                              </React.Fragment>
                          );
                      })
                  )}
              </TableBody>
          </Table>
      </TableContainer>
      <Stack spacing={1.5} sx={{ display: { xs: 'flex', sm: 'none' }, p: 1.5 }}>
          {rows.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center', color: 'text.secondary' }}>データがありません</Box>
          ) : rows.map(({ row, rowName, key, diff, canExpand, detailLabel, isExpanded, isAlert }) => {
              return (
                  <Box key={key} sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper' }}>
                      <Stack direction="row" alignItems="center" spacing={0.5}>
                          <IconButton
                              size="small"
                              disabled={!canExpand}
                              sx={{ width: 44, height: 44 }}
                              onClick={() => setExpandedRows(prev => ({ ...prev, [key]: !prev[key] }))}
                              aria-label={`${detailLabel}を${isExpanded ? '閉じる' : '開く'}：${rowName}`}
                              aria-expanded={isExpanded}
                          >
                              {isExpanded ? <KeyboardArrowDownIcon fontSize="small" /> : <KeyboardArrowRightIcon fontSize="small" />}
                          </IconButton>
                          <Typography fontWeight="bold" sx={{ overflowWrap: 'anywhere' }}>{rowName}</Typography>
                      </Stack>
                      <Box display="grid" gridTemplateColumns="repeat(3, minmax(0, 1fr))" gap={1} mt={1.5}>
                          <Box>
                              <Typography variant="caption" color="text.secondary">予定</Typography>
                              <Typography fontWeight="bold">{row.staffPlanHeld ? '保留' : `${row.plannedHours.toFixed(2)}h`}</Typography>
                          </Box>
                          <Box>
                              <Typography variant="caption" color="text.secondary">実績</Typography>
                              <Typography fontWeight="bold" color="primary.main">{row.actualHours.toFixed(2)}h</Typography>
                          </Box>
                          <Box>
                              <Typography variant="caption" color="text.secondary">差異</Typography>
                              <Typography fontWeight={isAlert ? 'bold' : 'normal'} color={isAlert ? 'error.main' : 'text.primary'}>
                                  {row.staffPlanHeld ? '—' : `${diff > 0 ? '+' : ''}${diff.toFixed(2)}h`}
                              </Typography>
                          </Box>
                      </Box>
                      <Stack direction="row" gap={1} flexWrap="wrap" mt={1.5}>
                          <Chip size="small" variant="outlined" label={`サービス ${row.serviceHours.toFixed(1)}h`} />
                          <Chip size="small" variant="outlined" label={`移動 ${row.travelHours.toFixed(1)}h`} />
                          {tabIndex === 0 && row.internalHours > 0 && <Chip size="small" variant="outlined" label={`内勤 ${row.internalHours.toFixed(1)}h`} />}
                          {row.statusCounts.pending > 0 && <Chip size="small" color={getReportStatusChipColor('pending')} label={`${getReportStatusLabel('pending')}あり ${row.statusCounts.pending}`} />}
                          {row.statusCounts.remanded > 0 && <Chip size="small" color={getReportStatusChipColor('remanded')} label={`${getReportStatusLabel('remanded')}あり ${row.statusCounts.remanded}`} />}
                      </Stack>
                      {tabIndex === 0 && premiumTypes.length > 0 && (
                          <Stack direction="row" gap={1} flexWrap="wrap" mt={1.5}>
                              {(row.staffIdentity === 'unresolved' || row.staffPlanHeld)
                                ? <Typography variant="caption" color="text.secondary">割増：未確定</Typography>
                                : premiumTypes.map(t => {
                                  const premium = visibleAggregatedData.premiumComparisonPerStaff[key]?.[t.id] ?? { planned: 0, actual: 0, diff: 0 };
                                  const reference = overtimeReference?.byStaff.get(key)?.get(t.id);
                                  const chip = (
                                      <PremiumHoursChip key={t.id} name={t.name} premium={premium}
                                          reference={Boolean(reference)} alertColor="error" />
                                  );
                                  return reference ? (
                                      <Box key={t.id} sx={{ minWidth: 0, maxWidth: '100%' }}>
                                          {chip}
                                          <OvertimeReferenceValues values={reference} />
                                      </Box>
                                  ) : chip;
                              })}
                          </Stack>
                      )}
                      <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                          <Divider sx={{ my: 1.5 }} />
                          <Stack spacing={1}>
                              {(visibleAggregatedData.detailItemsPerStaff[key] ?? []).map((item, detailIndex, details) => {
                                  const recordHref = getDetailRecordHref(item);
                                  const shiftHref = getDetailShiftHref(item);
                                  const detailOrdinal = details.length > 1 ? `（明細 ${detailIndex + 1}）` : '';
                                  return (
                                      <Box key={item.id}>
                                          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                                              <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap">
                                                  <Chip size="small" label={item.kind === 'planned' ? '予定' : item.kind === 'internal' ? '内勤' : '実績'} color={item.kind === 'planned' ? 'default' : item.kind === 'internal' ? 'default' : 'primary'} variant={item.kind === 'planned' ? 'outlined' : 'filled'} />
                                                  {item.isMonthClipped && <Chip size="small" label="月内分" variant="outlined" />}
                                              </Stack>
                                              <Typography variant="body2" fontWeight="bold">{item.hours.toFixed(2)}h</Typography>
                                          </Stack>
                                          <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                                              {reviewStatus(item) && <Typography component="span" fontWeight="bold">{reviewStatus(item)}・</Typography>}
                                              {item.clientName} {formatDetailDateTime(item.startAt)} - {formatDetailDateTime(item.endAt)}
                                              {item.unresolvedStaffName && <>（記録上の氏名：{item.unresolvedStaffName}）</>}
                                              {detailOrdinal && <Typography component="span" variant="caption" color="text.secondary">{detailOrdinal}</Typography>}
                                          </Typography>
                                          {(recordHref || shiftHref) && (
                                              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" mt={1}>
                                                  {recordHref && (
                                                      <AppButton size="small" variant={item.reportId ? 'outlined' : 'contained'} startIcon={<EditNoteIcon />} aria-description={reviewStatus(item)} aria-label={`${item.reportId ? '実績確認' : '実績作成'}：${rowName}、${item.clientName}、${formatDetailDateTime(item.startAt)} - ${formatDetailDateTime(item.endAt)}${detailOrdinal}`} href={recordHref} component="a">
                                                          {item.reportId ? '実績確認' : '実績作成'}
                                                      </AppButton>
                                                  )}
                                                  {shiftHref && (
                                                      <Button size="small" variant="outlined" color="inherit" startIcon={<EventNoteIcon />} aria-label={`シフト確認：${rowName}、${item.clientName}、${formatDetailDateTime(item.startAt)} - ${formatDetailDateTime(item.endAt)}${detailOrdinal}`} href={shiftHref} component="a">
                                                          シフト確認
                                                      </Button>
                                                  )}
                                              </Stack>
                                          )}
                                      </Box>
                                  );
                              })}
                          </Stack>
                      </Collapse>
                  </Box>
              );
          })}
      </Stack>
    </>
  );
});
