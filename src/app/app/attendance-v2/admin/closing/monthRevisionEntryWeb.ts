type Workspace = Readonly<{ actorId: string; organizationId: string; sessionId: string }>;
export type MonthRevisionEntryPorts = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<Workspace | null>;
  readEntry: (organizationId: string) => Promise<unknown>;
}>;

export const MONTH_REVISION_ENTRY_PATH = '/app/attendance-v2/admin/closing/revisions';
const sameWorkspace = (left: Workspace, right: Workspace | null) =>
  !!right && left.actorId === right.actorId && left.organizationId === right.organizationId && left.sessionId === right.sessionId;

function readMonth(receipt: unknown, now: Date): string | null {
  if (!receipt || typeof receipt !== 'object' || !('status' in receipt) || !('month' in receipt) ||
    Object.keys(receipt).length !== 2 || receipt.status !== 'ready' || typeof receipt.month !== 'string' || receipt.month.length !== 7 ||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u.test(receipt.month) || receipt.month > '9999-11') return null;
  const atJst = new Date(now.getTime() + 9 * 3600 * 1000);
  const previousMonth = new Date(Date.UTC(atJst.getUTCFullYear(), atJst.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  return receipt.month <= previousMonth ? receipt.month : null;
}

export async function readMonthRevisionEntry(ports: MonthRevisionEntryPorts, now = new Date()): Promise<string | null> {
  if (!ports.permitted()) return null;
  try {
    const workspace = await ports.readWorkspace();
    if (!workspace?.sessionId || !ports.permitted()) return null;
    const month = readMonth(await ports.readEntry(workspace.organizationId), now);
    if (!month || !ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace())) return null;
    const current = readMonth(await ports.readEntry(workspace.organizationId), now);
    if (current !== month || !ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return month;
  } catch {
    return null;
  }
}
