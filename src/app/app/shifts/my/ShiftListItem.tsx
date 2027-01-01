import { AppButton } from '@/components/ui';
import { Box, Typography, Stack } from '@/components/ui/mui';
import type { MyShiftItem } from '@/app/actions/shift';
import { getReportStatusLabel } from '@/utils/reportStatus';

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
    <Typography component="span" variant="body2">{formatDateLabel(shift.start_at)}</Typography>
    <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatTimeRange(shift.start_at, shift.end_at)}</Typography>
    <Typography component="span">{shift.clients?.name ?? '利用者未設定'} 様</Typography>
  </>;
  const schedule = { flex: '1 1 14rem', minWidth: 0, display: 'grid', alignItems: 'center',
    gridTemplateColumns: { xs: '1fr', md: 'repeat(auto-fit, minmax(min(100%, 9rem), 1fr))' }, columnGap: 1, minHeight: 44 };
  return <Box sx={{ py: 1, px: 0.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1,
    overflowWrap: 'anywhere', borderBottom: 1, borderColor: 'divider', '&:hover': { bgcolor: 'background.default' } }}>
    {href && !cancelled ? <Box component="a" href={href} ref={restore} sx={{ ...schedule, color: 'primary.dark',
      '&:hover': { textDecoration: 'underline' }, '&:focus-visible': { outline: '3px solid', outlineOffset: 2 } }}
      onClick={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        onClick();
      }}>
      {details}
    </Box> : <Box tabIndex={-1} ref={restore} sx={{ ...schedule, color: 'text.secondary' }}>{details}</Box>}
    <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap spacing={0.5}>
      <Typography variant="body2">{cancelled ? 'キャンセル' : status ? getReportStatusLabel(status) : '未記録'}</Typography>
      {!cancelled && onViewReports && <AppButton variant="text" onClick={onViewReports}>記録を確認</AppButton>}
    </Stack>
  </Box>;
}
