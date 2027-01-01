'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from './RecordMenuLink';
import { RecordMenuGuardContext, createRecordMenuGuard } from '@/context/RecordMenuGuard';
import {
  Box, CircularProgress, Avatar, Tooltip, IconButton, Divider, List, ListItem, ListItemButton,
  ListItemIcon, ListItemText, Typography, Drawer, useMediaQuery, Collapse, Badge,
  Alert, AppBar, Toolbar, Button, Menu, MenuItem, Autocomplete, InputAdornment
} from '@/components/ui/mui';
import { useTheme } from '@mui/material/styles';
import { designTokens } from '@/theme';
import MenuIcon from '@mui/icons-material/Menu';
import SearchIcon from '@mui/icons-material/Search';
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

import { AttendanceMenuScope, useAttendanceMenu } from '@/features/attendance/AttendanceNavigation';
import { AppButton, AppTextField, revealCurrentLink } from '@/components/ui';
import { destinations, home } from '@/features/attendance/navigation';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';

function subscribeSidebar(onChange: () => void) {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
}

function sidebarPreference() {
  try { return window.localStorage.getItem('care-record-sidebar-open') !== 'false'; }
  catch { return true; }
}

const SIDEBAR_WIDTH = 246;
const SIDEBAR_COLLAPSED_WIDTH = 72;
const REALTIME_JOIN_GRACE_MS = 1_000;

const peopleViews = [
  { area: 'staffs', href: '/app/staff', label: '職員' },
  { area: 'accounts', href: '/app/accounts', label: 'アカウント' },
  { area: 'roles', href: '/app/settings/roles', label: 'ロール・権限' },
] as const;

function PeopleNavigation({ workspace, path }: { workspace: Workspace; path: string }) {
  if (!peopleViews.some(view => view.href === path)) return null;
  return <Box component="nav" aria-label="職員・アカウント管理" sx={{
    display: 'flex', flexShrink: 0, overflowX: 'auto', px: 1.5, py: 0.75, gap: 0.5, borderBottom: 1, borderColor: 'divider',
  }}>
    {peopleViews.filter(view => checkManagementPermission(workspace.effectivePermissions, view.area)).map(view => {
      const active = path === view.href;
      return <AppButton key={view.area} ref={active ? revealCurrentLink : undefined} LinkComponent={Link} href={view.href} variant="text"
        intent={active ? 'primary' : 'secondary'} aria-current={active ? 'page' : undefined}
        sx={{ px: 2, minHeight: 44, flexShrink: 0, whiteSpace: 'nowrap',
          ...(active && { bgcolor: 'background.tint', color: 'primary.dark' }) }}>
        {view.label}
      </AppButton>;
    })}
  </Box>;
}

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
  orgList, currentOrg, switchOrg, onMenuClick, showMenuButton, userId, setSearchAnchor
}: {
  orgList: Workspace[],
  currentOrg: Workspace | null,
  switchOrg: (id: string) => void,
  onMenuClick: () => void,
  showMenuButton: boolean,
  userId: string | null,
  setSearchAnchor: (node: HTMLDivElement | null) => void,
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
      <Toolbar sx={{ gap: { xs: 0.5, sm: 1.5 }, px: { xs: 1, sm: 2 }, minHeight: { xs: 56, sm: 68 } }}>
        {showMenuButton && (
          <IconButton edge="start" onClick={onMenuClick} sx={{ mr: 1 }} aria-label="メニューを開く">
            <MenuIcon />
          </IconButton>
        )}

        <Box sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center', gap: 1, flexShrink: 0, mr: 1 }}>
          <BusinessIcon aria-hidden sx={{ color: 'primary.main', fontSize: 22 }} />
          <Typography variant="h6" noWrap sx={{ fontWeight: 600, fontSize: '1.2rem', letterSpacing: '-0.035em' }}>
            CareRecord
          </Typography>
        </Box>

        {/* 組織切替ドロップダウン */}
        <Button
          onClick={(e) => setOrgAnchor(e.currentTarget)}
          startIcon={<BusinessIcon />}
          endIcon={<ExpandMore />}
          sx={{
            color: 'text.primary',
            bgcolor: 'background.muted',
            '&:hover': { bgcolor: 'background.tint' },
            textTransform: 'none',
            px: { xs: 1, sm: 1.5 },
            minWidth: 0,
            maxWidth: { xs: 150, sm: 280 },
            '& .MuiButton-startIcon': { color: 'text.secondary', display: { xs: 'none', sm: 'flex' } }
          }}
        >
          <Typography noWrap sx={{ fontWeight: 500, fontSize: '0.95rem' }}>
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

        <Box ref={setSearchAnchor} sx={{ flexGrow: 1, minWidth: 0, display: { xs: 'none', md: 'flex' }, justifyContent: 'center' }} />
        <Box sx={{ display: { xs: 'block', md: 'none' }, flexGrow: 1 }} />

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
              fontWeight: 500,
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
            <Avatar src={avatarUrl} sx={{ width: 32, height: 32, bgcolor: 'background.default', color: 'text.secondary', border: 1, borderColor: 'divider', fontSize: '0.875rem' }}>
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
          slotProps={{ paper: { sx: { minWidth: 'min(260px, calc(100vw - 24px))', maxWidth: 'calc(100vw - 24px)', borderRadius: '20px', mt: 0.75, '& .MuiMenu-list': { px: 1, py: 1 }, '& .MuiMenuItem-root': { borderRadius: '999px', minHeight: 48 }, '& .MuiDivider-root': { mx: 1, my: 0.5 } } } }}
        >
          <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Avatar src={avatarUrl} sx={{ width: 40, height: 40, bgcolor: 'primary.main' }}>
              {userName ? userName.slice(0, 1) : 'U'}
            </Avatar>
            <Box sx={{ overflow: 'hidden' }}>
              <Typography fontWeight={500} fontSize="1rem" noWrap>{userName || 'アカウント'}</Typography>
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

type MenuEntry = { label: string; icon: React.ReactNode; path: string; target?: '_blank' };
const manualEntry: MenuEntry = { label: 'マニュアル', icon: <MenuBookIcon fontSize="small" />, path: '/manual', target: '_blank' };
type MenuGroup = { title: string; entries: MenuEntry[]; expandable?: boolean };

// Both the drawer and the search use exactly the same existing menu decisions.
// Search never performs another data read or substitutes for a route guard.
function authorizedMenu(currentOrg: Workspace, attendance: ReturnType<typeof useAttendanceMenu>,
  aiImportEnabled: boolean, workspaceSelectionPending?: boolean) {
  const canViewShiftManagement = currentOrg.effectivePermissions.shifts.view === 'all';
  const canViewReports = checkManagementPermission(currentOrg.effectivePermissions, 'reports');
  const canManageOrganization = checkManagementPermission(currentOrg.effectivePermissions, 'organization')
    || checkManagementPermission(currentOrg.effectivePermissions, 'integrations')
    || checkManagementPermission(currentOrg.effectivePermissions, 'organizationDelete')
    || checkManagementPermission(currentOrg.effectivePermissions, 'ownerTransfer');
  const canManageClients = checkManagementPermission(currentOrg.effectivePermissions, 'clients');
  const canViewAuditLogs = !workspaceSelectionPending && checkManagementPermission(currentOrg.effectivePermissions, 'auditLogs');
  const canViewBackup = !workspaceSelectionPending && checkManagementPermission(currentOrg.effectivePermissions, 'backupStatus');
  const peopleHref = peopleViews.find(view => checkManagementPermission(currentOrg.effectivePermissions, view.area))?.href;
  const hasWork = attendance?.paths.has(destinations.work);
  const hasPay = attendance?.paths.has(destinations.payroll);
  const hasSelf = attendance?.paths.has(destinations.self);
  const hasSettings = attendance?.paths.has(destinations.settings);
  const showManagement = canManageOrganization || canManageClients || peopleHref
    || canViewReports || canViewAuditLogs || canViewBackup || hasWork || hasPay || hasSettings;

  const entry = (label: string, icon: React.ReactNode, path: string): MenuEntry => ({ label, icon, path });
  const groups: MenuGroup[] = [
    { title: '記録', entries: [
      entry('記録を作成', <EditNoteIcon fontSize="small" />, '/app/record'),
      ...(aiImportEnabled ? [entry('AI一括取込', <AutoFixHighIcon fontSize="small" />, '/app/ai-import')] : []),
      entry('内勤を記録', <WorkHistoryIcon fontSize="small" />, '/app/internal-work'),
      entry('自分の履歴', <HistoryIcon fontSize="small" />, '/app/history'),
      ...(currentOrg.effectivePermissions.records.view !== 'none' && currentOrg.effectivePermissions.records.edit !== 'none'
        ? [entry('保存した訂正案', <HistoryIcon fontSize="small" />, '/app/mcp-record-corrections')] : []),
    ] },
    { title: '勤怠・シフト', entries: [
      ...(attendance?.failed ? [entry('勤怠・給与を再確認', <WorkHistoryIcon fontSize="small" />, home)] : []),
      ...(hasSelf ? [entry('マイ勤怠', <WorkHistoryIcon fontSize="small" />, destinations.self)]
        : [entry('自分のシフト', <EditNoteIcon fontSize="small" />, '/app/shifts/my')]),
      ...(canViewShiftManagement ? [entry('シフト管理', <CalendarMonthIcon fontSize="small" />, '/app/shifts/manage')] : []),
    ] },
  ];
  if (canViewReports) groups.push(
    { title: '提供記録一覧', expandable: true, entries: [
      entry('全件表示', <TagIcon fontSize="small" />, '/app/reports'),
      entry('未承認・差戻し', <WarningAmberIcon fontSize="small" />, '/app/reports?status=unapproved'),
      entry('AI送信・要確認', <AutoFixHighIcon fontSize="small" />, '/app/ai-candidates'),
      entry('今月の記録', <CalendarMonthIcon fontSize="small" />, '/app/reports?period=current_month'),
    ] },
    { title: '帳票', entries: [entry('帳票・出力', <ArticleIcon fontSize="small" />, '/app/reports?view=export')] },
  );
  if (showManagement) groups.push({ title: '管理', entries: [
    ...(hasWork ? [entry('勤怠管理', <WorkHistoryIcon fontSize="small" />, destinations.work)] : []),
    ...(hasPay ? [entry('給与管理', <PaymentsOutlinedIcon fontSize="small" />, destinations.payroll)] : []),
    ...(peopleHref ? [entry('職員・アカウント管理', <BadgeIcon fontSize="small" />, peopleHref)] : []),
    ...(canManageClients ? [entry('利用者管理', <PeopleIcon fontSize="small" />, '/app/clients')] : []),
    ...(canViewReports ? [entry('統計・予実管理', <AssessmentIcon fontSize="small" />, '/app/statistics')] : []),
    ...(canManageOrganization ? [entry('事業所設定', <BusinessIcon fontSize="small" />, '/app/settings')] : []),
    ...(hasSettings ? [entry('勤怠・給与設定', <SettingsIcon fontSize="small" />, destinations.settings)] : []),
    ...(canViewAuditLogs ? [entry('ログ', <ListAltIcon fontSize="small" />, '/app/logs')] : []),
    ...(canViewBackup ? [entry('バックアップ閲覧', <BackupIcon fontSize="small" />, '/app/backup')] : []),
  ] });
  return { groups, peopleHref, footer: manualEntry };
}

function MenuSearch({ currentOrg, workspaceSelectionPending, aiImportEnabled }: {
  currentOrg: Workspace | null; workspaceSelectionPending?: boolean; aiImportEnabled: boolean;
}) {
  const attendance = useAttendanceMenu();
  const router = useRouter();
  const recordGuard = React.useContext(RecordMenuGuardContext);
  const [query, setQuery] = useState('');
  if (!currentOrg || workspaceSelectionPending) return null;
  const { groups, footer } = authorizedMenu(currentOrg, attendance, aiImportEnabled, workspaceSelectionPending);
  const options = [...groups.flatMap(group => group.entries.map(item => ({ ...item, group: group.title }))),
    { ...footer, group: 'ヘルプ' }];
  return <Autocomplete
    value={null}
    inputValue={query}
    onInputChange={(_, text) => setQuery(text)}
    options={options}
    getOptionLabel={item => item.label}
    getOptionKey={item => item.path}
    groupBy={item => item.group}
    filterOptions={(items, { inputValue }) => {
      const search = inputValue.normalize('NFKC').trim().toLocaleLowerCase('ja');
      return items.filter(item => (item.group + ' ' + item.label).normalize('NFKC').toLocaleLowerCase('ja').includes(search));
    }}
    onChange={(_, item) => {
      if (item && options.some(option => option.path === item.path)) {
        const path = attendance?.lists[item.path] ?? item.path;
        if (item.target === '_blank') window.open(path, '_blank', 'noopener,noreferrer');
        else if (!recordGuard?.shouldBlock(path)) router.push(path);
        setQuery('');
      }
    }}
    noOptionsText="該当するメニューがありません"
    forcePopupIcon={false}
    sx={{ width: '100%', maxWidth: '38rem', mx: 2,
      '& .MuiOutlinedInput-root': { minHeight: 48, bgcolor: 'background.muted' },
      '& input::placeholder': { color: 'text.secondary', opacity: 1 },
      '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
      '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'divider' },
      '& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'primary.main' },
    }}
    renderInput={params => <AppTextField {...params} placeholder="メニューを検索"
      slotProps={{
        htmlInput: { ...params.inputProps, 'aria-label': 'メニューを検索' },
        input: { ...params.InputProps, startAdornment: <InputAdornment position="start">
          <SearchIcon fontSize="small" aria-hidden />
        </InputAdornment> },
      }} />}
    renderOption={(props, item) => {
      const { key, ...optionProps } = props;
      return <li key={key} {...optionProps}><Box sx={{ display: 'flex', color: 'text.secondary', mr: 1.5 }}>{item.icon}</Box>{item.label}</li>;
    }}
  />;
}

// 事業所別の権限と、本人・担当範囲の許可された入口を分ける。
const NavDrawer = React.memo(function NavDrawer({
  currentOrg,
  workspaceSelectionPending,
  onClose,
  sidebarOpen = true,
  onToggle,
  aiImportEnabled,
  openReports,
  onToggleReports,
}: {
  currentOrg: Workspace | null,
  workspaceSelectionPending?: boolean,
  onClose?: () => void,
  sidebarOpen?: boolean,
  onToggle?: () => void,
  aiImportEnabled: boolean,
  openReports: boolean,
  onToggleReports: () => void,
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const attendance = useAttendanceMenu();
  const reportsId = React.useId();

  if (!currentOrg) return null;

  // Match the title precedence in ReportsClientPage. Shift-specific lists
  // have no corresponding drawer link. Dates, sorting and other filters do
  // not change the current navigation destination.
  let activeHref: string | null = pathname;
  if (pathname.startsWith(destinations.self + '/')) activeHref = destinations.self;
  if (pathname.startsWith(destinations.settings + '/')) activeHref = destinations.settings;
  if (pathname.startsWith('/app/clients/')) activeHref = '/app/clients';
  if (pathname === '/app/reports') {
    if (searchParams.get('view') === 'export') activeHref = '/app/reports?view=export';
    else if (searchParams.get('shiftId')) activeHref = null;
    else if (searchParams.get('period') === 'current_month') activeHref = '/app/reports?period=current_month';
    else if (searchParams.get('status') === 'unapproved') activeHref = '/app/reports?status=unapproved';
  }

  const { groups, peopleHref, footer } = authorizedMenu(currentOrg, attendance, aiImportEnabled, workspaceSelectionPending);
  if (peopleHref && (pathname.startsWith('/app/staff') || pathname.startsWith('/app/accounts')
    || pathname === '/app/settings/roles')) activeHref = peopleHref;

  const categoryStyle = {
    px: 2.5, pt: sidebarOpen ? 1.75 : 1, pb: sidebarOpen ? 0.75 : 0,
    fontSize: '0.875rem', fontWeight: 500, color: 'text.secondary',
    opacity: sidebarOpen ? 1 : 0, height: sidebarOpen ? 'auto' : 8, overflow: 'hidden',
  };

  const itemStyle = (active: boolean) => ({
    mx: sidebarOpen ? 1.5 : 0.75, px: sidebarOpen ? 1.5 : 0, py: 0.5, minWidth: 0, borderRadius: designTokens.radius.capsule,
    justifyContent: sidebarOpen ? 'flex-start' : 'center',
    minHeight: 48, '@media (any-pointer: coarse), (hover: none)': { minHeight: 48 },
    color: active ? 'primary.dark' : 'text.primary',
    bgcolor: active ? 'background.tint' : 'transparent',
    '@media (forced-colors: active)': active ? {
      '&::after': { content: '""', position: 'absolute', inset: 2,
        border: '2px solid Highlight', borderRadius: 'inherit', pointerEvents: 'none' },
    } : {},
    '&:hover': { bgcolor: active ? 'background.tint' : 'background.muted' },
    '& .MuiListItemIcon-root': {
      color: active ? 'primary.main' : 'text.secondary', minWidth: sidebarOpen ? 30 : 0,
      '& svg': { fontSize: '1.25rem' },
    },
    '& .MuiListItemText-primary': { fontSize: '1rem', fontWeight: active ? 600 : 400, overflowWrap: 'anywhere' },
  });

  const textProps = { sx: { display: sidebarOpen ? 'block' : 'none', minWidth: 0 } };
  const navButton = (label: string, icon: React.ReactNode, path: string) => {
    const active = path === activeHref;
    return (
      <ListItem key={path} disablePadding>
        <Tooltip title={sidebarOpen ? '' : label} placement="right" arrow>
          <ListItemButton component={Link} href={attendance?.lists[path] ?? path}
            aria-label={label} aria-current={active ? 'page' : undefined} onClick={onClose} sx={itemStyle(active)}>
            <ListItemIcon>{icon}</ListItemIcon>
            <ListItemText primary={label} {...textProps} />
          </ListItemButton>
        </Tooltip>
      </ListItem>
    );
  };

  return (
    <Box component="nav" aria-label="業務メニュー" sx={{
      width: sidebarOpen ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH,
      bgcolor: 'background.paper',
      borderRight: { xs: 0, md: '1px solid var(--mui-palette-divider)' },
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      overflowX: 'hidden',
      overflowY: 'auto',
      transition: 'width 0.2s ease',
    }}>
      <Box sx={{ flexGrow: 1, py: 0.5 }}>
        {groups.map(group => <React.Fragment key={group.title}>
          {group.expandable ? <>
            {sidebarOpen ? <Box component="button" type="button" aria-expanded={openReports} aria-controls={reportsId}
              onClick={onToggleReports} sx={{
                ...categoryStyle, minHeight: 40, display: 'flex', alignItems: 'center', width: '100%', border: 0,
                bgcolor: 'transparent', fontFamily: 'inherit', cursor: 'pointer',
                '&:hover': { color: 'text.primary' },
                '&:focus-visible': { outline: '2px solid currentColor', outlineOffset: -2 },
              }}>
              {group.title}
              {openReports ? <ExpandLess fontSize="small" sx={{ ml: 'auto' }} /> : <ExpandMore fontSize="small" sx={{ ml: 'auto' }} />}
            </Box> : <Box sx={categoryStyle} />}
            <Box id={reportsId}>
              <Collapse in={!sidebarOpen || openReports} timeout="auto" unmountOnExit>
                <List disablePadding>{group.entries.map(item => navButton(item.label, item.icon, item.path))}</List>
              </Collapse>
            </Box>
          </> : <>
            <Typography sx={categoryStyle}>{group.title}</Typography>
            <List disablePadding>{group.entries.map(item => navButton(item.label, item.icon, item.path))}</List>
          </>}
        </React.Fragment>)}
      </Box>
      <Box sx={{ borderTop: '1px solid', borderColor: 'divider', p: 1 }}>
        <List disablePadding>
          <ListItem disablePadding>
            <Tooltip title={sidebarOpen ? '' : footer.label} placement="right" arrow>
              <ListItemButton
                component="a"
                aria-label={footer.label}
                href={footer.path}
                target={footer.target}
                rel="noreferrer"
                sx={itemStyle(false)}
              >
                <ListItemIcon>{footer.icon}</ListItemIcon>
                <ListItemText primary={footer.label} {...textProps} />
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
  const [searchAnchor, setSearchAnchor] = useState<HTMLDivElement | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const storedOpen = React.useSyncExternalStore(subscribeSidebar, sidebarPreference, () => true);
  const [sidebarOverride, setSidebarOpen] = useState<boolean>();
  const sidebarOpen = sidebarOverride ?? storedOpen;
  const { orgList, currentOrg, switchOrg, userId, workspaceSelectionPending } = useWorkspace();
  const [openReports, setOpenReports] = useState(true);
  const drawer = {
    currentOrg, workspaceSelectionPending, aiImportEnabled, openReports,
    onToggleReports: () => setOpenReports(open => !open),
  };
  const sidebarWidth = sidebarOpen ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH;
  const handleMenuClick = useCallback(() => setMobileOpen(true), []);
  const handleMobileClose = useCallback(() => setMobileOpen(false), []);
  function handleSidebarToggle() {
    setSidebarOpen(!sidebarOpen);
    try {
      window.localStorage.setItem('care-record-sidebar-open', String(!sidebarOpen));
    } catch { /* Keep using the in-memory preference. */ }
  }
  const matchedRoute = PROTECTED_MANAGEMENT_ROUTES.find(({ prefix }) => pathname.startsWith(prefix));
  // Result notifications link to the requester's own report request. The page
  // limits member reads to one ID. The session Action and RLS authorize rows.
  const deletionResultPage = pathname === '/app/reports/deletion-requests';
  const shiftAccessDenied = Boolean(
    currentOrg && pathname.startsWith('/app/shifts/manage') && currentOrg.effectivePermissions.shifts.view !== 'all'
  );
  const settingsAccessDenied = Boolean(
    currentOrg && pathname.startsWith('/app/settings') && pathname !== '/app/settings/roles' && !(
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
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100dvh', overflow: 'hidden', bgcolor: 'background.paper' }}>
      <IdleTimeout />
      <TopAppBar
        key={userId ?? 'session-fallback'}
        orgList={orgList}
        currentOrg={currentOrg}
        switchOrg={switchOrg}
        onMenuClick={handleMenuClick}
        showMenuButton={isMobile}
        userId={userId}
        setSearchAnchor={setSearchAnchor}
      />

      <AttendanceMenuScope visible={!isMobile || mobileOpen}>
      {searchAnchor && !isMobile && createPortal(<MenuSearch currentOrg={currentOrg}
        workspaceSelectionPending={workspaceSelectionPending} aiImportEnabled={aiImportEnabled} />, searchAnchor)}
      <Box sx={{ display: 'flex', flexGrow: 1, minHeight: 0, minWidth: 0 }}>
        {isMobile ? (
          <Drawer variant="temporary" slotProps={{ paper: { 'aria-label': 'メニュー' } }}
            open={mobileOpen} onClose={handleMobileClose}
            sx={{ '& .MuiDrawer-paper': { width: SIDEBAR_WIDTH, maxWidth: '100%' } }}>
            <NavDrawer {...drawer} onClose={handleMobileClose} />
          </Drawer>
        ) : (
          <Box sx={{ width: sidebarWidth, flexShrink: 0, height: '100%' }}>
            <NavDrawer {...drawer} sidebarOpen={sidebarOpen} onToggle={handleSidebarToggle} />
          </Box>
        )}

        <Box
          component="main"
          sx={{
            flexGrow: 1, minWidth: 0, minHeight: 0,
            bgcolor: 'background.paper',
            border: 0,
            mr: 0, mb: 0,
            alignSelf: 'stretch',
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
          ) : <React.Fragment key={JSON.stringify([userId, currentOrg?.id])}>
            {currentOrg && <PeopleNavigation workspace={currentOrg} path={pathname} />}
            {children}
          </React.Fragment>}
        </Box>
      </Box>
      </AttendanceMenuScope>
    </Box>
    </FeatureFlagsProvider>
    </RecordMenuGuardContext.Provider>
  );
}
