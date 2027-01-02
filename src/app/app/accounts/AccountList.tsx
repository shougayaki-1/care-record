'use client';

import { useId, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Alert, Box, Typography, Stack, IconButton, MenuItem, Menu, ListItemIcon, CircularProgress, Tab, Tabs } from '@/components/ui/mui';
import { AppButton, AppTextField, EmptyState, SectionCard, SelectField } from '@/components/ui';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import SyncAltIcon from '@mui/icons-material/SyncAlt';
import { PeopleDirectory, useDirectorySelection } from '@/features/people/PeopleDirectory';
import { distinctLabel } from '@/features/attendance/settings';
import type { AccountProfile, AccountsData } from './types';

type Props = Pick<AccountsData, 'accountList' | 'currentUserId' | 'staffLinks'> & {
  isFetching: boolean;
  canManageAccounts: boolean;
  canManageStaff?: boolean;
  canManageRoles?: boolean;
  isOwner: boolean;
  onEditRoles: (account: AccountProfile) => void;
  onRemove: (account: AccountProfile) => void;
  onAddOwner: (account: AccountProfile) => void;
  onCopyInvitation: (code: string) => void;
  toolbar?: ReactNode;
  renderAttendancePermissions?: (membershipId: string) => ReactNode;
};

function directoryId(account: AccountProfile) {
  return account.status === 'invited' ? account.id : account.membershipId ?? '';
}

function roles(account: AccountProfile) {
  return account.role === 'owner' ? 'オーナー' : account.roles.map(r => r.name).join('・') || '一般';
}

type DetailProps = Pick<Props, 'currentUserId' | 'canManageAccounts' | 'canManageRoles' | 'isOwner' |
  'onEditRoles' | 'onRemove' | 'onAddOwner' | 'onCopyInvitation' | 'renderAttendancePermissions'> & {
    account: AccountProfile;
    links: AccountsData['staffLinks'];
  };

function AccountDetail({ account, links, currentUserId, canManageAccounts, canManageRoles, isOwner,
  onEditRoles, onRemove, onAddOwner, onCopyInvitation, renderAttendancePermissions }: DetailProps) {
  const params = useSearchParams();
  const id = directoryId(account);
  const prefix = useId();
  const [pane, setPane] = useState(() => params?.get('member') === id && params.get('pane') === 'permissions' ? 'permissions' : 'basic');
  const [visitedPermissions, setVisitedPermissions] = useState(pane === 'permissions');
  const active = account.status === 'active' && pane === 'permissions' ? 'permissions' : 'basic';
  function changeTab(value: string) {
    setPane(value);
    if (value === 'permissions') setVisitedPermissions(true);
    if (window.location.pathname === '/app/accounts') {
      window.history.replaceState(null, '', '/app/accounts?' + new URLSearchParams({ member: id, pane: value }));
    }
  }
  return <Stack spacing={2} sx={{ minWidth: 0, maxWidth: '58rem' }}>
    {account.status === 'active' && <Tabs value={active} onChange={(_, value: string) => changeTab(value)}
      aria-label="アカウント詳細" variant="scrollable" allowScrollButtonsMobile sx={{ borderBottom: 1, borderColor: 'divider' }}>
      {[['basic', '基本情報'], ['permissions', '権限']].map(([value, label]) =>
        <Tab key={value} value={value} label={label} id={prefix + value} aria-controls={prefix + 'panel-' + value} />)}
    </Tabs>}
    <Box hidden={active !== 'basic'} {...(account.status === 'active' && {
      role: 'tabpanel', id: prefix + 'panel-basic', 'aria-labelledby': prefix + 'basic',
    })}>
      <Stack spacing={2}>
        <SectionCard>
          <Typography component="h3" variant="subtitle1" gutterBottom>基本情報</Typography>
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)', gap: 1.5, m: 0, overflowWrap: 'anywhere' }}>
            <Typography component="dt" variant="body2" color="text.secondary">事業所への参加</Typography>
            <Typography component="dd" sx={{ m: 0 }}>{account.status === 'invited' ? '招待中' : '所属中'}</Typography>
            <Typography component="dt" variant="body2" color="text.secondary">メールアドレス</Typography>
            <Typography component="dd" sx={{ m: 0 }}>{account.status === 'active' ? account.email || 'メールアドレス非公開' : 'ログイン登録待ち'}</Typography>
            <Typography component="dt" variant="body2" color="text.secondary">業務ロール</Typography>
            <Typography component="dd" sx={{ m: 0 }}>{roles(account)}</Typography>
          </Box>
        </SectionCard>
        <SectionCard>
          <Stack spacing={1.5} alignItems="flex-start">
            <Typography component="h3" variant="subtitle1">職員との連携</Typography>
            {account.status === 'invited' && <Typography>{account.staffName ? account.staffName + '（参加後に連携）' : '連携予定なし'}</Typography>}
            {account.status === 'active' && !links && <Typography>職員との連携状況を表示できません。</Typography>}
            {links?.map(person => <AppButton key={person.id} variant="text" intent="secondary"
              href={'/app/staff?staff=' + encodeURIComponent(person.id) + '&pane=account'}>{distinctLabel(person, links)}の職員詳細</AppButton>)}
            {links?.length === 0 && <>
              <Typography>未連携</Typography>
              <AppButton variant="outlined" href={'/app/staff?link=' + encodeURIComponent(id)}>紐付ける職員を選択</AppButton>
            </>}
          </Stack>
        </SectionCard>
        {canManageAccounts && <SectionCard><Stack spacing={1.5} alignItems="flex-start">
          <Typography component="h3" variant="subtitle1">{account.status === 'invited' ? '招待の管理' : '事業所への参加'}</Typography>
          {account.status === 'invited' && account.invitation_code && <AppButton onClick={() => onCopyInvitation(account.invitation_code!)}>招待リンクを再コピー</AppButton>}
          <AppButton variant="text" intent="danger" disabled={account.role === 'owner' && !isOwner} onClick={() => onRemove(account)}>
            {account.status === 'active' ? '事業所から外す' : '招待を取り消す'}
          </AppButton>
        </Stack></SectionCard>}
      </Stack>
    </Box>
    {account.status === 'active' && <Box hidden={active !== 'permissions'} role="tabpanel" id={prefix + 'panel-permissions'} aria-labelledby={prefix + 'permissions'}>
      {(active === 'permissions' || visitedPermissions) && <Stack spacing={2}>
        <SectionCard><Stack spacing={1.5} alignItems="flex-start">
          <Typography component="h3" variant="subtitle1">業務ロール（通常の権限）</Typography>
          <Typography variant="body2" color="text.secondary">事業所での区分：{account.role === 'owner' ? 'オーナー' : 'メンバー'}</Typography>
          <Typography>割り当てられたロール：{roles(account)}</Typography>
          {canManageRoles && account.roles.map(role => <AppButton key={role.id} variant="text"
            href={'/app/settings/roles?role=' + encodeURIComponent(role.id)}>{role.name}の権限を確認</AppButton>)}
          {canManageAccounts && <AppButton variant="outlined" onClick={() => onEditRoles(account)}>ロールの割当を編集</AppButton>}
          {isOwner && account.role === 'member' && account.id !== currentUserId &&
            <AppButton variant="text" intent="secondary" onClick={() => onAddOwner(account)}>オーナーに追加</AppButton>}
        </Stack></SectionCard>
        {isOwner && <SectionCard>
          <Typography component="h3" variant="subtitle1" gutterBottom>勤怠・給与の個別担当範囲</Typography>
          {account.role === 'owner' ? <Typography>オーナーはこの事業所の全職員を管理できます。</Typography>
            : id ? renderAttendancePermissions ? renderAttendancePermissions(id)
              : <AppButton variant="outlined" href={'/app/accounts/attendance?member=' + encodeURIComponent(id)}>勤怠・給与の権限を設定</AppButton>
              : <Alert severity="warning">対象のアカウントを確認できません。</Alert>}
        </SectionCard>}
      </Stack>}
    </Box>}
  </Stack>;
}

export function AccountList({ accountList, currentUserId, staffLinks, isFetching, canManageAccounts, isOwner,
  canManageStaff, canManageRoles, onEditRoles, onRemove, onAddOwner, onCopyInvitation, toolbar, renderAttendancePermissions }: Props) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [menuId, setMenuId] = useState('');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const { selected, select } = useDirectorySelection('accounts');
  const selectedAccount = accountList.find(a => a.id === menuId);
  const detail = selected ? accountList.find(a => directoryId(a) === selected) : undefined;
  const handleMenuClose = () => setMenuAnchor(null);
  const copyInvitationLink = (code: string) => { onCopyInvitation(code); handleMenuClose(); };

  // Invitations carry a proposed staff ID. Active accounts are joined only
  // by an explicit user_id in this office's permitted roster.
  function linkedRows(account: AccountProfile) {
    return account.status === 'active' && canManageStaff ? staffLinks?.filter(row => row.user_id === account.id) : undefined;
  }
  function status(account: AccountProfile) {
    return account.status === 'invited' ? '招待中' : '所属中';
  }
  const term = search.normalize('NFKC').trim().toLowerCase();
  const matches = accountList.filter(row => (filter === 'all' || (filter === 'unlinked'
    ? linkedRows(row)?.length === 0 : row.status === filter))
    && (!term || [row.name, row.email, row.staffName, roles(row), ...linkedRows(row)?.map(p => p.name) ?? []]
      .some(value => value?.normalize('NFKC').toLowerCase().includes(term))));
  const detailLinks = detail && linkedRows(detail);

  if (isFetching) return <>{toolbar}<CircularProgress size={24} aria-label="アカウントを取得中" /></>;
  if (accountList.length === 0) return <>{toolbar}<EmptyState title="アカウントがありません" /></>;

  const list = <Stack spacing={1.5}>
    {toolbar}
    <Stack direction="row" useFlexGap gap={1.5} flexWrap="wrap" alignItems="center">
      <AppTextField label="氏名・メール・ロールで検索" type="search" value={search}
        sx={{ maxWidth: '26rem' }} onChange={event => setSearch(event.target.value)} />
      <SelectField label="所属状態" value={filter} onChange={setFilter} sx={{ maxWidth: '12rem' }}
        options={[{ value: 'all', label: 'すべて' }, { value: 'active', label: '所属中' }, { value: 'invited', label: '招待中' },
          ...canManageStaff && staffLinks ? [{ value: 'unlinked', label: '名簿未連携' }] : []]} />
      <Typography role="status" variant="body2">{matches.length}件</Typography>
    </Stack>
    {!matches.length && <Typography>一致するアカウントがありません</Typography>}
    <Stack component="ul" sx={{ p: 0, listStyle: 'none', '& > li + li': { borderTop: 1, borderColor: 'divider' } }}>
      {matches.map(account => {
        const name = distinctLabel(account, accountList);
        const proposed = account.status === 'invited' && account.staffName;
        return <Stack component="li" key={account.id} direction="row" alignItems="center">
          <AppButton variant="text" data-person-row={directoryId(account)} aria-pressed={selected === directoryId(account)}
            aria-label={name + 'のアカウント詳細'} onClick={() => select(directoryId(account))}>
            <Box component="span" sx={{ flex: 1, minWidth: 0, textAlign: 'start' }}>
              <Typography component="span">{name}{account.id === currentUserId && '（あなた）'}</Typography>
              <Typography component="span" variant="body2" display="block" color="text.secondary">
                {account.status === 'active' ? account.email || 'メールアドレス非公開' : '未登録'}
              </Typography>
              {proposed && <Typography component="span" variant="body2" display="block">名簿: {proposed}</Typography>}
            </Box>
            <Box component="span" sx={{ minWidth: 0, flex: 1, textAlign: 'end', typography: 'body2' }}>
              <Typography component="span" variant="body2" display="block">{status(account)}</Typography>
              {linkedRows(account)?.length === 0 && <Typography component="span" variant="body2" display="block" color="text.secondary">職員未連携</Typography>}
              <Typography component="span" variant="body2" display="block">{roles(account)}</Typography>
            </Box>
          </AppButton>
          {(canManageAccounts || account.id === currentUserId) && <IconButton
            aria-label={name + 'の操作'} aria-haspopup="menu" onClick={event => {
              setMenuAnchor(event.currentTarget); setMenuId(account.id);
            }}><MoreVertIcon fontSize="small" /></IconButton>}
        </Stack>;
      })}
    </Stack>
  </Stack>;
  return <>
    {selected && !detail && <Alert severity="warning">指定したアカウントを確認できません。一覧から選び直してください。</Alert>}
    <PeopleDirectory selected={detail ? directoryId(detail) : ''} title={detail ? distinctLabel(detail, accountList) : ''} list={list} onClose={() => select('')}>
      {detail && <AccountDetail key={directoryId(detail)} account={detail} links={detailLinks || undefined}
        currentUserId={currentUserId} canManageAccounts={canManageAccounts} canManageRoles={canManageRoles} isOwner={isOwner}
        onEditRoles={onEditRoles} onRemove={onRemove} onAddOwner={onAddOwner} onCopyInvitation={onCopyInvitation}
        renderAttendancePermissions={renderAttendancePermissions} />}
    </PeopleDirectory>
      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={handleMenuClose}>
          {selectedAccount?.status === 'invited' && selectedAccount.invitation_code && (
              <MenuItem onClick={() => copyInvitationLink(selectedAccount.invitation_code!)} sx={{ py: 1.5 }}>
                  <ListItemIcon><ContentCopyIcon fontSize="small" color="action" /></ListItemIcon>
                  招待リンクを再コピー
              </MenuItem>
          )}

          {canManageAccounts && selectedAccount?.status === 'active' && (
              <MenuItem onClick={() => { if (selectedAccount) onEditRoles(selectedAccount); handleMenuClose(); }} sx={{ py: 1.5 }}>
                  <ListItemIcon><SyncAltIcon fontSize="small" color="primary" /></ListItemIcon>
                  権限を変更
              </MenuItem>
          )}

          {isOwner && selectedAccount?.status === 'active' && selectedAccount.role === 'member' && selectedAccount.id !== currentUserId && (
              <MenuItem onClick={() => {
                  onAddOwner(selectedAccount);
                  handleMenuClose();
              }} sx={{ py: 1.5 }}>
                  <ListItemIcon><PersonAddIcon fontSize="small" color="primary" /></ListItemIcon>
                  オーナーに追加
              </MenuItem>
          )}

          <MenuItem disabled={selectedAccount?.role === 'owner' && !isOwner} onClick={() => { if (selectedAccount) onRemove(selectedAccount); handleMenuClose(); }} sx={{ color: 'error.main', py: 1.5 }}>
              <ListItemIcon><DeleteIcon fontSize="small" color="error" /></ListItemIcon>
              {selectedAccount?.status === 'active' ? '事業所から外す' : '招待を取り消す'}
          </MenuItem>
      </Menu>

  </>;
}
