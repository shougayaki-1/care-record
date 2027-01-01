'use client';

import React, { useId, useState, type Dispatch, type SetStateAction } from 'react';
import { Box, IconButton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography } from '@/components/ui/mui';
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
};

function Comparison({ row, name, id }: { row: AggregatedRow; name: string; id: string }) {
  const planned = row.staffPlanHeld ? null : row.plannedHours;
  const max = Math.max(planned ?? 0, row.actualHours);
  return <Stack component="section" id={id} tabIndex={-1} aria-label="予実の内訳" aria-live="polite" spacing={1.5}
    sx={{ minWidth: 0, overflowWrap: 'anywhere', pt: 1, borderTop: 1, borderColor: 'divider',
      '@container (min-width: 62rem)': { pt: 0, pl: 2, borderTop: 0, borderLeft: 1, borderColor: 'divider' } }}>
    <Typography component="h3" variant="subtitle1">予実の内訳　{name}</Typography>
    {([['予定', planned], ['実績', row.actualHours]] as const).map(([label, value]) =>
      <Stack spacing={0.5} key={label}>
        <Stack direction="row" gap={1} justifyContent="space-between" flexWrap="wrap">
          <Typography>{label}</Typography><Typography>{value === null ? '保留' : value.toFixed(2) + 'h'}</Typography>
        </Stack>
        {value !== null && <Box aria-hidden="true" sx={{ height: 10, bgcolor: label === '予定' ? 'grey.600' : 'primary.main',
          width: (max > 0 ? value / max * 100 : 0) + '%' }} />}
      </Stack>)}
    <Typography variant="body2" color="text.secondary">予定と記録から集計した参考値です。勤怠の確定や給与計算には使用しません。</Typography>
    <AppButton variant="text" onClick={event => event.currentTarget.ownerDocument.getElementById(id + '-selected')?.focus()}>選択した行へ戻る</AppButton>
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
  tabIndex, premiumTypes, visibleAggregatedData, overtimeReference, expandedRows, setExpandedRows, getDetailRecordHref, getDetailShiftHref, onNavigateRecord,
}: Props) {
  const headingId = useId();
  const comparisonId = useId();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string>();
  const title = tabIndex === 0 ? 'スタッフ別明細' : '利用者別明細';
  const premiums = tabIndex === 0 ? premiumTypes : [];
  const query = search.trim().toLocaleLowerCase('ja-JP');
  const rows = visibleAggregatedData.rows.map(row => {
    const key = getStatisticsRowKey(row);
    const diff = row.actualHours - row.plannedHours;
    const premiumDiff = premiums.some(type => Math.abs(visibleAggregatedData.premiumComparisonPerStaff[key]?.[type.id]?.diff ?? 0) >= 1);
    const hasDifference = !row.staffPlanHeld && (Math.abs(diff) >= 0.01 || premiumDiff);
    const outstanding = row.statusCounts.pending > 0 || row.statusCounts.remanded > 0;
    const items = visibleAggregatedData.detailItemsPerStaff[key] ?? [];
    const canExpand = hasDifference || (items.length > 0 && (!!row.staffIdentity || outstanding));
    const detailLabel = row.staffIdentity ? '担当明細' : hasDifference ? '差異詳細' : '記録明細';
    const rowName = row.name + (row.sameNameIndex ? '（同名 ' + row.sameNameIndex + '）' : '');
    return { row, rowName, key, diff, items, canExpand, detailLabel, isExpanded: Boolean(expandedRows[key]) };
  }).filter(item => item.rowName.toLocaleLowerCase('ja-JP').includes(query));
  const current = selected === undefined ? rows[0] : rows.find(item => item.key === selected);
  const columns = 6 + premiums.length;

  return <Box sx={{ containerType: 'inline-size', minWidth: 0, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
    <Stack direction="row" gap={1.5} alignItems="center" justifyContent="space-between" flexWrap="wrap" mb={1.5}>
      <Typography component="h2" id={headingId} variant="h6">{title}</Typography>
      <AppTextField type="search" label={tabIndex === 0 ? '職員を検索' : '利用者を検索'} value={search}
        sx={{ width: '18rem', maxWidth: '100%' }} helperText={query ? '一覧を絞り込み中です。合計とCSVは対象月全体です。' : undefined}
        onChange={event => { setSearch(event.target.value); setSelected(undefined); }} />
    </Stack>
    <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: 'minmax(0, 1fr)',
      ...(current && { '@container (min-width: 62rem)': { gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' } }) }}>
      <TableContainer role="region" aria-labelledby={headingId} tabIndex={0}
        sx={{ minWidth: 0, overflowX: 'auto', '&:focus-visible': { outlineOffset: -3 } }}>
        <Table aria-labelledby={headingId} sx={{
          '& td, & th': { whiteSpace: 'normal', overflowWrap: 'anywhere' },
          '& th': { minWidth: '4.75rem' }, '& th:first-of-type': { minWidth: '9rem' },
          '& th[data-wide]': { minWidth: '8rem' },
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
            <TableCell align="right">実績 (h)</TableCell>
            <TableCell align="right">差異 (h)</TableCell>
            <TableCell data-wide>実績内訳</TableCell>
            <TableCell>状態</TableCell>
            {premiums.map(type => <TableCell key={type.id} data-wide align="right">
              {type.name}{overtimeReference?.totals.has(type.id) && '（従来集計）'}
            </TableCell>)}
          </TableRow></TableHead>
          <TableBody>
            {!rows.length && <TableRow><TableCell colSpan={columns} align="center" sx={{ py: 5, color: 'text.secondary' }}>
              {query ? '検索に一致する対象がありません' : 'データがありません'}
            </TableCell></TableRow>}
            {rows.map(({ row, rowName, key, diff, items, canExpand, detailLabel, isExpanded }) => (
              <React.Fragment key={key}>
                <TableRow hover selected={current?.key === key}>
                  <TableCell>
                    <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap">
                      <Tooltip title={detailLabel + (isExpanded ? 'を閉じる' : 'を開く')}><span><IconButton size="small" disabled={!canExpand}
                        onClick={() => {
                          setSelected(key);
                          setExpandedRows(previous => ({ ...previous, [key]: !previous[key] }));
                        }}
                        aria-label={detailLabel + (isExpanded ? 'を閉じる：' : 'を開く：') + rowName} aria-expanded={isExpanded}>
                        {isExpanded ? <KeyboardArrowDownIcon fontSize="small" /> : <KeyboardArrowRightIcon fontSize="small" />}
                      </IconButton></span></Tooltip>
                      <AppButton variant="text" sx={{ px: 0.5 }} aria-controls={comparisonId}
                        id={current?.key === key ? comparisonId + '-selected' : undefined}
                        onClick={event => {
                          const owner = event.currentTarget.ownerDocument;
                          setSelected(key);
                          requestAnimationFrame(() => owner.getElementById(comparisonId)?.focus());
                        }}
                        aria-label={rowName + 'の予実を比較'} aria-pressed={current?.key === key}>{rowName}</AppButton>
                    </Stack>
                  </TableCell>
                  <TableCell data-label="予定 (h)" align="right">{row.staffPlanHeld ? '保留' : row.plannedHours.toFixed(2)}</TableCell>
                  <TableCell data-label="実績 (h)" align="right">{row.actualHours.toFixed(2)}</TableCell>
                  <TableCell data-label="差異 (h)" align="right">{row.staffPlanHeld ? '—' : (diff > 0 ? '+' : '') + diff.toFixed(2)}</TableCell>
                  <TableCell data-label="実績内訳">
                    <Stack>
                      <Typography variant="body2">サービス {row.serviceHours.toFixed(1)}h</Typography>
                      <Typography variant="body2">移動 {row.travelHours.toFixed(1)}h</Typography>
                      {tabIndex === 0 && row.internalHours > 0 && <Typography variant="body2">内勤 {row.internalHours.toFixed(1)}h</Typography>}
                    </Stack>
                  </TableCell>
                  <TableCell data-label="状態">
                    <Stack>
                      {row.statusCounts.pending > 0 && <Typography variant="body2">{getReportStatusLabel('pending')}あり {row.statusCounts.pending}</Typography>}
                      {row.statusCounts.remanded > 0 && <Typography variant="body2">{getReportStatusLabel('remanded')}あり {row.statusCounts.remanded}</Typography>}
                      {row.statusCounts.pending === 0 && row.statusCounts.remanded === 0 && '—'}
                    </Stack>
                  </TableCell>
                  {premiums.map(type => {
                    const reference = overtimeReference?.byStaff.get(key)?.get(type.id);
                    const premium = visibleAggregatedData.premiumComparisonPerStaff[key]?.[type.id] ?? { planned: 0, actual: 0, diff: 0 };
                    const label = type.name + (overtimeReference?.totals.has(type.id) ? '（従来集計）' : '');
                    return <TableCell data-label={label} key={type.id} align="right">
                      {row.staffIdentity === 'unresolved' || row.staffPlanHeld ? '—' : <Stack>
                        <PremiumHours premium={premium} />
                        {reference && <OvertimeReferenceValues values={reference} />}
                      </Stack>}
                    </TableCell>;
                  })}
                </TableRow>
                {isExpanded && <TableRow><TableCell colSpan={columns} sx={{ bgcolor: 'background.tint', py: 1.5 }}>
                  <Typography variant="subtitle2" mb={1}>{detailLabel === '差異詳細' ? '差異対象シフト・実績' : detailLabel}</Typography>
                  <Details items={items} rowName={rowName} getDetailRecordHref={getDetailRecordHref} getDetailShiftHref={getDetailShiftHref} onNavigateRecord={onNavigateRecord} />
                </TableCell></TableRow>}
              </React.Fragment>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {current && <Comparison id={comparisonId} row={current.row} name={current.rowName} />}
    </Box>
  </Box>;
});
