'use client';

import RoleManagementPanel from '@/components/roles/RoleManagementPanel';
import { useWorkspace } from '@/context/WorkspaceContext';
import { InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Alert, CircularProgress } from '@/components/ui/mui';
import { checkManagementPermission } from '@/utils/permissions';
import { PeopleViewNavigation } from '@/components/layout/PeopleViewNavigation';

export default function RolesPage() {
  const { currentOrg, loading, workspaceSelectionPending, userId } = useWorkspace();
  if (loading || workspaceSelectionPending || !currentOrg) return <CircularProgress aria-label="事業所を確認中" />;
  if (!checkManagementPermission(currentOrg.effectivePermissions, 'roles')) {
    return <Alert severity="warning">この機能にはロール管理権限が必要です。</Alert>;
  }
  return <PageLayout>
    <InnerPageHeader title="職員・アカウント管理" titleComponent="h1" />
    <PeopleViewNavigation />
    <PageBody maxWidth={false} data-directory-scroll>
      <RoleManagementPanel key={JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions])} currentOrg={currentOrg} />
    </PageBody>
  </PageLayout>;
}
