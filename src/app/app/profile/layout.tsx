import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readFormalModeInbox } from '../attendance-v2/admin/formal-mode/operationsServer';
import { readSelfAttendanceActiveWorkspace } from '../attendance-v2/me/readSelfAttendanceWorkspace';
import { readAttendanceHome } from '../attendance-v2/readHome';
import { OperationScope } from './OperationScope';

async function attendanceMenu() {
  if (!isAttendanceV2RuntimePermitted()) return;
  const before = await readSelfAttendanceActiveWorkspace();
  if (!before || !await readAttendanceHome()) return;
  const after = await readSelfAttendanceActiveWorkspace();
  if (after?.organizationId === before.organizationId && after.actorId === before.actorId
    && after.sessionId === before.sessionId && isAttendanceV2RuntimePermitted()) return after.organizationId;
}

// Operation reviewers need not have permission to manage the organization.
// Only pass the selected organization to the menu, never a decision or role.
export default async function Layout({ children }: { children: React.ReactNode }) {
  const [inbox, attendance] = await Promise.all([
    readFormalModeInbox().catch(() => null),
    attendanceMenu().catch(() => undefined),
  ]);
  return <OperationScope value={{ operations: inbox?.organizationId, attendance }}>{children}</OperationScope>;
}
