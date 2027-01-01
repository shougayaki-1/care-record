'use client';

import { useState } from 'react';
import { Alert, Box, Typography, Stack, IconButton, MenuItem, Menu, ListItemIcon, CircularProgress } from '@/components/ui/mui';
import { AppButton, AppTextField, EmptyState, SelectField } from '@/components/ui';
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
};

function directoryId(account: AccountProfile) {
  return account.status === 'invited' ? account.id : account.membershipId ?? '';
}

function roles(account: AccountProfile) {
  return account.role === 'owner' ? 'オーナー' : account.roles.map(r => r.name).join('・') || '一般';
}

export function AccountList({ accountList, currentUserId, staffLinks, isFetching, canManageAccounts, isOwner,
  canManageStaff, canManageRoles, onEditRoles, onRemove, onAddOwner, onCopyInvitation }: Props) {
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
    if (account.status === 'invited') return '招待中';
    return linkedRows(account)?.length === 0 ? '所属中・名簿未連携' : '所属中';
  }
  const term = search.normalize('NFKC').trim().toLowerCase();
  const matches = accountList.filter(row => (filter === 'all' || (filter === 'unlinked'
    ? linkedRows(row)?.length === 0 : row.status === filter))
    && (!term || [row.name, row.email, row.staffName, roles(row), ...linkedRows(row)?.map(p => p.name) ?? []]
      .some(value => value?.normalize('NFKC').toLowerCase().includes(term))));
  const detailLinks = detail && linkedRows(detail);

  if (isFetching) return <CircularProgress size={24} aria-label="アカウントを取得中" />;
  if (accountList.length === 0) return <EmptyState title="アカウントがありません" />;

  const list = <Stack spacing={1.5}>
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
              {status(account)}<br />{roles(account)}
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
      {detail && <Stack spacing={2} alignItems="flex-start">
        <Typography>{status(detail)}　{detail.status === 'active' ? detail.email || 'メールアドレス非公開' : 'ログイン登録待ち'}</Typography>
        <Stack spacing={1} alignItems="flex-start">
          <Typography component="h3" variant="subtitle1">職員名簿との紐付け</Typography>
          {detail.status === 'invited' && <Typography>{detail.staffName ? detail.staffName + '（参加後に連携）' : '紐付けなし'}</Typography>}
          {detail.status === 'active' && !detailLinks && <Typography>名簿の連携状況を表示できません。</Typography>}
          {detailLinks?.map(person => <AppButton key={person.id} variant="outlined"
            href={'/app/staff?staff=' + encodeURIComponent(person.id) + '&pane=account'}>{distinctLabel(person, detailLinks)}の職員詳細</AppButton>)}
          {detailLinks?.length === 0 && <AppButton variant="outlined"
            href={'/app/staff?link=' + encodeURIComponent(directoryId(detail))}>紐付ける職員を選択</AppButton>}
        </Stack>
        <Stack spacing={1} alignItems="flex-start">
          <Typography component="h3" variant="subtitle1">ロールと業務別権限</Typography>
          <Typography>{roles(detail)}</Typography>
          {canManageRoles && detail.roles.map(role => <AppButton key={role.id} variant="text"
            href={'/app/settings/roles?role=' + encodeURIComponent(role.id)}>{role.name}の権限を確認</AppButton>)}
          {isOwner && detail.status === 'active' && detail.role !== 'owner' && <AppButton variant="outlined"
            href={'/app/accounts/attendance?member=' + encodeURIComponent(directoryId(detail))}>勤怠・給与の権限を設定</AppButton>}
        </Stack>
        {canManageAccounts && <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
          {detail.status === 'active' && <AppButton onClick={() => onEditRoles(detail)}>権限を変更</AppButton>}
          {detail.status === 'invited' && detail.invitation_code && <AppButton onClick={() => onCopyInvitation(detail.invitation_code!)}>招待リンクを再コピー</AppButton>}
          {isOwner && detail.status === 'active' && detail.role === 'member' && detail.id !== currentUserId &&
            <AppButton variant="outlined" onClick={() => onAddOwner(detail)}>オーナーに追加</AppButton>}
          <AppButton variant="text" intent="danger" disabled={detail.role === 'owner' && !isOwner} onClick={() => onRemove(detail)}>
            {detail.status === 'active' ? 'アカウントを削除' : '招待を取り消す'}
          </AppButton>
        </Stack>}
      </Stack>}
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
              {selectedAccount?.status === 'active' ? 'アカウントを削除' : '招待を取り消す'}
          </MenuItem>
      </Menu>

  </>;
}
