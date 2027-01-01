import {
  CircularProgress,
  Box,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  type TableContainerProps,
  type TableRowProps,
} from '@mui/material';
import { useTheme, type Breakpoint } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import type { MouseEvent, ReactNode } from 'react';
import { EmptyState } from './Layout';

export interface DataTableColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  align?: 'left' | 'center' | 'right';
}

export interface DataTableProps<T> extends Omit<TableContainerProps, 'children'> {
  rows: readonly T[];
  columns: readonly DataTableColumn<T>[];
  getRowKey: (row: T) => string | number;
  emptyTitle?: string;
  getRowSx?: (row: T) => TableRowProps['sx'];
  loading?: boolean;
  /** Pointer shortcut only. Include a named button or link in both row renderers. */
  onRowClick?: (row: T) => void;
  isRowSelected?: (row: T) => boolean;
  emptyDescription?: ReactNode;
  minWidth?: number;
  mobileCardRender?: (row: T) => ReactNode;
  mobileBreakpoint?: Breakpoint;
}

export function DataTable<T>({
  rows,
  columns,
  getRowKey,
  emptyTitle,
  emptyDescription,
  getRowSx,
  loading = false,
  onRowClick,
  isRowSelected,
  minWidth = 640,
  mobileCardRender,
  mobileBreakpoint = 'sm',
  sx,
  ...props
}: DataTableProps<T>) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down(mobileBreakpoint));

  function clickRow(event: MouseEvent, row: T) {
    if (event.defaultPrevented || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
    if (!event.target.closest('button,a,input,select,textarea,label,[role="button"],[role="link"]')) onRowClick?.(row);
  }

  const label = props['aria-label'] ?? 'データ一覧';
  if (mobileCardRender && isMobile) {
    return (
      <Box aria-busy={loading || undefined}
        sx={[
          { borderTop: 1, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        {loading && <Box role="status" aria-label="読み込み中" sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={28} aria-label="データを読み込み中" /></Box>}
        {!loading && rows.length > 0 && (
          <Stack role="list" aria-label={label}
            sx={{ '& > * + *': { borderTop: 1, borderColor: 'divider' } }}>
            {rows.map((row) => (
              <Box key={getRowKey(row)} role="listitem" aria-current={isRowSelected?.(row) || undefined}
                onClick={onRowClick ? event => clickRow(event, row) : undefined}
                sx={{ cursor: onRowClick ? 'pointer' : undefined, p: 1.5, overflowWrap: 'anywhere',
                  '&[aria-current]': { bgcolor: 'background.tint', borderLeft: 3, borderColor: 'primary.main' } }}>
                {mobileCardRender(row)}
              </Box>
            ))}
          </Stack>
        )}
        {!loading && rows.length === 0 && <EmptyState title={emptyTitle} description={emptyDescription} />}
      </Box>
    );
  }

  return (
    <TableContainer
      tabIndex={0}
      aria-label={label}
      aria-busy={loading || undefined}
      sx={[
        {
          overflowX: 'auto',
          borderTop: 1,
          borderBottom: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
      {...props}
    >
      <Table aria-label={label} sx={{ minWidth }}>
        <TableHead><TableRow>{columns.map((column) => <TableCell key={column.key} scope="col" align={column.align}>{column.header}</TableCell>)}</TableRow></TableHead>
        <TableBody>
          {loading && <TableRow><TableCell colSpan={columns.length}><Box role="status" aria-label="読み込み中" sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={28} aria-label="データを読み込み中" /></Box></TableCell></TableRow>}
          {!loading && rows.map((row) => {
            const style = getRowSx?.(row);
            const selected = isRowSelected?.(row);
            return <TableRow hover key={getRowKey(row)} aria-current={selected || undefined} selected={selected}
              onClick={onRowClick ? event => clickRow(event, row) : undefined}
              sx={[{ cursor: onRowClick ? 'pointer' : undefined }, ...(Array.isArray(style) ? style : [style])]}>
              {columns.map((column) => <TableCell key={column.key} align={column.align}>{column.render(row)}</TableCell>)}
            </TableRow>;
          })}
          {!loading && rows.length === 0 && <TableRow><TableCell colSpan={columns.length}><EmptyState title={emptyTitle} description={emptyDescription} /></TableCell></TableRow>}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
