'use client';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { checkManagementPermission } from '@/utils/permissions';
import { Alert, Typography } from '@/components/ui/mui';
import { AppButton, PageToolbar } from '@/components/ui';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import { useToast } from '@/components/ui/ToastProvider';
import type { Workspace } from '@/context/WorkspaceContext';
import type { AccountsData, AccountProfile } from './types';
import { AccountList } from './AccountList';
import { InvitationDialog } from './InvitationDialog';
import { MemberRoleDialog } from './MemberRoleDialog';
import { AccountRemovalDialog } from './AccountRemovalDialog';
import { useOwnerAddFlow } from './useOwnerAddFlow';
import { AttendanceSettingsPanel } from '@/features/attendance/AttendanceSettingsPanel';

type Props = { currentOrg: Workspace; data: AccountsData; isFetching: boolean; onSuccess: () => Promise<void>; refreshWorkspace: () => Promise<void> };
export function AccountOperations({ currentOrg, data, isFetching, onSuccess, refreshWorkspace }: Props) {
  const params = useSearchParams();
  const canManageStaff = checkManagementPermission(currentOrg.effectivePermissions, 'staffs');
  const canManageRoles = checkManagementPermission(currentOrg.effectivePermissions, 'roles');
  const [requested, setRequested] = useState(() => {
    if (!canManageStaff || ['stepup', 'action', 'reauthOrg'].some(key => params?.has(key))) return null;
    return params?.get('inviteStaff') ?? null;
  });
  const candidate = data.inviteStaffCandidates.find(row => row.id === requested);
  const pending = data.accountList.find(row => row.status === 'invited' && row.staffId === requested && requested);
  function clearRequest() {
    setRequested(null);
    if (requested) window.history.replaceState(null, '', '/app/accounts');
  }
  const { showToast } = useToast();
  const [inviteOpen, setInviteOpen] = useState(Boolean(candidate && !pending));
  const [roleTarget, setRoleTarget] = useState<AccountProfile | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AccountProfile | null>(null);
  const { openOwnerAdd, ownerAddDialog } = useOwnerAddFlow({ currentOrg, ...data, isFetching, fetchData: onSuccess, refreshWorkspace });
  const isOwner = currentOrg.role === 'owner';
  const openRemoval = (account: AccountProfile) => {
    if (account.id === data.currentUserId && account.role === 'owner' && data.accountList.filter(a => a.role === 'owner' && a.status === 'active').length <= 1) {
      showToast('あなたは最後のオーナーのため削除（脱退）できません。', 'error'); return;
    }
    setRemoveTarget(account);
  };
  const copyInvitation = async (code: string) => {
    try { await navigator.clipboard.writeText(`${window.location.origin}/join?code=${code}`); showToast('招待リンクをコピーしました'); }
    catch { showToast('リンクのコピーに失敗しました', 'error'); }
  };
  return <>
    {data.staffLinksFailed && <Alert severity="warning" action={<AppButton variant="text" onClick={onSuccess}>再試行</AppButton>}>
      職員名簿との紐付けを確認できませんでした。
    </Alert>}
    {!isFetching && !inviteOpen && requested && (pending || !candidate) && <Alert severity={pending ? 'info' : 'warning'}
      action={pending ? <AppButton variant="text" href={'/app/accounts?member=' + encodeURIComponent(pending.id)}>招待を確認</AppButton> : undefined}>
      {pending ? 'この職員はすでに招待中です。' : '指定した職員を確認できません。名簿と紐付けを確認してください。'}
    </Alert>}
    <AccountList {...data} isFetching={isFetching} canManageAccounts canManageStaff={canManageStaff} canManageRoles={canManageRoles}
      isOwner={isOwner} onEditRoles={setRoleTarget} onRemove={openRemoval} onAddOwner={openOwnerAdd} onCopyInvitation={copyInvitation}
      toolbar={<PageToolbar>
        <Typography component="h2" variant="subtitle1">アカウント</Typography>
        {isOwner && <AppButton href="/app/accounts/attendance" variant="text" intent="secondary">勤怠・給与の権限</AppButton>}
        <AppButton startIcon={<PersonAddIcon />} disabled={isFetching || !data.currentUserId}
          onClick={() => { clearRequest(); setInviteOpen(true); }}>新しい人を招待</AppButton>
      </PageToolbar>}
      renderAttendancePermissions={isOwner ? membershipId => <AttendanceSettingsPanel key={membershipId}
        organizationId={currentOrg.id} section="member" initialMember={membershipId} embedded /> : undefined}
    />
    {inviteOpen && <InvitationDialog currentOrg={currentOrg} initialStaff={candidate}
      availableRoles={data.availableRoles} inviteStaffCandidates={data.inviteStaffCandidates}
      onClose={() => { setInviteOpen(false); clearRequest(); }} onSuccess={onSuccess} />}
    {roleTarget && <MemberRoleDialog key={roleTarget.id} orgId={currentOrg.id} selectedAccount={roleTarget} currentUserId={data.currentUserId} availableRoles={data.availableRoles} isOwner={isOwner} canInspectRoles={canManageRoles} onClose={() => setRoleTarget(null)} onSuccess={onSuccess} />}
    {removeTarget && <AccountRemovalDialog key={removeTarget.id} orgId={currentOrg.id} selectedAccount={removeTarget} onClose={() => setRemoveTarget(null)} onSuccess={onSuccess} />}
    {ownerAddDialog}
  </>;
}
