'use client';

import React from 'react';
import { AppButton, DataTable } from '@/components/ui';
import type { ShiftVarianceRow } from '@/utils/statisticsAggregation';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { formatDetailDateTime } from './formatDetailDateTime';

type Props = {
  shiftVarianceRows: ShiftVarianceRow[];
  shiftVarianceTotals: { plannedH: number; actualH: number };
  getRecordHref: (row: ShiftVarianceRow) => string | null;
  getShiftHref: (row: ShiftVarianceRow) => string | null;
  onNavigate: (href: string) => void;
};

function hours(value: number | null, signed = false) {
  return value === null ? '—' : (signed && value >= 0 ? '+' : '') + value.toFixed(1);
}

function dates(row: ShiftVarianceRow) {
  const start = formatDetailDateTime(row.startAt);
  return <Stack>
    <Typography variant="body2">{row.endAt ? start + ' - ' + formatDetailDateTime(row.endAt) : start}</Typography>
    {row.isLegacyReport && <Typography variant="body2" color="text.secondary">大枠記録</Typography>}
    {row.isUnplanned && !row.isLegacyReport && <Typography variant="body2" color="text.secondary">予定なし</Typography>}
    {row.isMonthClipped && <Typography variant="body2" color="text.secondary">月内分</Typography>}
  </Stack>;
}

function staff(row: ShiftVarianceRow) {
  return <Stack>
    <Typography variant="body2">{row.staffNames}</Typography>
    {row.hasStaffMismatch && <Typography variant="body2" color="warning.main">担当不一致　実績 {row.actualStaffNames}</Typography>}
    {row.hasServiceTypeMismatch && <Typography variant="body2" color="warning.main">サービス不一致　実績 {row.actualServiceTypeName}</Typography>}
  </Stack>;
}

export const ShiftVarianceView = React.memo(function ShiftVarianceView({
  shiftVarianceRows, shiftVarianceTotals, getRecordHref, getShiftHref, onNavigate,
}: Props) {
  const { plannedH, actualH } = shiftVarianceTotals;
  function actions(row: ShiftVarianceRow) {
    const recordHref = getRecordHref(row);
    const shiftHref = getShiftHref(row);
    const context = row.clientName + '　' + formatDetailDateTime(row.startAt);
    return <Stack direction="row" gap={0.75} flexWrap="wrap">
      {recordHref ? <AppButton variant="outlined" href={recordHref} aria-description={context} onClick={event => {
        event.stopPropagation();
        if (!row.reportId || event.defaultPrevented || event.button !== 0
          || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate(recordHref);
      }}>{row.reportId ? '実績確認' : '実績作成'}</AppButton> : <Typography variant="body2">実績なし</Typography>}
      {shiftHref && <AppButton variant="text" href={shiftHref} aria-description={context}
        onClick={event => event.stopPropagation()}>シフト確認</AppButton>}
    </Stack>;
  }
  return <Box sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 0, overflowWrap: 'anywhere' }}>
    <Stack direction="row" gap={2} flexWrap="wrap" alignItems="center" mb={2}>
      <Typography component="h2" variant="h6">シフト差異合計</Typography>
      <Typography>予定 {hours(plannedH)}h</Typography>
      <Typography>実績 {hours(actualH)}h</Typography>
      <Typography>差異 {hours(actualH - plannedH, true)}h</Typography>
    </Stack>
    <DataTable rows={shiftVarianceRows} getRowKey={row => row.id} aria-label="シフト差異"
      emptyTitle="データがありません" minWidth={760} mobileBreakpoint="md"
      onRowClick={row => {
        const href = getRecordHref(row);
        if (href) onNavigate(href);
      }} columns={[
        { key: 'date', header: 'シフト日時', render: dates },
        { key: 'client', header: '利用者名', render: row => row.clientName },
        { key: 'staff', header: '担当職員', render: staff },
        { key: 'planned', header: '予定 (h)', align: 'right', render: row => hours(row.plannedH) },
        { key: 'actual', header: '実績 (h)', align: 'right', render: row => hours(row.actualH) },
        { key: 'diff', header: '差異 (h)', align: 'right', render: row => hours(row.diffH, true) },
        { key: 'actions', header: '操作', render: actions },
      ]} mobileCardRender={row => <Stack spacing={1}>
        {dates(row)}
        <Typography>{row.clientName}</Typography>
        {staff(row)}
        <Stack direction="row" gap={1.5} flexWrap="wrap">
          <Typography>予定 (h)　{hours(row.plannedH)}</Typography>
          <Typography>実績 (h)　{hours(row.actualH)}</Typography>
          <Typography>差異 (h)　{hours(row.diffH, true)}</Typography>
        </Stack>
        {actions(row)}
      </Stack>} />
  </Box>;
});
