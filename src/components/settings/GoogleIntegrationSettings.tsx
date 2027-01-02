'use client';

import { Alert, Box, CircularProgress, LinearProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, SectionCard } from '@/components/ui';
import BuildIcon from '@mui/icons-material/Build';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import CloudQueueIcon from '@mui/icons-material/CloudQueue';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import SyncIcon from '@mui/icons-material/Sync';
import { GOOGLE_CONNECTION_LABELS, googleConnectionMessage } from '@/utils/googleSync';
import type { GoogleConnectionState } from '@/app/actions/google';

type GoogleIntegrationSettingsProps = {
  orgName: string;
  googleFolderId: string | null;
  googleCalendarId: string | null;
  googleConnectionState: GoogleConnectionState;
  driveUrl: string;
  canManageIntegrations: boolean;
  canRepairCalendarSync: boolean;
  connecting: boolean;
  connectingCal: boolean;
  repairingCal: boolean;
  resyncingCal: boolean;
  syncStatus: { total: number; unsynced: number } | null;
  syncProgress: { total: number; current: number } | null;
  handleConnectDrive: () => void | Promise<void>;
  handleDisconnectDrive: () => void | Promise<void>;
  handleConnectCalendar: (mode?: 'connect' | 'reauthorize') => void | Promise<void>;
  handleDisconnectCalendar: () => void | Promise<void>;
  handleRepairCalendar: () => void | Promise<void>;
  handleForceResyncCalendar: () => void | Promise<void>;
};

export function GoogleIntegrationSettings({ orgName, googleFolderId, googleCalendarId, googleConnectionState, driveUrl, canManageIntegrations, canRepairCalendarSync, connecting, connectingCal, repairingCal, resyncingCal, syncStatus, syncProgress, handleConnectDrive, handleDisconnectDrive, handleConnectCalendar, handleDisconnectCalendar, handleRepairCalendar, handleForceResyncCalendar }: GoogleIntegrationSettingsProps) {
  return (
    <Stack spacing={3}>
        {/* Google Drive連携 */}
        <SectionCard>
            <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} gap={2} mb={2}>
                <CloudQueueIcon color="primary" fontSize="large" />
                <Box sx={{ minWidth: 0 }}>
                    <Typography component="h2" variant="h6">Googleドライブ連携</Typography>
                    <Typography variant="body2" color="text.secondary">帳票の保存先を管理します</Typography>
                </Box>
                <Typography variant="body2" sx={{ ml: { sm: 'auto' } }}>{googleFolderId ? '連携済み' : '未連携'}</Typography>
            </Stack>

            <Box sx={{ pt: 2, borderTop: 1, borderColor: 'divider', minWidth: 0, overflowWrap: 'anywhere', '& .MuiButton-root': { minWidth: 0, whiteSpace: 'normal' } }}>
                {canManageIntegrations ? (
                    googleFolderId ? (
                        <Stack spacing={2}>
                            <Box>
                                <AppButton variant="outlined" intent="secondary" href={driveUrl} target="_blank" rel="noreferrer" startIcon={<LinkIcon />}>
                                    フォルダを開く
                                </AppButton>
                            </Box>
                            <Box component="details">
                                <Typography component="summary" color="primary.main" sx={{ cursor: 'pointer', py: 1 }}>保存先の詳細・その他の操作</Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                                    フォルダID: <Box component="code" sx={{ overflowWrap: 'anywhere' }}>{googleFolderId}</Box>
                                </Typography>
                                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
                                    <AppButton variant="text" intent="secondary" onClick={handleConnectDrive} disabled={connecting}>フォルダを再作成/修復</AppButton>
                                    <AppButton variant="text" intent="danger" startIcon={<LinkOffIcon />} onClick={handleDisconnectDrive} disabled={connecting}>連携を解除</AppButton>
                                </Stack>
                            </Box>
                        </Stack>
                    ) : (
                        <Stack spacing={2}>
                            <Alert severity="info">
                                まだ連携フォルダがありません。ボタンを押すと、管理者のGoogleドライブ内にこの事業所用のフォルダが自動作成されます。
                            </Alert>
                            <AppButton onClick={handleConnectDrive} disabled={connecting} sx={{ width: { xs: '100%', sm: 'auto' } }}>
                                {connecting ? '作成中...' : '連携フォルダを作成する'}
                            </AppButton>
                        </Stack>
                    )
                ) : (
                    <Typography variant="caption" color="text.secondary">
                        連携設定権限を持つメンバーのみ設定を変更できます。
                    </Typography>
                )}
            </Box>
        </SectionCard>

        {/* Googleカレンダー連携 (OAuth方式) */}
        <SectionCard>
            <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} gap={2} mb={2}>
                <CalendarMonthIcon color="action" fontSize="large" />
                <Box sx={{ minWidth: 0 }}>
                    <Typography component="h2" variant="h6">Googleカレンダー連携</Typography>
                    <Typography variant="body2" color="text.secondary">事業所専用のカレンダーにシフトを同期します</Typography>
                </Box>
                <Typography variant="body2" color={googleCalendarId && googleConnectionState !== 'healthy' ? 'warning.main' : 'text.secondary'}
                    sx={{ ml: { sm: 'auto' } }}>
                    {googleCalendarId ? GOOGLE_CONNECTION_LABELS[googleConnectionState] : '未連携'}
                </Typography>
            </Stack>

            <Box sx={{ pt: 2, borderTop: 1, borderColor: 'divider', minWidth: 0, overflowWrap: 'anywhere', '& .MuiButton-root': { minWidth: 0, whiteSpace: 'normal' } }}>
                {canManageIntegrations ? (
                    googleCalendarId ? (
                        <Stack spacing={2}>
                            <Typography variant="body2">
                                Googleカレンダーで「CareRecord_{orgName}」という名前のカレンダーをご確認ください。
                            </Typography>

                            {/* 同期ステータス */}
                            {googleConnectionMessage(googleConnectionState) && (
                                <Alert severity="warning">
                                    {googleConnectionMessage(googleConnectionState)}
                                </Alert>
                            )}
                            {canRepairCalendarSync && syncStatus && (
                                syncStatus.unsynced > 0 ? (
                                    <Alert severity="warning" sx={{ mt: 1 }}>
                                        未同期の予定が <strong>{syncStatus.unsynced} 件</strong> あります（全 {syncStatus.total} 件中）。「未同期を同期」で解消できます。
                                    </Alert>
                                ) : googleConnectionState === 'healthy' ? (
                                    <Typography variant="body2" color="text.secondary">すべての予定（{syncStatus.total} 件）がGoogleカレンダーと同期済みです。</Typography>
                                ) : null
                            )}

                            {canRepairCalendarSync && syncProgress && (
                                <Box sx={{ mt: 1 }}>
                                    <LinearProgress aria-label="Googleカレンダー同期の進捗" variant="determinate" value={syncProgress.total > 0 ? (syncProgress.current / syncProgress.total) * 100 : 0} sx={{ height: 6, borderRadius: 1 }} />
                                    <Typography variant="caption" color="text.secondary">{syncProgress.current} / {syncProgress.total} 件 処理中...</Typography>
                                </Box>
                            )}

                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
                                {canRepairCalendarSync && (syncStatus?.unsynced !== 0 || repairingCal) && <AppButton
                                    intent="primary" startIcon={repairingCal ? <CircularProgress size={16} color="inherit" aria-hidden /> : <BuildIcon />}
                                    onClick={handleRepairCalendar} disabled={repairingCal || resyncingCal || (syncStatus?.unsynced === 0)}>
                                    {repairingCal ? '同期中...' : `未同期を同期${syncStatus && syncStatus.unsynced > 0 ? `（${syncStatus.unsynced}件）` : ''}`}
                                </AppButton>}
                                {googleConnectionState !== 'healthy' && <AppButton
                                    variant="outlined" intent="secondary" onClick={() => handleConnectCalendar('reauthorize')}
                                    disabled={connectingCal || repairingCal || resyncingCal}>
                                    {connectingCal ? 'Googleへ移動中...' : 'Googleを再認証'}
                                </AppButton>}
                            </Stack>
                            <Box component="details">
                                <Typography component="summary" color="primary.main" sx={{ cursor: 'pointer', py: 1 }}>カレンダーの詳細・その他の操作</Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                                    カレンダーID: <Box component="code" sx={{ overflowWrap: 'anywhere' }}>{googleCalendarId}</Box>
                                </Typography>
                                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
                                    {canRepairCalendarSync && <AppButton variant="outlined" intent="secondary"
                                        startIcon={resyncingCal ? <CircularProgress size={16} color="inherit" aria-hidden /> : <SyncIcon />}
                                        onClick={handleForceResyncCalendar} disabled={repairingCal || resyncingCal}>
                                        {resyncingCal ? '修復中...' : '同期を修復'}
                                    </AppButton>}
                                    {googleConnectionState === 'healthy' && <AppButton variant="outlined" intent="secondary"
                                        onClick={() => handleConnectCalendar('reauthorize')} disabled={connectingCal || repairingCal || resyncingCal}>
                                        {connectingCal ? 'Googleへ移動中...' : 'Googleを再認証'}
                                    </AppButton>}
                                    <AppButton variant="outlined" intent="danger" startIcon={<LinkOffIcon />} onClick={handleDisconnectCalendar}
                                        disabled={repairingCal || resyncingCal}>連携を解除</AppButton>
                                </Stack>
                            </Box>
                        </Stack>
                    ) : (
                        <Stack spacing={2}>
                            <Alert severity="info">
                                ボタンを押すとGoogleの認証画面へ移動します。許可すると、あなたのアカウントに事業所専用のGoogleカレンダーが自動作成され、以降のシフトが自動同期されます。
                            </Alert>
                            <AppButton onClick={() => handleConnectCalendar()} disabled={connectingCal} sx={{ width: { xs: '100%', sm: 'auto' } }}>
                                {connectingCal ? 'Googleへ移動中...' : 'シフト用カレンダーを作成・連携する'}
                            </AppButton>
                        </Stack>
                    )
                ) : (
                    <Typography variant="caption" color="text.secondary">
                        連携設定権限を持つメンバーのみ設定を変更できます。
                    </Typography>
                )}
            </Box>
        </SectionCard>
    </Stack>
  );
}
