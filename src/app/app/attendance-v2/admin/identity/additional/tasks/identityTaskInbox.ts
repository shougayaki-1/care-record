import 'server-only';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema, type Workspace } from '../additionalIdentityWeb';

const common = {
  label: z.string().trim().min(1).max(100).refine(s => !/[\p{Cc}\p{Cf}]/u.test(s)),
  expiresAt: z.iso.datetime({ offset: true }),
  effectiveFrom: z.iso.date(),
  effectiveUntil: z.iso.date(),
};
const task = z.discriminatedUnion('stage', [
  z.strictObject({ ...common, stage: z.literal('prepare'), sourceId: z.uuid(),
    sourceVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
  z.strictObject({ ...common, stage: z.enum(['sign', 'review', 'apply']), caseId: z.uuid() }),
]).refine(t => t.effectiveFrom < t.effectiveUntil);
const inbox = z.strictObject({ status: z.literal('ready'), tasks: z.array(task).min(1).max(20) })
  .refine(v => new Set(v.tasks.map(t => 'sourceId' in t ? t.sourceId : t.caseId)).size === v.tasks.length);
export type IdentityInboxTask = z.infer<typeof task>;
export const identityTaskInboxPath = '/app/attendance-v2/admin/identity/additional/tasks';
export type IdentityInboxPorts = Readonly<{
  permitted(): boolean;
  readWorkspace(): Promise<unknown>;
  readTasks(organizationId: string): Promise<unknown>;
}>;
const same = (a: Workspace, b: unknown) => {
  const w = workspaceSchema.safeParse(b);
  return w.success && pinWorkspace(a) === pinWorkspace(w.data);
};

export async function readIdentityTaskInbox(ports: IdentityInboxPorts) {
  if (!ports.permitted()) return null;
  try {
    const parsed = workspaceSchema.safeParse(await ports.readWorkspace());
    if (!parsed.success || !ports.permitted()) return null;
    const w = parsed.data;
    const first = inbox.safeParse(await ports.readTasks(w.organizationId));
    if (!first.success || !ports.permitted() || !same(w, await ports.readWorkspace())) return null;
    const latest = inbox.safeParse(await ports.readTasks(w.organizationId));
    if (!latest.success || JSON.stringify(latest.data) !== JSON.stringify(first.data) ||
        latest.data.tasks.some(t => Date.parse(t.expiresAt) <= Date.now()) ||
        !ports.permitted() || !same(w, await ports.readWorkspace()) || !ports.permitted() ||
        latest.data.tasks.some(t => Date.parse(t.expiresAt) <= Date.now())) return null;
    return { workspace: pinWorkspace(w), tasks: latest.data.tasks };
  } catch { return null; }
}

export function identityTaskUrl(task: Extract<IdentityInboxTask, { caseId: string }>) {
  const root = '/app/attendance-v2/admin/identity';
  return task.stage === 'apply' ? root + '/' + task.caseId : root + '/additional/' + task.stage + '/' + task.caseId;
}
