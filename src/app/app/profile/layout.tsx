import { readFormalModeInbox } from '../attendance-v2/admin/formal-mode/operationsServer';
import { OperationScope } from './OperationScope';

// Operation reviewers need not have permission to manage the organization.
// Only pass the selected organization to the menu, never a decision or role.
export default async function Layout({ children }: { children: React.ReactNode }) {
  const inbox = await readFormalModeInbox().catch(() => null);
  return <OperationScope value={inbox?.organizationId ?? null}>{children}</OperationScope>;
}
