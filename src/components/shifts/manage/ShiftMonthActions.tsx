import { Box, Typography, Stack, CircularProgress } from '@/components/ui/mui';
import { AppButton, MonthField } from '@/components/ui';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import DeleteIcon from '@mui/icons-material/Delete';

type Props = {
    targetMonth: string; onMonthChange: (month: string) => void;
    canGenerate: boolean; canClear: boolean; generating: boolean; patternCount: number;
    onPreview: () => void; onClear: () => void;
};
export function ShiftMonthActions({ targetMonth, onMonthChange, canGenerate, canClear, generating, patternCount, onPreview, onClear }: Props) {
    const validMonth = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(targetMonth);
    const unavailable = !validMonth || generating || patternCount === 0;
    return (
        <Stack component="section" aria-label="ひな形の月次操作" spacing={1.5}
            sx={{ p: 2, mb: 3, bgcolor: 'background.tint', borderTop: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap"
                alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                <Box inert={generating} sx={{ minWidth: 0, maxWidth: '100%' }}>
                    <MonthField label="対象月" size="small" value={targetMonth} disabled={generating}
                        error={!validMonth} helperText={!validMonth ? '対象月を選択してください。' : undefined}
                        slotProps={{ inputLabel: { sx: { '&.Mui-error': { color: 'error.dark' } } } }}
                        onChange={e => onMonthChange(e.target.value)}
                        sx={{ width: { xs: '100%', sm: 220 }, maxWidth: '100%' }} />
                </Box>
                <AppButton variant="contained" startIcon={<PlayArrowIcon />} onClick={onPreview}
                    disabled={!canGenerate || unavailable} sx={{ minHeight: 44, boxShadow: 'none' }}>
                    一括自動展開をプレビュー
                </AppButton>
                <AppButton variant="outlined" intent="danger" startIcon={<DeleteIcon />} onClick={onClear}
                    disabled={!canClear || unavailable} sx={{ minHeight: 44, ml: { sm: 'auto' } }}>
                    一括消去の範囲を選ぶ
                </AppButton>
            </Stack>
            {generating ? (
                <Stack direction="row" spacing={1} alignItems="center" role="status">
                    <CircularProgress aria-label="月次処理中" size={16} color="inherit" />
                    <Typography variant="body2">{targetMonth} の月次処理中です。</Typography>
                </Stack>
            ) : (
                <Typography variant="body2" color="text.secondary">
                    {patternCount === 0
                        ? '一括操作に使えるひな形がありません。'
                        : '対象月のシフトは、プレビューで展開を確定するか、消去範囲を選んで実行するまで変更されません。'}
                </Typography>
            )}
        </Stack>
    );
}
