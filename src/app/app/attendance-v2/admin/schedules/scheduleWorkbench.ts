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

const absentCommon = {
  grantVersion: safeRevision, workerLabel: label, officeLabel: label, day,
  previous: version.nullable().refine(v => !v || v.plan.kind === 'no-schedule'),
};
const absenceCard = z.discriminatedUnion('action', [
  z.strictObject({ ...absentCommon, action: z.literal('none') }),
  z.strictObject({ ...absentCommon, action: z.literal('propose-absence'), absencePin: digest, expectedPrevious: id.nullable() }),
  z.strictObject({ ...absentCommon, action: z.literal('confirm-absence'), proposalId: id, reviewId: id, reason: z.string().min(1).max(500),
    proposedAt: instant, expiresAt: instant, canReauthenticateWithPassword: z.boolean() }),
]).refine(c => c.action !== 'confirm-absence'
  || (c.proposalId !== c.reviewId && Date.parse(c.proposedAt) < Date.parse(c.expiresAt)));
const absenceWorkbench = z.strictObject({ day, cards: z.array(absenceCard).max(64) }).refine(x =>
  x.cards.every(c => c.day === x.day) && new Set(x.cards.map(c => c.grantVersion)).size === x.cards.length);
type AbsenceCard = z.output<typeof absenceCard>;
type AbsenceDraft = Extract<AbsenceCard, { action: 'propose-absence' }>;
type AbsenceConfirm = Extract<AbsenceCard, { action: 'confirm-absence' }>;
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
  readAbsences?: (scope: Scope) => Promise<unknown>;
  proposeAbsence?: (scope: Scope & Pick<AbsenceDraft, 'grantVersion'|'absencePin'|'expectedPrevious'> & { reason: string }) => Promise<unknown>;
  confirmAbsence?: (scope: Scope & Pick<AbsenceConfirm,'grantVersion'|'proposalId'|'reviewId'> & { proof: string }) => Promise<unknown>;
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
  async function readPair() {
    const ordinary = workbench.safeParse(await ports.read(scope));
    if (!ordinary.success || ordinary.data.day !== selected || !ports.permitted()) return null;
    const rawAbsence = ports.readAbsences ? await ports.readAbsences(scope) : null;
    const absence = rawAbsence === null ? null : absenceWorkbench.safeParse(rawAbsence);
    if (absence !== null && (!absence.success || absence.data.day !== selected)) return null;
    return { ordinary: ordinary.data, absences: absence?.data.cards ?? [] };
  }
  const a = await readPair();
  if (!a || (await readWorkspace(ports))?.hash !== current.hash) return null;
  const b = await readPair();
  if (!b || pinOf(a) !== pinOf(b)
    || (await readWorkspace(ports))?.hash !== current.hash) return null;
  return { scope, data: b.ordinary, absences: b.absences, workspaceHash: current.hash };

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

function toAbsenceCards(cards: AbsenceCard[], workspaceHash: string) {
  return cards.map(c => {
    const expired = c.action === 'confirm-absence' && Date.parse(c.expiresAt) <= Date.now();
    return {
      view: { action: expired ? 'none' as const : c.action, workerLabel: c.workerLabel, officeLabel: c.officeLabel, previous: c.previous,
        ...(c.action === 'confirm-absence' && !expired ? { reason: c.reason, proposedAt: c.proposedAt, expiresAt: c.expiresAt,
          canReauthenticateWithPassword: c.canReauthenticateWithPassword } : {}) },
      pin: c.action === 'none' || expired ? null : { workspaceHash, day: c.day, cardHash: pinOf(c) },
    };
  });
}
export type ScheduleAbsenceCardView = ReturnType<typeof toAbsenceCards>[number]['view'];
export type ScheduleCardView = ReturnType<typeof toCards>[number]['card'];

export async function readScheduleWorkbench(ports: SchedulePorts, target?: unknown) {
  try {
    const result = await pinnedDay(ports, target);
    if (!result) return null;
    return { day: result.data.day, entries: toCards(result.data, result.workspaceHash),
      absenceEntries: toAbsenceCards(result.absences, result.workspaceHash) };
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

export async function sendScheduleAbsenceAction(ports: SchedulePorts, pin: ScheduleActionPin, prior: ScheduleOutcome, form: FormData): Promise<ScheduleOutcome> {
  if (prior !== 'idle') return prior;
  const intent = form.get('intent');
  if (!ports.permitted() || form.getAll('intent').length !== 1 || (intent !== 'propose-absence' && intent !== 'confirm-absence')) return 'unavailable';
  const reason = z.string().min(1).max(500).refine(x => x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x)).safeParse(form.get('reason'));
  const password = z.string().min(1).max(1024).safeParse(form.get('password'));
  if (intent === 'propose-absence' ? !reason.success || form.getAll('reason').length !== 1 || form.has('password')
    : !password.success || form.getAll('password').length !== 1 || form.has('reason')) return 'unavailable';
  let dispatched = false;
  try {
    const selected = await pinnedDay(ports, pin.day, pin.workspaceHash);
    const card = selected?.absences.find(x => pinOf(x) === pin.cardHash);
    if (!selected || !card || card.action !== intent || !ports.permitted()) return 'unavailable';
    let reply: unknown;
    if (card.action === 'propose-absence') {
      if (!reason.success || !ports.proposeAbsence) return 'unavailable';
      dispatched = true;
      reply = await ports.proposeAbsence({ ...selected.scope, grantVersion: card.grantVersion,
        absencePin: card.absencePin, expectedPrevious: card.expectedPrevious, reason: reason.data });
    } else {
      if (!password.success || !card.canReauthenticateWithPassword || Date.parse(card.expiresAt) <= Date.now() || !ports.confirmAbsence) return 'unavailable';
      const proof = proofSchema.safeParse(await ports.proof(password.data, { organizationId: selected.scope.organizationId,
        decisionId: card.proposalId, reviewId: card.reviewId }));
      if (!proof.success || !ports.permitted()) return 'unavailable';
      const fresh = await pinnedDay(ports, pin.day, pin.workspaceHash);
      const next = fresh?.absences.find(x => pinOf(x) === pin.cardHash);
      if (!fresh || next?.action !== 'confirm-absence' || !next.canReauthenticateWithPassword || Date.parse(next.expiresAt) <= Date.now()
        || !ports.permitted()) return 'unavailable';
      dispatched = true;
      reply = await ports.confirmAbsence({ ...fresh.scope, grantVersion: next.grantVersion,
        proposalId: next.proposalId, reviewId: next.reviewId, proof: proof.data });
    }
    if ((await readWorkspace(ports))?.hash !== pin.workspaceHash) return 'unknown';
    if (reply === 'held') return 'unavailable';
    if (intent === 'propose-absence' && reply === 'proposed') return 'proposed';
    if (intent === 'confirm-absence' && reply === 'confirmed') return 'confirmed';
    return 'unknown';
  } catch { return dispatched ? 'unknown' : 'unavailable'; }
}
