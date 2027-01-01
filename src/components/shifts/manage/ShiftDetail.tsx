import { AppButton } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { ShiftListItem } from '@/features/shifts/types';
import { getReportStatusLabel } from '@/utils/reportStatus';

function focusDetail(node: HTMLElement | null) {
    node?.focus();
}

function when(value: string) {
    return new Date(value).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

export function ShiftDetail({ shift, onOpen, onClose }: {
    shift: ShiftListItem;
    onOpen: () => void;
    onClose: () => void;
}) {
    const fields = [
        ['利用者', shift.clients?.name ?? '利用者未設定'],
        ['担当職員', shift.shift_staffs.map(s => s.staffs?.name ?? '担当者名不明').join('、') || '未割り当て'],
        ['時間帯', when(shift.start_at) + ' 〜 ' + when(shift.end_at)],
        ['区分', shift.status === 'cancelled' ? 'キャンセル' : '予定'],
        ['提供記録', shift.report_statuses?.map(r => (r.is_primary ? '主記録 ' : '') +
            getReportStatusLabel(r.status ?? '', '記録あり')).join('、') || '未作成'],
    ];
    return <Stack spacing={1.5} component="section" tabIndex={-1} aria-label="予定の詳細"
        ref={focusDetail}
        onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
        sx={{ minWidth: 0, overflowWrap: 'anywhere', pt: 1.5, borderTop: 1, borderColor: 'divider',
            '@container (min-width: 58rem)': { pt: 0, pl: 2, borderTop: 0, borderLeft: 1, borderColor: 'divider' } }}>
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
            <Typography variant="h6" component="h2">予定の詳細</Typography>
            <AppButton variant="text" onClick={onClose}>一覧に戻る</AppButton>
        </Stack>
        <Box component="dl" sx={{ m: 0, '& dd': { m: 0, mb: 1 } }}>
            {fields.map(([label, value]) => <Box key={label}>
                <Typography component="dt" color="text.secondary" variant="body2">{label}</Typography>
                <Typography component="dd">{value}</Typography>
            </Box>)}
        </Box>
        <AppButton variant="outlined" onClick={onOpen}>シフトを開く</AppButton>
    </Stack>;
}
