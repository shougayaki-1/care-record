'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from './RecordMenuLink';
import { RecordMenuGuardContext, createRecordMenuGuard } from '@/context/RecordMenuGuard';
import {
  Box, CircularProgress, Avatar, Tooltip, IconButton, Divider, List, ListItem, ListItemButton,
  ListItemIcon, ListItemText, Typography, Drawer, useMediaQuery, Collapse, Badge,
  Alert, AppBar, Toolbar, Button, Menu, MenuItem
} from '@/components/ui/mui';
import { useTheme, alpha, Theme } from '@mui/material/styles';
import MenuIcon from '@mui/icons-material/Menu';
import AddIcon from '@mui/icons-material/Add';
import SettingsIcon from '@mui/icons-material/Settings';
import TagIcon from '@mui/icons-material/Tag';
import EditNoteIcon from '@mui/icons-material/EditNote';
import HistoryIcon from '@mui/icons-material/History';
import WorkHistoryIcon from '@mui/icons-material/WorkHistory';
import PeopleIcon from '@mui/icons-material/People';
import BadgeIcon from '@mui/icons-material/Badge';
import ExpandLess from '@mui/icons-material/ExpandLess';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import LogoutIcon from '@mui/icons-material/Logout';
import BusinessIcon from '@mui/icons-material/Business';
import NotificationsIcon from '@mui/icons-material/Notifications';
import AssessmentIcon from '@mui/icons-material/Assessment';
import KeyIcon from '@mui/icons-material/Key';
import BackupIcon from '@mui/icons-material/Backup';
import ListAltIcon from '@mui/icons-material/ListAlt';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';
import ArticleIcon from '@mui/icons-material/Article';
import MenuBookIcon from '@mui/icons-material/MenuBook';

import { useWorkspace, Workspace } from '@/context/WorkspaceContext';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { NotificationsController } from './NotificationsController';
import { logoutAndRedirect } from '@/utils/clientLogout';
import IdleTimeout from '@/components/auth/IdleTimeout';
import { checkManagementPermission, type ManagementArea } from '@/utils/permissions';
import { FeatureFlagsProvider } from '@/context/FeatureFlagsContext';

const SIDEBAR_WIDTH = 256;
const SIDEBAR_COLLAPSED_WIDTH = 72;
const REALTIME_JOIN_GRACE_MS = 1_000;

const PROTECTED_MANAGEMENT_ROUTES: Array<{ prefix: string; area: ManagementArea }> = [
  { prefix: '/app/accounts', area: 'accounts' },
  { prefix: '/app/settings/roles', area: 'roles' },
  { prefix: '/app/clients', area: 'clients' },
  { prefix: '/app/staff', area: 'staffs' },
  { prefix: '/app/reports', area: 'reports' },
  { prefix: '/app/statistics', area: 'reports' },
  { prefix: '/app/logs', area: 'auditLogs' },
  { prefix: '/app/backup', area: 'backupStatus' },
];

// 上部 AppBar：組織切替ドロップダウン・通知・アカウントメニューを集約（Google Workspace 風）
const TopAppBar = React.memo(function TopAppBar({
  orgList, currentOrg, switchOrg, onMenuClick, showMenuButton, userId
}: {
  orgList: Workspace[],
  currentOrg: Workspace | null,
  switchOrg: (id: string) => void,
  onMenuClick: () => void,
  showMenuButton: boolean,
  userId: string | null,
}) {
  const router = useRouter();
  const recordGuard = React.useContext(RecordMenuGuardContext);
  const openMenuPage = (path: string) => {
    if (!recordGuard?.shouldBlock(path)) router.push(path);
  };
  const [userName, setUserName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationRevision, setNotificationRevision] = useState(0);
  const requestUnreadRefresh = useRef<(() => void) | null>(null);

  const [orgAnchor, setOrgAnchor] = useState<null | HTMLElement>(null);
  const [accountAnchor, setAccountAnchor] = useState<null | HTMLElement>(null);
  const [notifAnchor, setNotifAnchor] = useState<null | HTMLElement>(null);

  const invalidateNotifications = useCallback(() => {
    setNotificationRevision(previous => previous + 1);
    requestUnreadRefresh.current?.();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | undefined;
    let joinFallback: ReturnType<typeof setTimeout> | undefined;
    let unreadStarted = false;
    let refreshing = false;
    let refreshPending = false;

    const refreshUnread = async (receiverId: string) => {
      refreshPending = true;
      if (refreshing || cancelled) return;
      refreshing = true;
      try {
        // A read and its Realtime event can both arrive while a count is in flight.
        // Run at most one count at a time and repeat once for pending changes.
        while (refreshPending && !cancelled) {
          refreshPending = false;
          try {
            const { count, error } = await supabase.from('notifications')
              .select('id', { count: 'exact', head: true })
              .eq('user_id', receiverId)
              .eq('is_read', false);
            if (!cancelled && !refreshPending && !error) setUnreadCount(count ?? 0);
          } catch {
            // Keep the last successful count; subsequent invalidations can retry.
          }
        }
      } finally {
        refreshing = false;
      }
    };

    const loadProfile = async (receiverId: string) => {
      try {
        const { data: profile } = await supabase.from('profiles')
          .select('name, avatar_url').eq('id', receiverId).maybeSingle();
        if (!cancelled && profile) {
          setUserName(profile.name);
          setAvatarUrl(profile.avatar_url ?? undefined);
        }
      } catch {
        // A profile error must not prevent the badge from updating.
      }
    };

    const loadHeader = async () => {
      // In development, let a StrictMode setup/cleanup settle before starting work.
      await Promise.resolve();
      if (cancelled) return;
      let receiverId = userId;
      if (!receiverId) {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) return;
        receiverId = session?.user.id ?? null;
      }
      if (cancelled || !receiverId) return;

      const receiver = receiverId;
      requestUnreadRefresh.current = () => {
        if (unreadStarted) void refreshUnread(receiver);
      };
      const startUnread = () => {
        if (cancelled) return;
        unreadStarted = true;
        void refreshUnread(receiver);
      };
      void loadProfile(receiver);
      // Wait for the live subscription before taking a count snapshot. If it
      // cannot join quickly, show a count anyway and recheck when it does join.
      joinFallback = setTimeout(startUnread, REALTIME_JOIN_GRACE_MS);
      channel = supabase.channel(`notifications:${receiver}:${crypto.randomUUID()}`);
      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${receiver}` }, () => {
          if (!cancelled) invalidateNotifications();
        })
        .subscribe(status => {
          if (cancelled || status !== 'SUBSCRIBED') return;
          clearTimeout(joinFallback);
          startUnread();
        });
    };

    void loadHeader().catch(() => {
      // Session or subscription setup failed; leave the header usable.
    });
    return () => {
      cancelled = true;
      clearTimeout(joinFallback);
      requestUnreadRefresh.current = null;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId, invalidateNotifications]);

  // A save or confirmation may outlive the workspace list that opened the menu.
  const selection = useRef<{ source?: string; list: Workspace[]; switchOrg: (id: string) => void } | null>(null);
  React.useLayoutEffect(() => {
    selection.current = { source: currentOrg?.id, list: orgList, switchOrg };
    return () => { selection.current = null; };
  }, [currentOrg?.id, orgList, switchOrg]);

  const handleSwitchOrg = (id: string) => {
    setOrgAnchor(null);
    if (id === currentOrg?.id && recordGuard?.hasPendingRecord()) return;
    const resume = () => {
      const latest = selection.current;
      if (latest && latest.source === currentOrg?.id && latest.list.some(org => org.id === id)) {
        latest.switchOrg(id);
      }
    };
    if (!recordGuard?.shouldBlock(resume)) resume();
  };

  // Preview the risk in the menu, without delaying logout or touching
  // timeout, session revocation or recovery. Recheck if work began after open.
  const [logoutWarning, setLogoutWarning] = useState(false);
  const handleLogout = () => {
    if (!logoutWarning && recordGuard?.hasPendingRecord()) {
      setLogoutWarning(true);
      return;
    }
    setAccountAnchor(null);
    void logoutAndRedirect();
  };

  const handleNotificationsClose = useCallback(() => setNotifAnchor(null), []);

  return (
    <AppBar position="static">
      <Toolbar sx={{ gap: { xs: 0.5, sm: 1 }, px: { xs: 1, sm: 2 } }}>
        {showMenuButton && (
          <IconButton edge="start" onClick={onMenuClick} sx={{ mr: 1 }} aria-label="メニューを開く">
            <MenuIcon />
          </IconButton>
        )}

        <Typography
          variant="h6"
          noWrap
          sx={{ fontWeight: 700, fontSize: '1.1rem', mr: 2, display: { xs: 'none', sm: 'block' } }}
        >
          CareRecord
        </Typography>

        {/* 組織切替ドロップダウン */}
        <Button
          onClick={(e) => setOrgAnchor(e.currentTarget)}
          startIcon={<BusinessIcon />}
          endIcon={<ExpandMore />}
          sx={{
            color: 'text.primary',
            textTransform: 'none',
            borderRadius: 2,
            px: { xs: 1, sm: 1.5 },
            minWidth: 0,
            maxWidth: { xs: 150, sm: 280 },
            '& .MuiButton-startIcon': { color: 'primary.main' }
          }}
        >
          <Typography noWrap sx={{ fontWeight: 600, fontSize: '0.95rem' }}>
            {currentOrg?.name || '事業所を選択'}
          </Typography>
        </Button>
        <Menu
          anchorEl={orgAnchor}
          open={Boolean(orgAnchor)}
          onClose={() => setOrgAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
          slotProps={{ paper: { sx: { minWidth: 240 } } }}
        >
          {orgList.map(org => (
            <MenuItem
              key={org.id}
              selected={currentOrg?.id === org.id}
              onClick={() => handleSwitchOrg(org.id)}
            >
              <ListItemIcon>
                <Avatar sx={{ width: 28, height: 28, fontSize: '0.85rem', bgcolor: currentOrg?.id === org.id ? 'primary.main' : 'background.muted', color: currentOrg?.id === org.id ? 'primary.contrastText' : 'text.secondary' }}>
                  {org.name.slice(0, 1)}
                </Avatar>
              </ListItemIcon>
              <ListItemText primary={org.name} primaryTypographyProps={{ noWrap: true }} />
            </MenuItem>
          ))}
          <Divider />
          <MenuItem onClick={() => { setOrgAnchor(null); openMenuPage('/setup'); }}>
            <ListItemIcon><AddIcon fontSize="small" color="success" /></ListItemIcon>
            <ListItemText primary="事業所を追加 / 参加" />
          </MenuItem>
        </Menu>

        <Box sx={{ flexGrow: 1 }} />

        {/* 通知 */}
        <Tooltip title="通知">
          <IconButton aria-label={unreadCount ? `通知（未読${unreadCount}件）` : '通知'} onClick={(e) => setNotifAnchor(e.currentTarget)}>
            <Badge badgeContent={unreadCount} color="error" variant="dot">
              <NotificationsIcon />
            </Badge>
          </IconButton>
        </Tooltip>
        <NotificationsController anchorEl={notifAnchor} onClose={handleNotificationsClose}
          refreshKey={notificationRevision} onRead={invalidateNotifications} />

        {userName && (
          <Typography
            variant="body2"
            noWrap
            sx={{
              display: { xs: 'none', sm: 'block' },
              maxWidth: { sm: 120, md: 180 },
              fontWeight: 700,
              color: 'text.primary',
              ml: 0.5,
            }}
          >
            {userName}
          </Typography>
        )}

        {/* アカウントメニュー */}
        <Tooltip title="アカウント">
          <IconButton onClick={(e) => {
            setLogoutWarning(recordGuard?.hasPendingRecord() ?? false);
            setAccountAnchor(e.currentTarget);
          }} sx={{ ml: 0.5 }}>
            <Avatar src={avatarUrl} sx={{ width: 32, height: 32, bgcolor: 'primary.main', fontSize: '0.85rem' }}>
              {userName ? userName.slice(0, 1) : 'U'}
            </Avatar>
          </IconButton>
        </Tooltip>
        <Menu
          anchorEl={accountAnchor}
          open={Boolean(accountAnchor)}
          onClose={() => setAccountAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          slotProps={{ paper: { sx: { minWidth: 220 } } }}
        >
          <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Avatar src={avatarUrl} sx={{ width: 40, height: 40, bgcolor: 'primary.main' }}>
              {userName ? userName.slice(0, 1) : 'U'}
            </Avatar>
            <Box sx={{ overflow: 'hidden' }}>
              <Typography fontWeight="bold" fontSize="0.9rem" noWrap>{userName || 'アカウント'}</Typography>
            </Box>
          </Box>
          <Divider />
          <MenuItem onClick={() => { setAccountAnchor(null); openMenuPage('/app/profile'); }}>
            <ListItemIcon><SettingsIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="設定" />
          </MenuItem>
          <MenuItem onClick={() => { setAccountAnchor(null); openMenuPage('/app/ai-connections'); }}>
            <ListItemIcon><KeyIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="AIアプリとの接続" />
          </MenuItem>
          {logoutWarning && <MenuItem onClick={() => setAccountAnchor(null)}>
            <ListItemText primary="入力画面に戻る" />
          </MenuItem>}
          <MenuItem onClick={handleLogout} aria-label={logoutWarning ? 'このままログアウト' : undefined}
            aria-describedby={logoutWarning ? 'manual-logout-warning' : undefined}
            sx={logoutWarning ? { maxWidth: 320, whiteSpace: 'normal' } : undefined}>
            <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary={logoutWarning ? 'このままログアウト' : 'ログアウト'}
              secondary={logoutWarning && <span role="status" id="manual-logout-warning">
                未保存の入力や処理中の作業があります。ログアウトすると入力内容が失われることがあります。
              </span>} />
          </MenuItem>
        </Menu>
      </Toolbar>
    </AppBar>
  );
});

// 左ナビゲーション（Google 風：白基調・丸ピルの選択スタイル）
const NavDrawer = React.memo(function NavDrawer({
  currentOrg,
  workspaceSelectionPending,
  onClose,
  sidebarOpen = true,
  onToggle,
  aiImportEnabled,
}: {
  currentOrg: Workspace | null,
  workspaceSelectionPending?: boolean,
  onClose?: () => void,
  sidebarOpen?: boolean,
  onToggle?: () => void,
  aiImportEnabled: boolean,
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [openReports, setOpenReports] = useState(true);
  const reportsId = React.useId();

  if (!currentOrg) return null;

  // Match the title precedence in ReportsClientPage. Shift-specific lists
  // have no corresponding drawer link. Dates, sorting and other filters do
  // not change the current navigation destination.
  let activeHref: string | null = pathname;
  if (pathname.startsWith('/app/attendance-v2/')) activeHref = '/app/attendance-v2';
  if (pathname === '/app/reports') {
    if (searchParams.get('view') === 'export') activeHref = '/app/reports?view=export';
    else if (searchParams.get('shiftId')) activeHref = null;
    else if (searchParams.get('period') === 'current_month') activeHref = '/app/reports?period=current_month';
    else if (searchParams.get('status') === 'unapproved') activeHref = '/app/reports?status=unapproved';
  }

  const canViewShiftManagement = currentOrg.effectivePermissions.shifts.view === 'all';
  const canViewReports = checkManagementPermission(currentOrg.effectivePermissions, 'reports');
  const canManageOrganization = checkManagementPermission(currentOrg.effectivePermissions, 'organization')
    || checkManagementPermission(currentOrg.effectivePermissions, 'integrations')
    || checkManagementPermission(currentOrg.effectivePermissions, 'organizationDelete')
    || checkManagementPermission(currentOrg.effectivePermissions, 'ownerTransfer');
  const canManageClients = checkManagementPermission(currentOrg.effectivePermissions, 'clients');
  const canManageStaffs = checkManagementPermission(currentOrg.effectivePermissions, 'staffs');
  const canViewAuditLogs = !workspaceSelectionPending && checkManagementPermission(currentOrg.effectivePermissions, 'auditLogs');
  const canViewBackup = !workspaceSelectionPending && checkManagementPermission(currentOrg.effectivePermissions, 'backupStatus');
  const canManageAccounts = checkManagementPermission(currentOrg.effectivePermissions, 'accounts');
  const showManagement = canManageOrganization || canManageClients || canManageStaffs
    || canManageAccounts || canViewReports || canViewAuditLogs || canViewBackup;

  const categoryStyle = {
    px: 3,
    pt: sidebarOpen ? 2.5 : 1,
    pb: sidebarOpen ? 1 : 0,
    fontSize: '0.75rem',
    fontWeight: 500,
    color: 'text.secondary',
    opacity: sidebarOpen ? 1 : 0,
    height: sidebarOpen ? 'auto' : 8,
    overflow: 'hidden',
    transition: 'opacity 0.2s ease, height 0.2s ease, padding 0.2s ease',
  };

  // Google（Gmail）風の丸ピル選択スタイル
  const itemStyle = (active: boolean) => ({
    mx: sidebarOpen ? 1.5 : 0.5,
    my: 0.25,
    borderRadius: '24px',
    justifyContent: sidebarOpen ? 'flex-start' : 'center',
    minHeight: 48,
    color: active ? 'primary.dark' : 'text.primary',
    bgcolor: active ? (t: Theme) => alpha(t.palette.primary.main, 0.12) : 'transparent',
    fontWeight: active ? 600 : 500,
    ...(active && { boxShadow: 'inset 0 0 0 2px currentColor' }),
    '&:hover': {
      bgcolor: active ? (t: Theme) => alpha(t.palette.primary.main, 0.16) : 'action.hover'
    },
    '& .MuiListItemIcon-root': {
      color: active ? 'primary.main' : 'text.secondary',
      minWidth: sidebarOpen ? 36 : 0,
      justifyContent: 'center',
    }
  });

  const textProps = {
    sx: {
      opacity: sidebarOpen ? 1 : 0,
      width: sidebarOpen ? 'auto' : 0,
      whiteSpace: 'nowrap',
      transition: 'opacity 0.2s ease, width 0.2s ease',
    },
    primaryTypographyProps: { fontSize: '0.95rem' },
  };

  const navButton = (label: string, icon: React.ReactNode, path: string) => {
    const active = path === activeHref;
    return (
    <ListItem disablePadding>
      <Tooltip title={sidebarOpen ? '' : label} placement="right" arrow>
        <ListItemButton component={Link} href={path} aria-current={active ? 'page' : undefined} onClick={() => onClose?.()} sx={itemStyle(active)}>
          <ListItemIcon>{icon}</ListItemIcon>
          <ListItemText primary={label} {...textProps} />
        </ListItemButton>
      </Tooltip>
    </ListItem>
    );
  };

  return (
    <Box sx={{
      width: sidebarOpen ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH,
      bgcolor: 'background.paper',
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      overflowX: 'hidden',
      overflowY: 'auto',
      transition: 'width 0.2s ease',
    }}>
      <Box sx={{ flexGrow: 1, py: 1 }}>
        <Typography sx={categoryStyle}>記録</Typography>
        <List disablePadding>
          {navButton('記録を作成', <EditNoteIcon fontSize="small" />, '/app/record')}
          {aiImportEnabled && navButton('AI一括取込', <AutoFixHighIcon fontSize="small" />, '/app/ai-import')}
          {navButton('内勤を記録', <WorkHistoryIcon fontSize="small" />, '/app/internal-work')}
          {navButton('自分の履歴', <HistoryIcon fontSize="small" />, '/app/history')}
          {currentOrg.effectivePermissions.records.view !== 'none' && currentOrg.effectivePermissions.records.edit !== 'none'
            && navButton('保存した訂正案', <HistoryIcon fontSize="small" />, '/app/mcp-record-corrections')}
        </List>

        <Typography sx={categoryStyle}>勤怠・シフト</Typography>
        <List disablePadding>
          {navButton('勤怠・給与', <WorkHistoryIcon fontSize="small" />, '/app/attendance-v2')}
          {navButton('自分のシフト', <EditNoteIcon fontSize="small" />, '/app/shifts/my')}
          {canViewShiftManagement && (
            navButton('シフト管理', <CalendarMonthIcon fontSize="small" />, '/app/shifts/manage')
          )}
        </List>

        {showManagement && (
          <>
            {canViewReports && (
              <>
                {sidebarOpen ? (
                  <Box component="button" type="button" aria-expanded={openReports} aria-controls={reportsId}
                    onClick={() => setOpenReports(open => !open)}
                    sx={{
                      ...categoryStyle, display: 'flex', alignItems: 'center', width: '100%', border: 0,
                      bgcolor: 'transparent', fontFamily: 'inherit', cursor: 'pointer',
                      '&:hover': { color: 'text.primary' },
                      '&:focus-visible': { outline: '2px solid currentColor', outlineOffset: -2 },
                    }}>
                    提供記録一覧
                    {openReports ? <ExpandLess fontSize="small" sx={{ ml: 'auto' }} /> : <ExpandMore fontSize="small" sx={{ ml: 'auto' }} />}
                  </Box>
                ) : <Box sx={categoryStyle} />}
                <Box id={reportsId}>
                  <Collapse in={!sidebarOpen || openReports} timeout="auto" unmountOnExit>
                    <List disablePadding>
                      {navButton('全件表示', <TagIcon fontSize="small" />, '/app/reports')}
                      {navButton('未承認・差戻し', <WarningAmberIcon fontSize="small" color="warning" />, '/app/reports?status=unapproved')}
                      {navButton('AI送信・要確認', <AutoFixHighIcon fontSize="small" />, '/app/ai-candidates')}
                      {navButton('今月の記録', <CalendarMonthIcon fontSize="small" />, '/app/reports?period=current_month')}
                    </List>
                  </Collapse>
                </Box>
                <Typography sx={categoryStyle}>帳票</Typography>
                <List disablePadding>
                  {navButton('帳票・出力', <ArticleIcon fontSize="small" />, '/app/reports?view=export')}
                </List>
              </>
            )}

            <Typography sx={categoryStyle}>管理</Typography>
            <List disablePadding>
              {canManageOrganization && (
                navButton('事業所設定', <BusinessIcon fontSize="small" />, '/app/settings')
              )}

              {canManageClients && navButton('利用者管理', <PeopleIcon fontSize="small" />, '/app/clients')}
              {canManageStaffs && navButton('スタッフ(名簿)管理', <BadgeIcon fontSize="small" />, '/app/staff')}

              {canManageAccounts && (
                navButton('アカウント・権限管理', <KeyIcon fontSize="small" />, '/app/accounts')
              )}
              {canViewReports && navButton('統計・予実管理', <AssessmentIcon fontSize="small" />, '/app/statistics')}
              {canViewAuditLogs && navButton('ログ', <ListAltIcon fontSize="small" />, '/app/logs')}
              {canViewBackup && navButton('バックアップ閲覧', <BackupIcon fontSize="small" />, '/app/backup')}
            </List>
          </>
        )}
      </Box>
      <Box sx={{ borderTop: '1px solid', borderColor: 'divider', p: 1 }}>
        <List disablePadding>
          <ListItem disablePadding>
            <Tooltip title={sidebarOpen ? '' : 'マニュアル'} placement="right" arrow>
              <ListItemButton
                component="a"
                href="/manual"
                target="_blank"
                rel="noreferrer"
                sx={itemStyle(false)}
              >
                <ListItemIcon><MenuBookIcon fontSize="small" /></ListItemIcon>
                <ListItemText primary="マニュアル" {...textProps} />
              </ListItemButton>
            </Tooltip>
          </ListItem>
        </List>
      </Box>
      {onToggle && (
        <Box sx={{ borderTop: '1px solid', borderColor: 'divider', p: 1 }}>
          <Tooltip title={sidebarOpen ? 'サイドバーを折りたたむ' : 'サイドバーを展開'} placement="right" arrow>
            <IconButton onClick={onToggle} aria-label={sidebarOpen ? 'サイドバーを折りたたむ' : 'サイドバーを展開'} sx={{ width: '100%' }}>
              {sidebarOpen ? <ChevronLeftIcon /> : <ChevronRightIcon />}
            </IconButton>
          </Tooltip>
        </Box>
      )}
    </Box>
  );
});

export default function AppLayout({
  children, aiImportEnabled, reportImageRecoveryEnabled = false,
}: { children: React.ReactNode; aiImportEnabled: boolean; reportImageRecoveryEnabled?: boolean }) {
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [recordGuard] = useState(createRecordMenuGuard);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    const stored = window.localStorage.getItem('care-record-sidebar-open');
    return stored === null ? true : stored === 'true';
  });
  const { orgList, currentOrg, switchOrg, userId, workspaceSelectionPending } = useWorkspace();
  const sidebarWidth = sidebarOpen ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH;
  const handleMenuClick = useCallback(() => setMobileOpen(true), []);
  const handleMobileClose = useCallback(() => setMobileOpen(false), []);
  const handleSidebarToggle = useCallback(() => setSidebarOpen(v => !v), []);

  useEffect(() => {
    window.localStorage.setItem('care-record-sidebar-open', String(sidebarOpen));
  }, [sidebarOpen]);
  const matchedRoute = PROTECTED_MANAGEMENT_ROUTES.find(({ prefix }) => pathname.startsWith(prefix));
  // Result notifications link to the requester's own report request. The page
  // limits member reads to one ID. The session Action and RLS authorize rows.
  const deletionResultPage = pathname === '/app/reports/deletion-requests';
  const shiftAccessDenied = Boolean(
    currentOrg && pathname.startsWith('/app/shifts/manage') && currentOrg.effectivePermissions.shifts.view !== 'all'
  );
  const settingsAccessDenied = Boolean(
    currentOrg && pathname.startsWith('/app/settings') && !(
      checkManagementPermission(currentOrg.effectivePermissions, 'organization')
      || checkManagementPermission(currentOrg.effectivePermissions, 'integrations')
      || checkManagementPermission(currentOrg.effectivePermissions, 'organizationDelete')
      || checkManagementPermission(currentOrg.effectivePermissions, 'ownerTransfer')
    )
  );
  const accessDenied = Boolean(
    shiftAccessDenied || settingsAccessDenied || (deletionResultPage
      ? !currentOrg || !userId
      : currentOrg && matchedRoute && !checkManagementPermission(currentOrg.effectivePermissions, matchedRoute.area))
  );

  return (
    <RecordMenuGuardContext.Provider value={recordGuard}>
    <FeatureFlagsProvider flags={{ aiImportEnabled, reportImageRecoveryEnabled }}>
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden', bgcolor: 'background.default' }}>
      <IdleTimeout />
      <TopAppBar
        key={userId ?? 'session-fallback'}
        orgList={orgList}
        currentOrg={currentOrg}
        switchOrg={switchOrg}
        onMenuClick={handleMenuClick}
        showMenuButton={isMobile}
        userId={userId}
      />

      <Box sx={{ display: 'flex', flexGrow: 1, overflow: 'hidden' }}>
        {/* デスクトップ：常時表示のナビ */}
        <Box sx={{
          width: sidebarWidth,
          flexShrink: 0,
          display: { xs: 'none', md: 'block' },
          borderRight: '1px solid',
          borderColor: 'divider',
          height: '100%',
          transition: 'width 0.2s ease',
        }}>
          <NavDrawer currentOrg={currentOrg} workspaceSelectionPending={workspaceSelectionPending} sidebarOpen={sidebarOpen} onToggle={handleSidebarToggle} aiImportEnabled={aiImportEnabled} />
        </Box>

        {/* モバイル：一時的なドロワー */}
        <Drawer
          variant="temporary"
          slotProps={{ paper: { 'aria-label': 'メニュー' } }}
          open={mobileOpen}
          onClose={handleMobileClose}
          ModalProps={{ keepMounted: true }}
          sx={{ display: { xs: 'block', md: 'none' }, '& .MuiDrawer-paper': { width: SIDEBAR_WIDTH } }}
        >
          <NavDrawer currentOrg={currentOrg} workspaceSelectionPending={workspaceSelectionPending} onClose={handleMobileClose} aiImportEnabled={aiImportEnabled} />
        </Drawer>

        <Box
          component="main"
          sx={{
            flexGrow: 1,
            bgcolor: 'background.default',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          {workspaceSelectionPending ? (
            <Box role="status" aria-label="事業所の選択状態を確認中" sx={{ m: 'auto' }}>
              <CircularProgress size={28} />
            </Box>
          ) : accessDenied ? (
            <Box maxWidth={560} mx="auto" mt={8} px={2} width="100%">
              <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => router.replace('/app')}>戻る</Button>}>
                この画面を表示する権限がありません。
              </Alert>
            </Box>
          ) : <React.Fragment key={JSON.stringify([userId, currentOrg?.id])}>{children}</React.Fragment>}
        </Box>
      </Box>
    </Box>
    </FeatureFlagsProvider>
    </RecordMenuGuardContext.Provider>
  );
}
