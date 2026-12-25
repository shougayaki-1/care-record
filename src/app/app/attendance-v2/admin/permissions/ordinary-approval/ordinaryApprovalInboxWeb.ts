import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isPrivilegeJstDate } from '@/features/attendance-v2/privileged-delegation/privilegeScope';
import { ordinaryApprovalOperations } from './ordinaryApprovalPresentation';

export const ORDINARY_APPROVAL_INBOX_PATH = '/app/attendance-v2/admin/permissions/ordinary-approval';
const id = z.uuid().regex(/^[0-9a-f-]+$/);
const workspaceSchema = z.strictObject({ organizationId: id, actorId: id, sessionId: id });
const day = z.string().refine(isPrivilegeJstDate);
const office = z.string().min(1).max(120).refine(s => s === s.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const cardSchema = z.strictObject({
  caseId: id, stage: z.enum(['start', 'review', 'apply']),
  operation: z.enum(ordinaryApprovalOperations), action: z.enum(['issue', 'revoke-grant']),
  expiresAt: z.iso.datetime({ offset: true }), officeLabel: office, scopeFrom: day, scopeUntil: day,
}).refine(c => c.scopeFrom < c.scopeUntil && (c.operation !== 'ordinary-one-stage' || c.action === 'issue')
  && (!['payroll-export-formal','payroll-retrieve-output'].includes(c.operation) || c.action === 'revoke-grant'));
const listSchema = z.strictObject({ status: z.literal('ready'), tasks: z.array(cardSchema).min(1).max(24) });
const receiptSchema = z.strictObject({ status: z.enum(['started', 'denied', 'held']) });
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const freshAt = (time: string) => Number.isFinite(Date.parse(time)) && Date.parse(time) > Date.now();

export type OrdinaryApprovalInboxCard = z.output<typeof cardSchema>;
export type OrdinaryApprovalStartOutcome = 'initial' | 'started' | 'denied' | 'held' | 'unknown';
type Pin = Readonly<{ offerId: string; workspace: string; card: string }>;
type Ports = Readonly<{
  enabled: () => boolean;
  workspace: () => Promise<unknown>;
  list: (organizationId: string) => Promise<unknown>;
  start: (organizationId: string, offerId: string) => Promise<unknown>;
}>;

export function ordinaryApprovalInboxWeb(ports: Ports) {
  async function currentWorkspace() {
    if (!ports.enabled()) return null;
    const result = workspaceSchema.safeParse(await ports.workspace());
    if (!ports.enabled() || !result.success) return null;
    return { organizationId: result.data.organizationId, pin: hash(result.data) };
  }

  async function read() {
    try {
      const first = await currentWorkspace();
      if (!first) return null;
      const result = listSchema.safeParse(await ports.list(first.organizationId));
      if (!result.success) return null;
      const last = await currentWorkspace();
      if (!last || first.pin !== last.pin || !ports.enabled()) return null;
      const tasks = result.data.tasks.filter(c => freshAt(c.expiresAt));
      if (!tasks.length || new Set(tasks.map(c => c.caseId)).size !== tasks.length) return null;
      return { organizationId: last.organizationId, workspace: last.pin, tasks };
    } catch { return null; }
  }

  async function start(pin: Pin, prior: OrdinaryApprovalStartOutcome, form: FormData): Promise<OrdinaryApprovalStartOutcome> {
    if (prior !== 'initial') return prior;
    if (form.getAll('intent').length !== 1 || form.get('intent') !== 'start-ordinary-offer') return 'denied';
    const current = await read();
    const offered = current?.tasks.find(c => c.stage === 'start' && c.caseId === pin.offerId);
    if (!current || !offered || current.workspace !== pin.workspace || !freshAt(offered.expiresAt)
      || hash(offered) !== pin.card || !ports.enabled()) return 'denied';
    try {
      const receipt = receiptSchema.safeParse(await ports.start(current.organizationId, offered.caseId));
      return ports.enabled() && receipt.success ? receipt.data.status : 'unknown';
    } catch { return 'unknown'; }
  }

  const bind = (workspace: string, card: OrdinaryApprovalInboxCard): Pin => ({
    workspace, offerId: card.caseId, card: hash(card),
  });
  return { read, start, bind };
}
