import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';

const id = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const stage = z.enum(['sign', 'review']);
const selection = z.strictObject({ caseId: id, stage });
export const workspaceSchema = z.strictObject({ organizationId: id, actorId: id, sessionId: id });
const operation = z.enum(['register', 'reuse']);
const ticket = selection.extend({
  organizationId: id, actorId: id, actionId: id, modeVersion: version, operation,
  state: z.enum(['ready', 'confirmed']),
  effectiveFrom: z.iso.date(), effectiveUntil: z.iso.date(),
  legacyStaffDisplay: z.string().trim().min(1).refine(label =>
    Array.from(label).length <= 100 && !/[\p{Cc}\p{Cf}]/u.test(label)),
  expiresAt: z.iso.datetime({ offset: true }),
});
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const password = z.string().min(1).max(1024);

export type Workspace = z.output<typeof workspaceSchema>;
export type Scope = Readonly<z.output<typeof selection> & { organizationId: string }>;
export type Proof = Readonly<{ organizationId: string; decisionId: string; modeVersion: number }>;
export type WriteScope = Scope & Readonly<{ expectedModeVersion: number; reauthToken: string }>;
export type View = Readonly<Pick<z.output<typeof ticket>,
  'stage' | 'state' | 'operation' | 'legacyStaffDisplay' | 'effectiveFrom' | 'effectiveUntil'>>;
export type ConfirmOutcome = 'idle' | 'confirmed' | 'unavailable' | 'unknown';
type Pin = Readonly<{ selection: z.output<typeof selection>; workspace: string; ticket: string }>;
type WorkspacePorts = Readonly<{ permitted: () => boolean; readWorkspace: () => Promise<unknown> }>;
type ReadPorts = WorkspacePorts & Readonly<{
  readCase: (scope: Scope) => Promise<unknown>;
  canReauthenticate: () => Promise<boolean>;
}>;
type ConfirmPorts = ReadPorts & Readonly<{
  issueProof: (value: string, proof: Proof) => Promise<unknown>;
  confirmCase: (value: WriteScope) => Promise<unknown>;
}>;

function digest(data: unknown): string {
  return createHash('sha256').update(JSON.stringify(data) ?? '').digest('hex');
}

export function pinWorkspace(value: Workspace): string {
  return digest([value.organizationId, value.actorId, value.sessionId]);
}

export async function readWorkspacePin(ports: WorkspacePorts): Promise<string | null> {
  if (!ports.permitted()) return null;
  try {
    const result = workspaceSchema.safeParse(await ports.readWorkspace());
    return result.success && ports.permitted() ? pinWorkspace(result.data) : null;
  } catch { return null; }
}

async function currentCase(input: unknown, ports: ReadPorts, expected?: Pin) {
  if (!ports.permitted()) return null;
  const chosen = selection.safeParse(input);
  if (!chosen.success) return null;
  const workspace = workspaceSchema.safeParse(await ports.readWorkspace());
  if (!ports.permitted() || !workspace.success) return null;
  const w = workspace.data;
  const scope: Scope = { ...chosen.data, organizationId: w.organizationId };
  const workspacePin = pinWorkspace(w);
  if (expected && (expected.workspace !== workspacePin || expected.selection.caseId !== scope.caseId ||
    expected.selection.stage !== scope.stage)) return null;

  const reply = ticket.safeParse(await ports.readCase(scope));
  if (!ports.permitted() || !reply.success) return null;
  const t = reply.data;
  const expires = Date.parse(t.expiresAt);
  if (t.caseId !== scope.caseId || t.stage !== scope.stage || t.organizationId !== scope.organizationId ||
    t.actorId !== w.actorId || t.caseId === t.actionId || t.effectiveFrom >= t.effectiveUntil ||
    !Number.isFinite(expires) || expires <= Date.now()) return null;
  const ticketPin = digest(t);
  if (expected && expected.ticket !== ticketPin) return null;

  const canConfirm = t.state === 'ready' && await ports.canReauthenticate() === true;
  if (!ports.permitted() || await readWorkspacePin(ports) !== workspacePin || !ports.permitted()) return null;
  // Source/role/mode may be revoked while checking password or actor. The last
  // await before exposing a view or dispatching a confirmation re-reads the
  // identical authoritative case; passwords and internal proof IDs stay server-side.
  const lastReply = ticket.safeParse(await ports.readCase(scope));
  if (!ports.permitted() || !lastReply.success || digest(lastReply.data) !== ticketPin || expires <= Date.now()) return null;
  return { scope, t, canConfirm, pin: { selection: chosen.data, workspace: workspacePin, ticket: ticketPin } };
}

export async function readStage(input: unknown, ports: ReadPorts) {
  try {
    const value = await currentCase(input, ports);
    if (!value) return null;
    const { stage, state, operation, legacyStaffDisplay, effectiveFrom, effectiveUntil } = value.t;
    const view: View = { stage, state, operation, legacyStaffDisplay, effectiveFrom, effectiveUntil };
    return { view, pin: value.pin, canConfirm: value.canConfirm };
  } catch { return null; }
}

export type StageReceipt = 'recorded' | 'unverified';

// Reuse the protected double read. A change in anything except the recorded
// flag (including the stage action, actor, mode or expiry) invalidates this receipt.
export async function readStageReceipt(pin: Pin, ports: Omit<ReadPorts, 'canReauthenticate'>): Promise<StageReceipt> {
  try {
    const value = await currentCase(pin.selection, {
      permitted: ports.permitted,
      readCase: ports.readCase,
      async readWorkspace() {
        const selected = workspaceSchema.safeParse(await ports.readWorkspace());
        return selected.success && pinWorkspace(selected.data) === pin.workspace ? selected.data : null;
      },
      canReauthenticate: async () => false,
    });
    if (value?.t.state !== 'confirmed' || digest({ ...value.t, state: 'ready' }) !== pin.ticket) return 'unverified';
    if (await readWorkspacePin(ports) !== pin.workspace || !ports.permitted() ||
        Date.parse(value.t.expiresAt) <= Date.now()) return 'unverified';
    return 'recorded';
  } catch { return 'unverified'; }
}

export async function confirmStage(
  pin: Pin, previous: ConfirmOutcome, data: FormData, ports: ConfirmPorts,
): Promise<ConfirmOutcome> {
  if (previous !== 'idle') return previous === 'unknown' ? 'unknown' : 'unavailable';
  if (!ports.permitted() || data.getAll('intent').length !== 1 || data.get('intent') !== 'confirm-case' ||
    data.getAll('password').length !== 1) return 'unavailable';
  const entered = password.safeParse(data.get('password'));
  if (!entered.success) return 'unavailable';
  let dispatched = false;
  try {
    const once = await currentCase(pin.selection, ports, pin);
    if (!ports.permitted() || !once?.canConfirm) return 'unavailable';
    const proof = token.safeParse(await ports.issueProof(entered.data,
      { organizationId: once.scope.organizationId, decisionId: once.t.actionId, modeVersion: once.t.modeVersion }));
    if (!ports.permitted() || !proof.success) return 'unavailable';
    const fresh = await currentCase(pin.selection, ports, pin);
    if (!ports.permitted() || !fresh?.canConfirm) return 'unavailable';
    dispatched = true;
    const result = await ports.confirmCase({
      ...fresh.scope, expectedModeVersion: fresh.t.modeVersion, reauthToken: proof.data,
    });
    if (await readWorkspacePin(ports) !== pin.workspace || !ports.permitted()) return 'unknown';
    return result === true ? 'confirmed' : result === false ? 'unavailable' : 'unknown';
  } catch { return dispatched ? 'unknown' : 'unavailable'; }
}

export type PrepareOutcome =
  | Readonly<{ state: 'idle' | 'unavailable' | 'unknown' }>
  | Readonly<{ state: 'prepared'; caseId: string }>;
export type Source = Readonly<{ organizationId: string; sourceId: string; sourceVersion: number }>;
type PrepPorts = WorkspacePorts & Readonly<{ prepareCase: (source: Source) => Promise<unknown> }>;
const source = z.strictObject({
  sourceId: id,
  sourceVersion: z.string().regex(/^[1-9][0-9]{0,15}$/).transform(Number).pipe(version),
});
const prepared = z.strictObject({
  caseId: id, signDecisionId: id, reviewDecisionId: id, modeVersion: version, operation,
}).refine(value => new Set([value.caseId, value.signDecisionId, value.reviewDecisionId]).size === 3);

export async function prepareCase(
  pin: string, previous: PrepareOutcome, data: FormData, ports: PrepPorts,
): Promise<PrepareOutcome> {
  if (previous.state !== 'idle') return { state: previous.state === 'unknown' ? 'unknown' : 'unavailable' };
  if (!ports.permitted() || data.getAll('intent').length !== 1 || data.get('intent') !== 'prepare-case' ||
    data.getAll('sourceId').length !== 1 || data.getAll('sourceVersion').length !== 1) return { state: 'unavailable' };
  const input = source.safeParse({ sourceId: data.get('sourceId'), sourceVersion: data.get('sourceVersion') });
  if (!input.success) return { state: 'unavailable' };
  let dispatched = false;
  try {
    const w = workspaceSchema.safeParse(await ports.readWorkspace());
    if (!ports.permitted() || !w.success || pinWorkspace(w.data) !== pin) return { state: 'unavailable' };
    dispatched = true;
    const result = await ports.prepareCase({ ...input.data, organizationId: w.data.organizationId });
    if (await readWorkspacePin(ports) !== pin || !ports.permitted()) return { state: 'unknown' };
    if (result === null) return { state: 'unavailable' };
    const receipt = prepared.safeParse(result);
    return receipt.success ? { state: 'prepared', caseId: receipt.data.caseId } : { state: 'unknown' };
  } catch { return { state: dispatched ? 'unknown' : 'unavailable' }; }
}
