import { z } from 'zod';

type Workspace = Readonly<{ actorId: string; organizationId: string; sessionId: string }>;
export type MonthDiscoveryPorts = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<Workspace | null>;
  readPage: (organizationId: string, afterCaseId?: string) => Promise<unknown>;
}>;

export const discoveryPath = '/app/attendance-v2/admin/closing/revisions/discover';
const uuid = z.uuid().refine(value => value.length === 36);
const month = z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u).refine(value => value <= '9999-11');
const receipt = z.strictObject({
  status: z.literal('ready'),
  months: z.array(month).max(20),
  nextCaseId: uuid.nullable(),
}).refine(value => new Set(value.months).size === value.months.length);

const sameWorkspace = (left: Workspace, right: Workspace | null) =>
  !!right && left.actorId === right.actorId && left.organizationId === right.organizationId && left.sessionId === right.sessionId;

function readPage(raw: unknown, after: string | undefined, now: Date) {
  const parsed = receipt.safeParse(raw);
  if (!parsed.success || (after !== undefined && parsed.data.nextCaseId === after)) return null;
  const jst = new Date(now.getTime() + 9 * 3600 * 1000);
  const latest = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  if (parsed.data.months.some(value => value > latest)) return null;
  return { months: [...parsed.data.months].sort().reverse(), nextCaseId: parsed.data.nextCaseId };
}

export async function readMonthDiscovery(ports: MonthDiscoveryPorts, rawAfter: unknown, now = new Date()) {
  if (!ports.permitted()) return null;
  const after = rawAfter === undefined ? undefined : uuid.safeParse(rawAfter);
  if (after && !after.success) return null;
  const afterId = after?.data;
  try {
    const workspace = await ports.readWorkspace();
    if (!workspace?.sessionId || !ports.permitted()) return null;
    const first = readPage(await ports.readPage(workspace.organizationId, afterId), afterId, now);
    if (!first || !ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace())) return null;
    const current = readPage(await ports.readPage(workspace.organizationId, afterId), afterId, now);
    if (!current || JSON.stringify(first) !== JSON.stringify(current) || !ports.permitted() ||
        !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return current;
  } catch {
    return null;
  }
}
