'use client';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useState } from 'react';
import {
  Box, Typography,
  Stack, CircularProgress, Alert,
} from '@/components/ui/mui';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';

import type { Workspace } from '@/context/WorkspaceContext';
import { PeopleDirectory, useDirectorySelection } from '@/features/people/PeopleDirectory';
import { useFetchData } from '@/hooks/useFetchData';
import { distinctLabel } from '@/features/attendance/settings';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/components/ui/ToastProvider';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton, AppDialog, AppTextField, EmptyState } from '@/components/ui';
import {
  getOrgRolesFull, createOrgRole, updateOrgRole, deleteOrgRole,
} from '@/app/actions/roles';
import RolePermissionsMatrix, { RolePermissionSummary } from '@/components/roles/RolePermissionsMatrix';
import ColorPresetPicker from '@/components/roles/ColorPresetPicker';
import type { RolePermissions } from '@/utils/permissions';
import { checkManagementPermission, EMPTY_PERMISSIONS, normalizePermissions } from '@/utils/permissions';

function isDangerousPermissions(permissions: RolePermissions) {
  const { accounts, roles, organizationDelete, ownerTransfer } = permissions.management;
  return accounts || roles || organizationDelete || ownerTransfer;
}

type OrgRole = {
  id: string;
  name: string;
  color: string | null;
  is_preset: boolean;
  permissions: RolePermissions;
};

// RLS permits account managers to read role links. Selecting a role never
// needs invitation codes, authentication emails or the entire account list.
function AssignedMembers({ orgId, roleId }: { orgId: string; roleId: string }) {
  const { data, loading, error, refetch } = useFetchData(async () => {
    const links = await supabase.from('organization_member_roles').select('user_id, organization_members!fk_member(id)')
      .eq('organization_id', orgId).eq('role_id', roleId);
    if (links.error) throw links.error;
    const ids = links.data.map(row => row.user_id);
    if (!ids.length) return [];
    const profiles = await supabase.from('profiles').select('id, name').in('id', ids);
    if (profiles.error) throw profiles.error;
    return profiles.data.flatMap(person => {
      const membership = links.data.find(row => row.user_id === person.id)?.organization_members;
      return membership ? [{ ...person, membershipId: membership.id }] : [];
    });
  }, [], true, undefined, orgId + ':' + roleId);
  if (loading) return <CircularProgress size={24} aria-label="割当先を確認中" />;
  if (error) return <Alert severity="warning" action={<AppButton variant="text" onClick={refetch}>再試行</AppButton>}>
    割当先を確認できませんでした。
  </Alert>;
  if (data.length === 0) return <Typography>割り当てられたアカウントはありません。</Typography>;
  return <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
    {data.map(person => <AppButton key={person.id} variant="outlined"
      href={'/app/accounts?member=' + encodeURIComponent(person.membershipId)}>{distinctLabel(person, data)}</AppButton>)}
  </Stack>;
}

export default function RoleManagementPanel({ currentOrg }: { currentOrg: Workspace }) {
  const { showToast } = useToast();
  const { selected, select } = useDirectorySelection('roles');
  const [search, setSearch] = useState('');
  const { data: roles, error: loadError, loading, refetch: fetchRoles } = useFetchData(async () => {
    const data = await readActionResult(getOrgRolesFull(currentOrg.id));
    return (data as unknown as OrgRole[]).map(role => ({ ...role, permissions: normalizePermissions(role.permissions) }));
  }, [], true, undefined, currentOrg.id);
  const term = search.normalize('NFKC').trim().toLowerCase();
  const visible = roles.filter(role => role.name.normalize('NFKC').toLowerCase().includes(term));
  const detail = roles.find(role => role.id === selected);
  const canAccessAccounts = checkManagementPermission(currentOrg.effectivePermissions, 'accounts');
  const restricted = currentOrg.role !== 'owner' && detail && isDangerousPermissions(detail.permissions);
  const [editRole, setEditRole] = useState<OrgRole | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [formName, setFormName] = useState('');
  const [formColor, setFormColor] = useState('#6366f1');
  const [formPerms, setFormPerms] = useState<RolePermissions>(EMPTY_PERMISSIONS);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<OrgRole | null>(null);

  const openCreate = () => {
    setIsNew(true);
    setEditRole(null);
    setFormName('');
    setFormColor('#6366f1');
    setFormPerms(normalizePermissions(EMPTY_PERMISSIONS));
  };

  const openEdit = (role: OrgRole) => {
    setIsNew(false);
    setEditRole(role);
    setFormName(role.name);
    setFormColor(role.color ?? '#6366f1');
    setFormPerms(normalizePermissions(role.permissions));
  };

  const handleSave = async () => {
    if (saving || !formName.trim()) return;
    setSaving(true);
    try {
      if (isNew) {
        const created = await readActionResult(createOrgRole(currentOrg.id, formName.trim(), formColor, formPerms));
        select(created.id);
        setSearch('');
        showToast('ロールを作成しました', 'success');
      } else if (editRole) {
        await readActionResult(updateOrgRole(currentOrg.id, editRole.id, { name: formName.trim(), color: formColor, permissions: formPerms }));
        showToast('ロールを更新しました', 'success');
      }
      setEditRole(null);
      setIsNew(false);
      await fetchRoles();
    } catch (e) {
      showToast(getActionErrorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (saving || !deleteTarget) return;
    setSaving(true);
    try {
      await readActionResult(deleteOrgRole(currentOrg.id, deleteTarget.id));
      showToast('ロールを削除しました', 'success');
      setDeleteTarget(null);
      select('');
      await fetchRoles();
    } catch (e) {
      showToast(getActionErrorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const list = <Stack spacing={1.5}>
    <AppTextField type="search" label="ロール名で検索" value={search} onChange={event => setSearch(event.target.value)}
      sx={{ maxWidth: '26rem' }} />
    {visible.length === 0 ? <EmptyState title={term ? '一致するロールがありません' : 'ロールがありません'} /> :
      <Stack component="ul" sx={{ p: 0, listStyle: 'none', '& > li + li': { borderTop: 1, borderColor: 'divider' } }}>
        {visible.map(role => <Stack key={role.id} component="li" direction="row">
          <AppButton variant="text" onClick={() => select(role.id)} aria-pressed={selected === role.id} data-person-row={role.id}>
            {distinctLabel(role, roles)}{role.is_preset ? '（標準）' : ''}
          </AppButton>
        </Stack>)}
      </Stack>}
  </Stack>;

  return (
    <Box>
      <Stack direction="row" flexWrap="wrap" useFlexGap justifyContent="space-between" alignItems="center" mb={2} gap={1}>
        <Typography component="h2" variant="subtitle1">ロール管理</Typography>
        <AppButton startIcon={<AddIcon />} onClick={openCreate} disabled={loading || !!loadError}>ロールを作成</AppButton>
      </Stack>

      {Boolean(loadError) && <Alert severity="error" sx={{ mb: 2 }}>
        {getActionErrorMessage(loadError)}
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <AppButton size="small" variant="outlined" intent="secondary" onClick={() => void fetchRoles()}>再試行</AppButton>
          {needsActionRecovery(loadError) && <RecoveryLogoutButton attemptClientLogout={false} />}
        </Stack>
      </Alert>}
      {loading ? <CircularProgress size={24} aria-label="ロールを読み込み中" /> : loadError == null && <>
        {selected && !detail && <Alert severity="warning">指定したロールを確認できません。一覧から選び直してください。</Alert>}
        <PeopleDirectory list={list} title={detail ? distinctLabel(detail, roles) : ''} selected={detail?.id ?? ''} onClose={() => select('')}>
          {detail && <Stack spacing={2} sx={{ maxWidth: '58rem' }}>
            {restricted ? <Typography variant="body2">このロールを編集・削除できるのはオーナーだけです。</Typography> :
              <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
                <AppButton startIcon={<EditIcon />} onClick={() => openEdit(detail)}>ロールを編集</AppButton>
                {!detail.is_preset && <AppButton startIcon={<DeleteIcon />} variant="text" intent="danger" onClick={() => setDeleteTarget(detail)}>ロールを削除</AppButton>}
              </Stack>}
            <Typography component="h3" variant="subtitle1">業務別の権限</Typography>
            <RolePermissionSummary value={detail.permissions} />
            <Typography variant="body2" color="text.secondary">勤怠管理・内勤承認・給与の権限はアカウントごとに設定します。</Typography>
            {canAccessAccounts && <>
              <Typography component="h3" variant="subtitle1">割当先のアカウント</Typography>
              <AssignedMembers key={detail.id} orgId={currentOrg.id} roleId={detail.id} />
            </>}
          </Stack>}
        </PeopleDirectory>
      </>}

      <AppDialog
        open={isNew || editRole !== null} loading={saving}
        onClose={() => { setIsNew(false); setEditRole(null); }}
        title={isNew ? '新規ロール作成' : 'ロール編集'}
        maxWidth="md"
        fullWidth
        contentSx={{ overflowX: 'auto' }}
        actions={(
          <>
            <AppButton intent="secondary" variant="text" disabled={saving} onClick={() => { setIsNew(false); setEditRole(null); }}>キャンセル</AppButton>
            <AppButton loading={saving} variant="contained" onClick={() => void handleSave()}>
              {isNew ? '作成' : '保存'}
            </AppButton>
          </>
        )}
        actionsSx={{
          flexDirection: { xs: 'column-reverse', sm: 'row' },
          alignItems: { xs: 'stretch', sm: 'center' },
          '& > :not(style)': {
            width: { xs: '100%', sm: 'auto' },
            m: { xs: 0, sm: undefined },
          },
        }}
      >
        <Stack spacing={2} sx={{ p: { xs: 0, sm: 1 }, minWidth: 0 }}>
          <AppTextField
            label="ロール名"
            value={formName}
            onChange={e => setFormName(e.target.value)}
            required
            fullWidth
            size="small"
          />
          <Box>
            <Typography variant="caption" display="block" mb={0.5}>カラー</Typography>
            <ColorPresetPicker value={formColor} onChange={setFormColor} />
          </Box>
          <RolePermissionsMatrix isOwner={currentOrg.role === 'owner'} disabled={saving} value={formPerms} onChange={setFormPerms} />
        </Stack>
      </AppDialog>

      <AppDialog
        open={deleteTarget !== null} loading={saving}
        onClose={() => setDeleteTarget(null)}
        title="ロールを削除"
        actions={(
          <>
            <AppButton intent="secondary" variant="text" disabled={saving} onClick={() => setDeleteTarget(null)}>キャンセル</AppButton>
            <AppButton intent="danger" loading={saving} onClick={() => void handleDelete()}>削除</AppButton>
          </>
        )}
        actionsSx={{
          flexDirection: { xs: 'column-reverse', sm: 'row' },
          alignItems: { xs: 'stretch', sm: 'center' },
          '& > :not(style)': {
            width: { xs: '100%', sm: 'auto' },
            m: { xs: 0, sm: undefined },
          },
        }}
      >
        <Typography>
          「{deleteTarget?.name}」を削除しますか？このロールを付与されているメンバーの権限に影響します。
        </Typography>
      </AppDialog>
    </Box>
  );
}
