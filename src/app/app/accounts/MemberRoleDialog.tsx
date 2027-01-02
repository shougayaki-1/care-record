'use client';
import { useId, useState } from 'react';
import { Box, Typography, Divider } from '@/components/ui/mui';
import { AppButton, AppDialog } from '@/components/ui';
import { MemberRoleMcpCandidate } from './MemberRoleMcpCandidate';
import { inspectAccountRoleCandidate } from '@/features/mcp/settingsCandidate';
import { RoleChoices } from './RoleChoices';
import { useToast } from '@/components/ui/ToastProvider';
import { updateMemberRoles } from '@/app/actions/accounts';
import { readActionResult } from '@/utils/actionResult';
import { useAccountOperation } from './useAccountOperation';
import type { AccountProfile, OrgRoleOption } from './types';

type Props = { orgId: string; selectedAccount: AccountProfile; currentUserId: string; availableRoles: OrgRoleOption[]; isOwner: boolean; canInspectRoles?: boolean; onClose: () => void; onSuccess: () => Promise<void> };
export function MemberRoleDialog({ orgId, selectedAccount, currentUserId, availableRoles, isOwner, canInspectRoles=false, onClose, onSuccess }: Props) {
  const { showToast } = useToast();
  const roleRestrictionId = useId();
  const [editOrgRoleIds, setEditOrgRoleIds] = useState(selectedAccount.roles.map(role => role.id));
  const [candidateRaw,setCandidateRaw] = useState<string|null>(null);
  const [candidateSaveFailed,setCandidateSaveFailed] = useState(false);
  const context={organizationId:orgId,accountId:selectedAccount.id,currentUserId,isActive:selectedAccount.status==='active',
    isOwnerAccount:selectedAccount.role==='owner',roleIds:selectedAccount.roles.map(role=>role.id),availableRoles};
  const idsEqual=(a:string[],b:string[])=>a.length===b.length&&a.every(id=>b.includes(id));
  const { busy, run } = useAccountOperation();
  const executeRoleChange = () => { if(candidateSaveFailed)return; return run(async isCurrent => {
    try {
      if (candidateRaw!==null) {
        if (!selectedAccount.membershipId) throw Error('対象の所属を確認してください。');
        const checked=inspectAccountRoleCandidate(candidateRaw,context);
        if(!idsEqual(checked.ids,editOrgRoleIds))throw Error('候補と選択が異なります。');
        await readActionResult(updateMemberRoles(orgId, selectedAccount.id, checked.ids,
          {membershipId:selectedAccount.membershipId,expectedRoleIds:context.roleIds}));
      } else if (selectedAccount.status === 'active') await readActionResult(updateMemberRoles(orgId, selectedAccount.id, editOrgRoleIds));
      if (!isCurrent()) return;
      showToast('権限を変更しました');
      void onSuccess();
      onClose();
      if (selectedAccount.id === currentUserId) setTimeout(() => window.location.reload(), 1000);
    } catch {
      if (isCurrent()) {
        if(candidateRaw!==null){setCandidateSaveFailed(true);showToast('候補の変更結果を確認できません。アカウント一覧を再取得してから対象を確認してください。','error');}
        else showToast('変更に失敗しました', 'error');
      }
    }
  }); };
  return (
      <AppDialog open loading={busy} onClose={onClose} maxWidth="xs" title="権限・ロールの変更" dividers={false} actions={<><AppButton variant="text" intent="secondary" disabled={busy} onClick={onClose}>キャンセル</AppButton><AppButton loading={busy} disabled={candidateSaveFailed} onClick={executeRoleChange}>変更を保存</AppButton></>}>
        <Box pt={1}>
          {!isOwner && <Typography id={roleRestrictionId} variant="caption" color="text.secondary">危険な権限を含むロールはオーナーのみ付与できます。</Typography>}
          <Typography variant="body2" mb={2}>
            <b>{selectedAccount?.name}</b> さんの権限を変更します。
          </Typography>
          <Typography variant="body2" color="text.secondary">
            システム権限: {selectedAccount?.role === 'owner' ? 'オーナー' : 'メンバー'}。オーナーの追加は、現在のオーナーが操作メニューの「オーナーに追加」から再認証して行います。
          </Typography>
          {availableRoles.length > 0 && selectedAccount?.status === 'active' && (
            <>
              <Divider sx={{ my: 2 }} />
              <Typography variant="subtitle2" mb={1}>割り当てるロール</Typography>
              <RoleChoices roles={availableRoles} owner={isOwner} busy={busy||candidateRaw!==null} restrictionId={roleRestrictionId}
                      selected={editOrgRoleIds} onChange={setEditOrgRoleIds} />
              {candidateRaw!==null&&<AppButton variant="text" intent="secondary" disabled={busy||candidateSaveFailed} onClick={()=>{setEditOrgRoleIds(context.roleIds);setCandidateRaw(null);}}>候補の反映を取り消す</AppButton>}
              {selectedAccount.membershipId&&selectedAccount.id!==currentUserId&&selectedAccount.role!=='owner'&&
                <MemberRoleMcpCandidate context={context} canInspectRoles={canInspectRoles} disabled={busy||!idsEqual(editOrgRoleIds,context.roleIds)} onAdopt={raw=>{
                  if(busy||!idsEqual(editOrgRoleIds,context.roleIds))throw Error('現在の選択を確認してください。');
                  const plan=inspectAccountRoleCandidate(raw,context);
                  setEditOrgRoleIds(plan.ids);setCandidateRaw(raw);
                }}/>}
            </>
          )}
        </Box>
      </AppDialog>

  );
}
