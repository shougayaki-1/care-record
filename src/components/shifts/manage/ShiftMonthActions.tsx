import { Box, Typography, Stack, CircularProgress } from '@/components/ui/mui';
import { AppButton, MonthField } from '@/components/ui';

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
            sx={{ py: 2, mb: 3, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap"
                alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
                <Box inert={generating} sx={{ minWidth: 0, maxWidth: '100%' }}>
                    <MonthField label="対象月" size="small" value={targetMonth} disabled={generating}
                        error={!validMonth} helperText={!validMonth ? '対象月を選択してください。' : undefined}
                        slotProps={{ inputLabel: { sx: { '&.Mui-error': { color: 'error.dark' } } } }}
                        onChange={e => onMonthChange(e.target.value)}
                        sx={{ width: { xs: '100%', sm: '18rem' }, maxWidth: '100%' }} />
                </Box>
                <AppButton variant="contained" onClick={onPreview}
                    disabled={!canGenerate || unavailable} sx={{ minHeight: 44, px: 1, boxShadow: 'none' }}>
                    展開プレビュー
                </AppButton>
                <AppButton variant="outlined" intent="danger" onClick={onClear}
                    disabled={!canClear || unavailable} sx={{ minHeight: 44, px: 1, color: "error.dark", ml: { sm: 'auto' } }}>
                    消去範囲を選ぶ
                </AppButton>
            </Stack>
            {generating ? (
                <Stack direction="row" spacing={1} alignItems="center" role="status">
                    <CircularProgress aria-label="月次処理中" size={16} color="inherit" />
                    <Typography variant="body2">{targetMonth} の月次処理中です。</Typography>
                </Stack>
            ) : patternCount === 0 && (
                <Typography variant="body2" color="text.secondary">
                    一括操作に使えるひな形がありません。
                </Typography>
            )}
        </Stack>
    );
}
