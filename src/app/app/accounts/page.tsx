'use client';
import { useCallback } from 'react';
import { Box, Alert, CircularProgress } from '@/components/ui/mui';
import { AppButton, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { useWorkspace, type Workspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { getAccountOverview, getOrgRoles, getInviteStaffCandidates } from '@/app/actions/accounts';
import { checkManagementPermission } from '@/utils/permissions';
import { useFetchData } from '@/hooks/useFetchData';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AccountOperations } from './AccountOperations';
import type { AccountsData, AccountProfile } from './types';

const initialAccountsData: AccountsData = { accountList: [], currentUserId: '', availableRoles: [], inviteStaffCandidates: [] };
export default function AccountsPage() {
  const { currentOrg, userId, loading, workspaceSelectionPending } = useWorkspace();
  if (loading || workspaceSelectionPending || !currentOrg) return <Box p={5} textAlign="center"><CircularProgress /></Box>;
  if (!checkManagementPermission(currentOrg.effectivePermissions, 'accounts')) return <Alert severity="warning">アカウントを表示できません。</Alert>;
  return <Accounts key={JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions])} currentOrg={currentOrg} />;
}

function Accounts({ currentOrg }: { currentOrg: Workspace }) {
  const { refreshWorkspace } = useWorkspace();
  const { showToast } = useToast();
  const fetchAccountsData = useCallback(async (): Promise<AccountsData> => {
    const [overview, orgRoles, staffCandidates, links] = await Promise.all([
      readActionResult(getAccountOverview(currentOrg.id)),
      readActionResult(getOrgRoles(currentOrg.id)),
      readActionResult(getInviteStaffCandidates(currentOrg.id)),
      checkManagementPermission(currentOrg.effectivePermissions, 'staffs')
        ? supabase.from('staffs').select('id, name, user_id').eq('organization_id', currentOrg.id)
          .is('deleted_at', null).not('user_id', 'is', null)
        : null,
    ]);
    // fetchedUserId をローカル変数で保持し sort に使うことで
    // currentUserId state への依存を断ち、二重フェッチループを防ぐ
    const fetchedUserId = overview.currentUserId;
    const mergedList: AccountProfile[] = overview.accounts;

    mergedList.sort((a, b) => {
        if (a.id === fetchedUserId) return -1;
        if (b.id === fetchedUserId) return 1;
        if (a.role === 'owner' && b.role !== 'owner') return -1;
        if (a.role !== 'owner' && b.role === 'owner') return 1;
        if (a.status === 'active' && b.status !== 'active') return -1;
        if (a.status !== 'active' && b.status === 'active') return 1;
        return 0;
    });

    return {
      accountList: mergedList,
      currentUserId: fetchedUserId,
      availableRoles: orgRoles,
      inviteStaffCandidates: staffCandidates,
      staffLinks: links?.data ?? undefined,
      staffLinksFailed: Boolean(links?.error),
    };
  }, [currentOrg]);

  const {
    data: accountsData,
    error: fetchError,
    loading: isFetching,
    refetch: fetchData,
  } = useFetchData(fetchAccountsData, initialAccountsData, true, () => {
    showToast('データの取得に失敗しました', 'error');
  }, currentOrg.id);

  return <PageLayout>
    <InnerPageHeader title="職員・アカウント管理" titleComponent="h1" />
    <PageBody maxWidth={false} data-directory-scroll>
      {currentOrg.role === 'owner' && <AppButton href="/app/accounts/attendance" variant="text" sx={{ mb: 1 }}>
        勤怠・給与の権限
      </AppButton>}
      {fetchError != null ? <Alert severity="error" action={needsActionRecovery(fetchError) ? <RecoveryLogoutButton /> :
        <AppButton variant="text" intent="secondary" onClick={() => void fetchData()}>再試行</AppButton>}>
        {getActionErrorMessage(fetchError)}
      </Alert> : <AccountOperations key={accountsData.currentUserId} currentOrg={currentOrg} data={accountsData}
        isFetching={isFetching} onSuccess={fetchData} refreshWorkspace={refreshWorkspace} />}
    </PageBody>
  </PageLayout>;
}
