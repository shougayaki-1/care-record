'use client';

import { useId } from 'react';
import { AppButton } from './AppButton';
import AssignmentLateOutlinedIcon from '@mui/icons-material/AssignmentLateOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import CloseIcon from '@mui/icons-material/Close';
import { Box, CircularProgress, Fade, IconButton, List, ListItem, ListItemButton, Popover, Typography } from './mui';
import { getNotificationCategory, notificationCategoryLabels, type NotificationItem } from '@/lib/notifications/model';

export type NotificationsPopoverProps = {
  anchorEl: HTMLElement | null;
  notifications: NotificationItem[];
  loading: boolean;
  error?: string | null;
  pendingId?: string | null;
  openFailed?: boolean;
  onRecheckRead?: () => void;
  onRetryList?: () => void;
  onRetryOpen?: () => void;
  onClose: () => void;
  onSelect: (notification: NotificationItem) => void;
};

export function NotificationsPopover({
  anchorEl, notifications, loading, error, pendingId, openFailed, onRecheckRead, onRetryList, onRetryOpen, onClose, onSelect,
}: NotificationsPopoverProps) {
  const titleId = useId();
  return (
    <Popover open={Boolean(anchorEl)} anchorEl={anchorEl} onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slots={{ transition: Fade }}
      slotProps={{ paper: { role: 'dialog', 'aria-labelledby': titleId, sx: {
        width: 320, maxWidth: 'calc(100vw - 32px)', maxHeight: 'min(400px, calc(100vh - 32px))',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
      } } }}>
      <Box sx={{ p: 1, pl: 2, display: 'flex', alignItems: 'center', flexShrink: 0, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Typography id={titleId} component="h2" fontWeight="bold" sx={{ flex: 1 }}>通知</Typography>
        <IconButton aria-label="通知を閉じる" onClick={onClose}><CloseIcon /></IconButton>
      </Box>
      <Box sx={{ minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
      {error && <Typography role="alert" sx={{ p: 2, overflowWrap: 'anywhere' }}>{error}</Typography>}
      {onRecheckRead && !loading && <Box sx={{ px: 2, pb: 2 }}>
        <AppButton variant="outlined" intent="secondary" disabled={Boolean(pendingId)}
          onClick={onRecheckRead}>既読状態を再確認</AppButton>
      </Box>}
      {onRetryList && !loading && <Box sx={{ px: 2, pb: 2 }}>
        <AppButton variant="outlined" intent="secondary" disabled={Boolean(pendingId)}
          onClick={onRetryList}>通知一覧を再取得</AppButton>
      </Box>}
      {openFailed && !onRetryList && (
        <Box sx={{ p: 2, display: 'grid', gap: 1, justifyItems: 'start', overflowWrap: 'anywhere' }}>
          <Typography role="alert" variant="body2">通知は既読ですが、リンクを開けませんでした。業務の完了を示すものではありません。</Typography>
          {onRetryOpen
            ? <AppButton variant="outlined" size="small" disabled={Boolean(pendingId) || loading}
                onClick={onRetryOpen}>リンクを再試行</AppButton>
            : <Typography variant="body2" color="text.secondary">通知一覧で内容を確認してください。</Typography>}
        </Box>
      )}
      {loading ? <Box p={2} textAlign="center"><CircularProgress size={20} aria-label="通知を読み込み中" /></Box> :
        onRetryList || (error && !notifications.length) ? null :
        notifications.length === 0 ? <Typography role="status" color="text.secondary" sx={{ p: 2 }}>通知はありません</Typography> : (
        <List aria-label="通知一覧" sx={{ p: 0 }}>
          {notifications.map(notification => {
            const category = getNotificationCategory(notification);
            const Icon = category === 'action_required' ? AssignmentLateOutlinedIcon : category === 'warning' ? WarningAmberIcon : InfoOutlinedIcon;
            return <ListItem key={notification.id} disablePadding>
              <ListItemButton component="button" type="button" disabled={pendingId === notification.id}
                onClick={() => onSelect(notification)} sx={{ width: '100%', minWidth: 0, textAlign: 'left', alignItems: 'flex-start', gap: 1,
                  bgcolor: notification.is_read ? 'background.paper' : 'background.tint', borderBottom: '1px solid', borderColor: 'divider' }}>
                <Icon aria-hidden="true" fontSize="small" color={category === 'info' ? 'info' : 'warning'} sx={{ flexShrink: 0, mt: 0.25 }} />
                <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography variant="caption" component="div">{notificationCategoryLabels[category]} · {notification.is_read ? '既読' : '未読'}</Typography>
                  {notification.title && <Typography component="div" variant="body2" fontWeight="bold">{notification.title}</Typography>}
                  <Typography component="div" variant="body2" fontWeight={notification.is_read ? 'normal' : 'bold'}>{notification.content}</Typography>
                  {!notification.link_url && <Typography component="div" variant="caption" color="text.secondary">
                    {notification.is_read ? '移動先のない通知です' : '移動先なし・選択すると既読になります'}
                  </Typography>}
                  {notification.created_at && <Typography component="div" variant="caption" color="text.secondary">
                    {new Date(notification.created_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                  </Typography>}
                </Box>
              </ListItemButton>
            </ListItem>;
          })}
        </List>
      )}
      </Box>
    </Popover>
  );
}
