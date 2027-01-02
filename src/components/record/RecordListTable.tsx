'use client';

import { AppButton } from '@/components/ui/AppButton';
import { EmptyState } from '@/components/ui/Layout';
import type { ReactNode } from 'react';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import {
  Box, Checkbox, useMediaQuery, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TableSortLabel, Typography,
} from '@/components/ui/mui';
import type { ChipProps } from '@mui/material/Chip';

export type RecordListRow = {
  id: string;
  status: string;
  statusColor: ChipProps['color'];
  start: string;
  end?: string;
  client: string;
  helper: string;
  detail?: ReactNode;
  actions: ReactNode;
  dateWarning?: string;
  muted?: boolean;
};

type Props = {
  rows: RecordListRow[];
  previewId?: string;
  onPreview?: (id: string) => void;
  compactReview?: boolean;
  previewDisabled?: boolean;
  emptyMessage?: string;
  selectedIds?: readonly string[];
  onToggle?: (id: string) => void;
  onSelectAll?: (checked: boolean) => void;
  allSelected?: boolean;
  selectionDisabled?: boolean;
  sort?: { order: 'asc' | 'desc'; active: boolean; onChange: () => void };
};

export function RecordListTable({ rows, previewId, onPreview, emptyMessage = '該当する記録がありません', selectedIds = [], onToggle, onSelectAll, allSelected, selectionDisabled, sort, compactReview = false, previewDisabled = false }: Props) {
  const narrow = useMediaQuery('(max-width: 43.99rem)');
  const compact = compactReview || narrow;
  if (rows.length === 0) return <EmptyState title={emptyMessage} />;
  const selectable = Boolean(onToggle);
  const hasActions = rows.some(row => row.actions != null);
  const date = (row: RecordListRow) => (
    <Box>
      <Typography variant="body2" color={row.dateWarning ? 'error' : 'inherit'} fontWeight={row.dateWarning ? 'bold' : 'normal'}>{row.start}{row.end ? ' 〜' : ''}</Typography>
      {row.end && <Typography variant="body2" color={row.dateWarning ? 'error' : 'text.secondary'} fontWeight={row.dateWarning ? 'bold' : 'normal'}>{row.end}</Typography>}
      {row.dateWarning && (
        <Typography variant="body2" color="error" sx={{ display: 'flex', gap: 0.5, alignItems: 'flex-start' }}>
          <ErrorOutlineIcon fontSize="small" aria-hidden="true" />
          {row.dateWarning}
        </Typography>
      )}
      {row.detail}
    </Box>
  );

  const client = (row: RecordListRow) => onPreview ? (
    <AppButton variant="text" disabled={previewDisabled} onClick={() => onPreview(row.id)} data-record-preview={row.id}
      aria-label={row.client + ' ' + row.start + 'の原本を確認'} aria-description={row.dateWarning} aria-pressed={previewId === row.id}
      endIcon={<ChevronRightIcon aria-hidden="true" />}
      sx={{ textAlign: 'start', justifyContent: 'flex-start', fontSize: '0.875rem', fontWeight: 500, px: 1,
        '&[aria-pressed=true]:not(.Mui-disabled)': { boxShadow: 'none', bgcolor: 'transparent', fontWeight: 600 } }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography component="span" variant="body2" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{row.client}</Typography>
        <Typography component="span" variant="caption" sx={{ display: 'block', color: 'inherit' }}>原本を確認</Typography>
      </Box>
    </AppButton>
  ) : row.client;
  const status = (row: RecordListRow) => (
    <Typography variant="body2" component="span" color={row.statusColor === 'error' ? 'error' : 'text.secondary'}>
      {row.status}
    </Typography>
  );
  const selection = (row: RecordListRow) => selectable && (
    <Checkbox disabled={selectionDisabled} checked={selectedIds.includes(row.id)} onChange={() => onToggle?.(row.id)}
      slotProps={{ input: { 'aria-label': `${row.client}の記録を選択`, 'aria-description': row.dateWarning } }} />
  );
  const all = selectable && onSelectAll && (
    <Checkbox disabled={selectionDisabled} checked={allSelected ?? rows.every(row => selectedIds.includes(row.id))}
      indeterminate={selectedIds.length > 0 && allSelected === false} onChange={event => onSelectAll(event.target.checked)}
      slotProps={{ input: { 'aria-label': 'すべての記録を選択' } }} />
  );
  const sortLabel = sort ? <TableSortLabel active={sort.active} direction={sort.order} onClick={sort.onChange}
    sx={{ minHeight: 36, '@media (any-pointer: coarse), (hover: none)': { minHeight: 44 } }}>
    開始 〜 終了日時
  </TableSortLabel> : '開始 〜 終了日時';
  const rowStyle = (row: RecordListRow) => ({
    opacity: row.muted ? 0.65 : 1, overflowWrap: 'anywhere',
    bgcolor: previewId === row.id ? 'background.tint' : row.dateWarning ? 'background.danger' : 'inherit',
  });

  if (compact) return <>
    {(all || sort) && <Box display="flex" gap={1} alignItems="center" sx={{ borderBottom: 1, borderColor: 'divider' }}>
      {all}{sort && sortLabel}
    </Box>}
    <Stack component="ul" aria-label="記録一覧" sx={{
      listStyle: 'none', m: 0, p: 0, borderBottom: 1, borderColor: 'divider',
      '& > li + li': { borderTop: 1, borderColor: 'divider' },
    }}>
      {rows.map(row => <Box key={row.id} component="li" sx={{ py: 1, ...rowStyle(row) }}>
        <Stack direction="row" gap={1} alignItems="center">
          {selection(row)}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {client(row)}
            <Typography variant="body2" color="text.secondary">{row.helper}</Typography>
          </Box>
          {status(row)}
        </Stack>
        <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" gap={1}>
          {date(row)}
          {row.actions}
        </Stack>
      </Box>)}
    </Stack>
  </>;

  return <TableContainer sx={{ overflowX: 'auto' }}>
    <Table aria-label="記録一覧">
      <TableHead><TableRow>
        {selectable && <TableCell padding="checkbox" aria-label="選択">{all || '選択'}</TableCell>}
        <TableCell>ステータス</TableCell>
        <TableCell sortDirection={sort?.active ? sort.order : false}>{sortLabel}</TableCell>
        <TableCell>利用者</TableCell>
        <TableCell>担当</TableCell>
        {hasActions && <TableCell>操作</TableCell>}
      </TableRow></TableHead>
      <TableBody>
        {rows.map(row => <TableRow key={row.id} hover data-lines="2" selected={previewId === row.id} sx={rowStyle(row)}>
          {selectable && <TableCell padding="checkbox">{selection(row)}</TableCell>}
          <TableCell sx={{ minWidth: '5rem' }}>{status(row)}</TableCell>
          <TableCell sx={{ minWidth: '9.5rem' }}>{date(row)}</TableCell>
          <TableCell sx={{ minWidth: '5rem' }}>{client(row)}</TableCell>
          <TableCell sx={{ minWidth: '4rem' }}>{row.helper}</TableCell>
          {hasActions && <TableCell sx={{ minWidth: '5rem' }}>{row.actions}</TableCell>}
        </TableRow>)}
      </TableBody>
    </Table>
  </TableContainer>;
}
