'use client';

import React, { useId, useState, type Dispatch, type SetStateAction } from 'react';
import { Box, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField } from '@/components/ui';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import type { LaborPremiumType } from '@/utils/laborPremium';
import type { OvertimeReferenceView } from '@/utils/overtimeReferenceDisplay';
import { getStatisticsRowKey, type AggregatedData, type AggregatedRow, type StaffDetailItem } from '@/utils/statisticsAggregation';
import { getReportStatusLabel } from '@/utils/reportStatus';
import { formatDetailDateTime } from './formatDetailDateTime';
import { PremiumHours } from './PremiumHours';
import { OvertimeReferenceValues } from './OvertimeReferenceValues';

type Props = {
  tabIndex: number;
  premiumTypes: LaborPremiumType[];
  visibleAggregatedData: AggregatedData;
  overtimeReference?: OvertimeReferenceView | null;
  expandedRows: Record<string, boolean>;
  setExpandedRows: Dispatch<SetStateAction<Record<string, boolean>>>;
  getDetailRecordHref: (item: StaffDetailItem) => string | null;
  getDetailShiftHref: (item: StaffDetailItem) => string | null;
  onNavigateRecord?: (href: string) => void;
  getStaffWorkHref?: (row: AggregatedRow) => string | null;
};

function Comparison({ row }: { row: AggregatedRow }) {
  const planned = row.staffPlanHeld ? null : row.plannedHours;
  const max = Math.max(planned ?? 0, row.actualHours);
  return <Stack spacing={1} sx={{ maxWidth: '30rem', minWidth: 0 }}>
    {([['予定', planned], ['記録実績', row.actualHours]] as const).map(([label, value]) =>
      <Stack spacing={0.5} key={label}>
        <Stack direction="row" gap={1} justifyContent="space-between" flexWrap="wrap">
          <Typography>{label}</Typography><Typography>{value === null ? '保留' : value.toFixed(2) + 'h'}</Typography>
        </Stack>
        {value !== null && <Box aria-hidden="true" sx={{ height: 8, bgcolor: label === '予定' ? 'grey.600' : 'primary.main',
          width: (max > 0 ? value / max * 100 : 0) + '%' }} />}
      </Stack>)}
  </Stack>;
}

function Details({ items, rowName, getDetailRecordHref, getDetailShiftHref, onNavigateRecord }: {
  items: StaffDetailItem[]; rowName: string;
} & Pick<Props, 'getDetailRecordHref' | 'getDetailShiftHref' | 'onNavigateRecord'>) {
  return <Stack gap={1}>
    {items.map((item, index) => {
      const recordHref = getDetailRecordHref(item);
      const shiftHref = getDetailShiftHref(item);
      const times = formatDetailDateTime(item.startAt) + ' - ' + formatDetailDateTime(item.endAt);
      const ordinal = items.length > 1 ? '（明細 ' + (index + 1) + '）' : '';
      const context = rowName + '、' + item.clientName + '、' + times + ordinal;
      const status = item.status === 'pending' || item.status === 'remanded' ? getReportStatusLabel(item.status) : undefined;
      const action = item.reportId ? '実績確認' : '実績作成';
      return <Stack key={item.id} direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Typography variant="body2">{item.kind === 'planned' ? '予定' : item.kind === 'internal' ? '内勤' : '実績'}</Typography>
        <Box sx={{ flex: '1 1 14rem', minWidth: 0 }}>
          <Typography variant="body2">{item.clientName} {times}
            {item.unresolvedStaffName && <>（記録上の氏名：{item.unresolvedStaffName}）</>}
          </Typography>
          <Typography variant="body2" color="text.secondary">{status}{item.isMonthClipped && '　月内分'}{ordinal}</Typography>
        </Box>
        <Typography variant="body2">{item.hours.toFixed(2)}h</Typography>
        {recordHref && <AppButton variant="outlined" aria-description={status}
          aria-label={action + '：' + context} href={recordHref}
          onClick={event => {
            if (!item.reportId || !onNavigateRecord || event.defaultPrevented || event.button !== 0
              || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onNavigateRecord(recordHref);
          }}>{action}</AppButton>}
        {shiftHref && <AppButton variant="text" aria-label={'シフト確認：' + context} href={shiftHref}>シフト確認</AppButton>}
      </Stack>;
    })}
  </Stack>;
}

export const StaffReportView = React.memo(function StaffReportView({
  tabIndex, premiumTypes, visibleAggregatedData, overtimeReference, expandedRows, setExpandedRows,
  getDetailRecordHref, getDetailShiftHref, onNavigateRecord, getStaffWorkHref,
}: Props) {
  const headingId = useId();
  const [search, setSearch] = useState('');
  const title = tabIndex === 0 ? 'スタッフ別明細' : '利用者別明細';
  const premiums = tabIndex === 0 ? premiumTypes : [];
  const query = search.trim().toLocaleLowerCase('ja-JP');
  const rows = visibleAggregatedData.rows.map(row => {
    const key = getStatisticsRowKey(row);
    const diff = row.actualHours - row.plannedHours;
    const items = visibleAggregatedData.detailItemsPerStaff[key] ?? [];
    const rowName = row.name + (row.sameNameIndex ? '（同名 ' + row.sameNameIndex + '）' : '');
    return { row, rowName, key, diff, items, isExpanded: Boolean(expandedRows[key]) };
  }).filter(item => item.rowName.toLocaleLowerCase('ja-JP').includes(query));
  const columns = 5;

  return <Box sx={{ containerType: 'inline-size', minWidth: 0, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
    <Stack direction="row" gap={1.5} alignItems="center" justifyContent="space-between" flexWrap="wrap" mb={1.5}>
      <Typography component="h2" id={headingId} variant="h6">{title}</Typography>
      <AppTextField type="search" label={tabIndex === 0 ? '職員を検索' : '利用者を検索'} value={search}
        sx={{ width: '18rem', maxWidth: '100%' }} helperText={query ? '一覧を絞り込み中です。合計とCSVは対象月全体です。' : undefined}
        onChange={event => setSearch(event.target.value)} />
    </Stack>
    <TableContainer role="region" aria-labelledby={headingId} tabIndex={0}
      sx={{ minWidth: 0, overflowX: 'auto', '&:focus-visible': { outlineOffset: -3 } }}>
      <Table aria-labelledby={headingId} sx={{
        '& td, & th': { whiteSpace: 'normal', overflowWrap: 'anywhere' },
        '& th': { minWidth: '4.75rem' }, '& th:first-of-type': { minWidth: '9rem' },
        '@container (max-width: 38rem)': {
          display: 'block', '& thead': { position: 'absolute', width: '1px', height: '1px', clipPath: 'inset(50%)', overflow: 'hidden' },
          '& tbody, & tr, & td': { display: 'block' },
          '& tr': { py: 1, borderBlockEnd: 1, borderColor: 'divider' },
          '& td': { minHeight: 'unset', height: 'auto', border: 0, px: 1, py: 0.5 },
          '& td[data-label]': { display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'space-between' },
          '& td[data-label]::before': { content: 'attr(data-label)', color: 'text.secondary' },
        },
      }}>
        <TableHead><TableRow>
          <TableCell>{tabIndex === 0 ? '職員' : '利用者'}</TableCell>
          <TableCell align="right">予定 (h)</TableCell>
          <TableCell align="right">記録実績 (h)</TableCell>
          <TableCell align="right">差異 (h)</TableCell>
          <TableCell>状態</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {!rows.length && <TableRow><TableCell colSpan={columns} align="center" sx={{ py: 5, color: 'text.secondary' }}>
            {query ? '検索に一致する対象がありません' : 'データがありません'}
          </TableCell></TableRow>}
          {rows.map(({ row, rowName, key, diff, items, isExpanded }, index) => {
            const detailId = headingId + '-detail-' + index;
            const triggerId = detailId + '-trigger';
            const workHref = tabIndex === 0 ? getStaffWorkHref?.(row) : null;
            return <React.Fragment key={key}>
              <TableRow hover selected={isExpanded}>
                <TableCell>
                  <AppButton variant="text" id={triggerId} sx={{ px: 0.5, textAlign: 'left', maxWidth: '100%' }}
                    endIcon={isExpanded ? <KeyboardArrowDownIcon /> : <KeyboardArrowRightIcon />}
                    aria-controls={detailId} aria-expanded={isExpanded}
                    aria-label={'予実詳細を' + (isExpanded ? '閉じる：' : '開く：') + rowName}
                    onClick={() => setExpandedRows(previous => ({ ...previous, [key]: !previous[key] }))}>{rowName}</AppButton>
                </TableCell>
                <TableCell data-label="予定 (h)" align="right">{row.staffPlanHeld ? '保留' : row.plannedHours.toFixed(2)}</TableCell>
                <TableCell data-label="記録実績 (h)" align="right">{row.actualHours.toFixed(2)}</TableCell>
                <TableCell data-label="差異 (h)" align="right">{row.staffPlanHeld ? '—' : (diff > 0 ? '+' : '') + diff.toFixed(2)}</TableCell>
                <TableCell data-label="状態">
                  <Stack>
                    {row.statusCounts.pending > 0 && <Typography variant="body2">{getReportStatusLabel('pending')}あり {row.statusCounts.pending}</Typography>}
                    {row.statusCounts.remanded > 0 && <Typography variant="body2">{getReportStatusLabel('remanded')}あり {row.statusCounts.remanded}</Typography>}
                    {row.statusCounts.pending === 0 && row.statusCounts.remanded === 0 && '—'}
                  </Stack>
                </TableCell>
              </TableRow>
              {isExpanded && <TableRow><TableCell colSpan={columns} sx={{ py: 2 }}>
                <Stack component="section" id={detailId} aria-label={'予実の内訳：' + rowName} spacing={1.5} sx={{ minWidth: 0 }}>
                  <Comparison row={row} />
                  <Stack direction="row" flexWrap="wrap" gap={1.5}>
                    <Typography variant="body2">サービス {row.serviceHours.toFixed(1)}h</Typography>
                    <Typography variant="body2">移動 {row.travelHours.toFixed(1)}h</Typography>
                    {tabIndex === 0 && row.internalHours > 0 && <Typography variant="body2">内勤 {row.internalHours.toFixed(1)}h</Typography>}
                  </Stack>
                  {workHref && <Box><AppButton variant="text" href={workHref}>この職員の正式な勤務実績を確認</AppButton></Box>}
                  {items.length > 0 && <>
                    <Typography component="h3" variant="subtitle2">予定と記録の明細</Typography>
                    <Details items={items} rowName={rowName} getDetailRecordHref={getDetailRecordHref} getDetailShiftHref={getDetailShiftHref} onNavigateRecord={onNavigateRecord} />
                  </>}
                  {premiums.length > 0 && <Stack spacing={1}>
                    <Typography component="h3" variant="subtitle2">割増の参考集計</Typography>
                    <Typography variant="body2" color="text.secondary">日次と週次の参考値は合算できません。従来集計では同じ超過分が重複する場合があります。給与計算には使わないでください。</Typography>
                    {premiums.map(type => {
                      const reference = overtimeReference?.byStaff.get(key)?.get(type.id);
                      const premium = visibleAggregatedData.premiumComparisonPerStaff[key]?.[type.id] ?? { planned: 0, actual: 0, diff: 0 };
                      const label = type.name + (overtimeReference?.totals.has(type.id) ? '（従来集計）' : '');
                      return <Box key={type.id}>
                        <Typography component="h4" variant="body2">{label}</Typography>
                        {row.staffIdentity === 'unresolved' || row.staffPlanHeld ? '—' : <>
                          <PremiumHours premium={premium} />
                          {reference && <OvertimeReferenceValues values={reference} />}
                        </>}
                      </Box>;
                    })}
                  </Stack>}
                  <Box><AppButton variant="text" onClick={event => {
                    const owner = event.currentTarget.ownerDocument;
                    setExpandedRows(previous => ({ ...previous, [key]: false }));
                    owner.getElementById(triggerId)?.focus();
                  }}>詳細を閉じる</AppButton></Box>
                </Stack>
              </TableCell></TableRow>}
            </React.Fragment>;
          })}
        </TableBody>
      </Table>
    </TableContainer>
  </Box>;
});
