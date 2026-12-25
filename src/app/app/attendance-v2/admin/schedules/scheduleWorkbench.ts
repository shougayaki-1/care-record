import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { schedulePlan } from '@/features/attendance-v2/schedule/versionedScheduleContract';

export const SCHEDULE_WORKBENCH = '/app/attendance-v2/admin/schedules';
const day = z.iso.date().refine(x => x >= '1000-01-01' && x <= '9999-12-30');
const id = z.uuid();
const safeRevision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const label = z.string().min(1).max(120).refine(x => x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
const instant = z.iso.datetime({ offset: true });
const digest = z.string().length(64).regex(/^[0-9a-f]{64}$/u);
const workspace = z.strictObject({ organizationId: id, actorId: id, sessionId: id });
const proofSchema = z.string().length(43).regex(/^[A-Za-z0-9_-]{43}$/u);
const version = z.strictObject({ version: safeRevision, plan: schedulePlan, proposedAt: instant, confirmedAt: instant })
  .refine(v => Date.parse(v.proposedAt) <= Date.parse(v.confirmedAt));
const proposal = {
  grantVersion: safeRevision, workerLabel: label, officeLabel: label, day,
  current: schedulePlan, previous: version.nullable(),
};
const card = z.discriminatedUnion('action', [
  z.strictObject({ ...proposal, action: z.literal('none') }),
  z.strictObject({ ...proposal, action: z.literal('propose'), sourcePin: digest, expectedPrevious: id.nullable() }),
  z.strictObject({ ...proposal, action: z.literal('confirm'), proposalId: id, reviewId: id, expiresAt: instant,
    proposedAt: instant, canReauthenticateWithPassword: z.boolean() }),
]).refine(c => c.action !== 'confirm'
  || (c.proposalId !== c.reviewId && Date.parse(c.proposedAt) < Date.parse(c.expiresAt)));
const workbench = z.strictObject({ day, cards: z.array(card).max(64) }).refine(x =>
  x.cards.every(c => c.day === x.day) && new Set(x.cards.map(c => c.grantVersion)).size === x.cards.length);

type Card = z.output<typeof card>;
export type ScheduleVersion = Readonly<z.output<typeof version>>;
type Workbench = z.output<typeof workbench>;
type Draft = Extract<Card, { action: 'propose' }>;
type Confirm = Extract<Card, { action: 'confirm' }>;
type Scope = Readonly<{ organizationId: string; day: string }>;
export type ScheduleActionPin = Readonly<{ workspaceHash: string; cardHash: string; day: string }>;
export type ScheduleOutcome = 'idle' | 'proposed' | 'confirmed' | 'unavailable' | 'unknown';

export type SchedulePorts = Readonly<{
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  admission: (organizationId: string) => Promise<unknown>;
  read: (scope: Scope) => Promise<unknown>;
  propose: (scope: Scope & Pick<Draft, 'grantVersion' | 'sourcePin' | 'expectedPrevious'>) => Promise<unknown>;
  proof: (password: string, scope: { organizationId: string; decisionId: string; reviewId: string }) => Promise<unknown>;
  confirm: (scope: Scope & Pick<Confirm, 'grantVersion' | 'proposalId' | 'reviewId'> & { proof: string }) => Promise<unknown>;
}>;

function pinOf(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input) ?? '').digest('hex');
}

async function readWorkspace(ports: SchedulePorts) {
  if (!ports.permitted()) return null;
  const w = workspace.safeParse(await ports.workspace());
  if (!ports.permitted() || !w.success) return null;
  return { organizationId: w.data.organizationId, scope: w.data, hash: pinOf([w.data.organizationId, w.data.actorId, w.data.sessionId]) };
}

async function resolveAdmission(ports: SchedulePorts, current: NonNullable<Awaited<ReturnType<typeof readWorkspace>>>) {
  const d = z.strictObject({ day });
  const a = d.safeParse(await ports.admission(current.organizationId));
  if (!a.success || (await readWorkspace(ports))?.hash !== current.hash) return null;
  const b = d.safeParse(await ports.admission(current.organizationId));
  if (!b.success || b.data.day !== a.data.day || (await readWorkspace(ports))?.hash !== current.hash) return null;
  return b.data;
}

export async function readScheduleEntry(ports: SchedulePorts) {
  try {
    const current = await readWorkspace(ports);
    if (!current) return null;
    const result = await resolveAdmission(ports, current);
    return result ? { day: result.day, workspace: current.scope } : null;
  } catch { return null; }
}

async function pinnedDay(ports: SchedulePorts, raw?: unknown, expectedWorkspace?: string) {
  const parsed = day.optional().safeParse(raw);
  if (!parsed.success) return null;
  const current = await readWorkspace(ports);
  if (!current || (expectedWorkspace !== undefined && current.hash !== expectedWorkspace)) return null;
  const selected = parsed.data ?? (await resolveAdmission(ports, current))?.day;
  if (!selected || !ports.permitted()) return null;
  const scope = { organizationId: current.organizationId, day: selected };
  const a = workbench.safeParse(await ports.read(scope));
  if (!a.success || a.data.day !== selected || (await readWorkspace(ports))?.hash !== current.hash) return null;
  const b = workbench.safeParse(await ports.read(scope));
  if (!b.success || b.data.day !== selected || pinOf(a.data) !== pinOf(b.data)
    || (await readWorkspace(ports))?.hash !== current.hash) return null;
  return { scope, data: b.data, workspaceHash: current.hash };
}

function toCards(data: Workbench, workspaceHash: string) {
  return data.cards.map(c => ({
    card: {
      action: c.action,
      workerLabel: c.workerLabel,
      officeLabel: c.officeLabel,
      current: c.current,
      previous: c.previous,
      ...(c.action === 'confirm' ? { proposedAt: c.proposedAt, expiresAt: c.expiresAt,
        canReauthenticateWithPassword: c.canReauthenticateWithPassword } : {}),
    },
    pin: c.action === 'none' ? null : { workspaceHash, day: c.day, cardHash: pinOf(c) },
  }));
}

export type ScheduleCardView = ReturnType<typeof toCards>[number]['card'];

export async function readScheduleWorkbench(ports: SchedulePorts, target?: unknown) {
  try {
    const result = await pinnedDay(ports, target);
    if (!result) return null;
    return { day: result.data.day, entries: toCards(result.data, result.workspaceHash) };
  } catch { return null; }
}

function permittedAction(c: Card | undefined, intent: string): Draft | Confirm | null {
  if (!c || c.action === 'none' || c.action !== intent) return null;
  if (c.action === 'confirm' && (!c.canReauthenticateWithPassword || Date.parse(c.expiresAt) <= Date.now())) return null;
  return c;
}

export async function sendScheduleAction(
  ports: SchedulePorts, pin: ScheduleActionPin, prior: ScheduleOutcome, form: FormData,
): Promise<ScheduleOutcome> {
  if (prior !== 'idle') return prior;
  const intent = form.get('intent');
  if (!ports.permitted() || form.getAll('intent').length !== 1 || (intent !== 'propose' && intent !== 'confirm')) return 'unavailable';
  const passwords = form.getAll('password');
  const password = z.string().min(1).max(1024).safeParse(passwords[0]);
  if (intent === 'confirm' ? passwords.length !== 1 || !password.success : passwords.length !== 0) return 'unavailable';
  let dispatched = false;
  try {
    const pinned = await pinnedDay(ports, pin.day, pin.workspaceHash);
    const c = permittedAction(pinned?.data.cards.find(x => pinOf(x) === pin.cardHash), intent);
    if (!pinned || !c || !ports.permitted()) return 'unavailable';
    let reply: unknown;
    if (c.action === 'propose') {
      dispatched = true;
      reply = await ports.propose({ ...pinned.scope, grantVersion: c.grantVersion, sourcePin: c.sourcePin,
        expectedPrevious: c.expectedPrevious });
    } else {
      if (!password.success) return 'unavailable';
      const proof = proofSchema.safeParse(await ports.proof(password.data, {
        organizationId: pinned.scope.organizationId, decisionId: c.proposalId, reviewId: c.reviewId,
      }));
      if (!proof.success || !ports.permitted()) return 'unavailable';
      const fresh = await pinnedDay(ports, pin.day, pin.workspaceHash);
      const live = permittedAction(fresh?.data.cards.find(x => pinOf(x) === pin.cardHash), intent);
      if (!fresh || live?.action !== 'confirm' || !ports.permitted()) return 'unavailable';
      dispatched = true;
      reply = await ports.confirm({ ...fresh.scope, grantVersion: live.grantVersion, proposalId: live.proposalId,
        reviewId: live.reviewId, proof: proof.data });
    }
    if ((await readWorkspace(ports))?.hash !== pin.workspaceHash) return 'unknown';
    if (reply === 'held') return 'unavailable';
    if (c.action === 'propose' && reply === 'proposed') return 'proposed';
    if (c.action === 'confirm' && reply === 'confirmed') return 'confirmed';
    return 'unknown';
  } catch { return dispatched ? 'unknown' : 'unavailable'; }
}
