import { Box, Typography, LinearProgress } from '@/components/ui/mui';
import type { SyncProgress } from '@/hooks/useCalendarSync';
import { designTokens } from '@/theme';
export function ShiftSyncProgress({ syncProgress }: { syncProgress: SyncProgress | null }) {
    return syncProgress ? (
        <Box role="region" aria-label="Googleカレンダーの同期状況" tabIndex={0} sx={{
            position: 'fixed', bottom: { xs: 12, sm: 20 }, right: { xs: 12, sm: 20 },
            width: 320, maxWidth: { xs: 'calc(100vw - 24px)', sm: 'calc(100vw - 40px)' },
            boxSizing: 'border-box', maxHeight: '50dvh', overflowY: 'auto',
            bgcolor: 'background.paper', p: 2, borderRadius: designTokens.radius.independent,
            boxShadow: designTokens.shadow.floating, zIndex: 9999, border: '1px solid', borderColor: 'divider',
            overflowWrap: 'anywhere',
        }}>
            <Typography variant="body2" fontWeight={500} gutterBottom>Googleカレンダー同期中...</Typography>
            {syncProgress.total > 1 ? (
                <>
                    <LinearProgress aria-label="Googleカレンダー同期進捗" variant="determinate" value={syncProgress.total > 0 ? (syncProgress.current / syncProgress.total) * 100 : 0} sx={{ height: 6, borderRadius: designTokens.radius.capsule }} />
                    <Typography variant="body2" sx={{ mt: 0.5, display: 'block', textAlign: 'right', fontWeight: 500 }}>
                        {syncProgress.current} / {syncProgress.total} 件完了
                    </Typography>
                </>
            ) : (
                <LinearProgress aria-label="Googleカレンダー同期進捗" sx={{ height: 6, borderRadius: designTokens.radius.capsule }} />
            )}
            <Typography variant="body2" display="block" color="text.secondary" sx={{ mt: 1 }}>
                {syncProgress.currentName}
            </Typography>
        </Box>
    ) : null;
}
