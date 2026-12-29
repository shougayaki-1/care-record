import { Box, Typography, Stack, Paper, Chip, Tooltip, IconButton } from '@/components/ui/mui';
import type { MyShiftItem } from '@/app/actions/shift';
import EditNoteIcon from '@mui/icons-material/EditNote';
import ArticleIcon from '@mui/icons-material/Article';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import { getReportStatusChipColor, getReportStatusLabel } from '@/utils/reportStatus';

export function formatDateLabel(startAt: string): string {
  const d = new Date(startAt);
  return d.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
}

function formatTimeRange(startAt: string, endAt: string): string {
  const fmt = (s: string) => {
    const d = new Date(s);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `${fmt(startAt)} 〜 ${fmt(endAt)}`;
}

export function ShiftListItem({ shift, href, onClick, onViewReports, restore }: {
  shift: MyShiftItem;
  href?: string;
  onClick: () => void;
  onViewReports?: () => void;
  restore?: (el: HTMLElement | null) => void;
}) {
  const cancelled = shift.status === 'cancelled';
  const status = shift.report?.status;
  const details = <>
    <Typography variant="body2">{formatDateLabel(shift.start_at)}</Typography>
    <Typography variant="subtitle2" fontWeight="bold">{shift.clients?.name ?? '利用者未設定'} 様</Typography>
    <Typography variant="body2">{formatTimeRange(shift.start_at, shift.end_at)}</Typography>
  </>;
  return <Paper variant="outlined" sx={{ p: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, overflowWrap: 'anywhere' }}>
    {href && !cancelled ? <Box component="a" href={href} ref={restore} sx={{ flex: '1 1 12rem', minWidth: 0, color: 'primary.dark',
      textDecoration: 'underline', '&:focus-visible': { outline: '2px solid', outlineOffset: 2 } }}
      onClick={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        onClick();
      }}>
      {details}
    </Box> : <Box tabIndex={-1} ref={restore} sx={{ flex: '1 1 12rem', minWidth: 0 }}>{details}</Box>}
    <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap spacing={0.5}>
      {cancelled ? <Chip icon={<EventBusyIcon />} label="キャンセル" variant="outlined" /> : status ? (
        <Chip label={getReportStatusLabel(status)} color={getReportStatusChipColor(status)} />
      ) : <Chip label="未記録" variant="outlined" icon={<EditNoteIcon />} />}
      {!cancelled && onViewReports && <Tooltip title="記録を確認">
        <IconButton onClick={onViewReports}><ArticleIcon /></IconButton>
      </Tooltip>}
    </Stack>
  </Paper>;
}
