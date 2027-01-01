'use client';

import { useWorkspace } from '@/context/WorkspaceContext';
import { AppButton } from '@/components/ui';
import { Alert, LinearProgress } from '@/components/ui/mui';
import { getActionErrorMessage } from '@/utils/actionResult';

export function usePayrollWorkspace() {
  const { currentOrg, loading, userId, workspaceSelectionPending, status } = useWorkspace();
  if (loading || workspaceSelectionPending || status !== 'ready' || !currentOrg || !userId) return null;
  return { org: currentOrg.id, key: JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions]) };
}

// A stable error handler is required by useRecordQuery. Render the error
// from the query's current scope and never keep a previous office's data.
export const renderQueryError = () => undefined;

export function LoadState({ error, retry }: { error: unknown; retry: () => Promise<void> }) {
  return error ? <Alert severity="warning" action={<AppButton variant="text" onClick={retry}>再読</AppButton>}>
    {getActionErrorMessage(error)}
  </Alert> : <LinearProgress aria-label="読み込み中" />;
}
