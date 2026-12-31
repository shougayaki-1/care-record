import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';

const id = z.uuid();
const label = z.string().trim().min(1).max(120).refine(value => !/[\p{Cc}\p{Cf}]/u.test(value));
const date = z.iso.date().refine(value => value >= '1000-01-01' && value <= '9999-12-31');
const expiry = z.iso.datetime({ offset: true });
const candidate = z.string().regex(/^[0-9a-f]{64}$/);
const workspace = z.strictObject({ organizationId: id, actorId: id, sessionId: id });
const common = { caseId: id, reviewId: id, officeLabel: label, workerLabel: label, expiresAt: expiry, canReauthenticateWithPassword: z.boolean() };
const nonwork = z.strictObject({ ...common, status: z.literal('ready'), workDate: date,
  kind: z.enum(['confirmed-holiday', 'confirmed-no-work']) });
const day = z.strictObject({ day: date, state: z.enum(['work', 'confirmed-nonwork', 'unconfirmed']),
  confirmedWorkedSeconds: z.number().int().min(0).max(86400).nullable() });
const month = z.strictObject({ ...common, status: z.enum(['ready', 'incomplete']), periodStart: date, periodEndExclusive: date,
  days: z.array(day).min(28).max(31), confirmedWorkedSeconds: z.number().int().min(0).max(31 * 86400).nullable(),
  missingDays: z.number().int().min(0).max(31), candidateRevision: candidate.nullable() });

export type CloseLane = 'nonwork' | 'month';
export type CloseOutcome = 'idle' | 'confirmed' | 'unavailable' | 'unknown';
type Terminal = Readonly<{ status: 'confirmed' | 'finalized' | 'held' }>;
type Ticket = z.output<typeof nonwork> | z.output<typeof month>;
export type CloseCaseView = Terminal |
  Omit<z.output<typeof nonwork>, 'caseId' | 'reviewId'> |
  Omit<z.output<typeof month>, 'caseId' | 'reviewId' | 'candidateRevision'>;
type Input = { organizationId: string; caseId: string };
type Workspace = z.output<typeof workspace>;
export type CloseCasePin = { caseId: string; lane: CloseLane; expectedWorkspace: string; expectedTicket: string };

export const closeProofSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export type CloseCasePorts = {
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  read: (lane: CloseLane, scope: Input) => Promise<unknown>;
  totals?: (scope: Input) => Promise<unknown>;
  proof: (password: string, scope: Readonly<{ organizationId: string; decisionId: string; reviewId: string }>) => Promise<unknown>;
  confirm: (lane: CloseLane, scope: Input & { reviewId: string; proof: string; revision: string | null }) => Promise<unknown>;
};

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex');
}
function workspaceVersion(w: Workspace) {
  return digest([w.organizationId, w.actorId, w.sessionId]);
}
function isValidMonth(v: z.output<typeof month>): boolean {
  if (!v.periodStart.endsWith('-01')) return false;
  const [y, m] = v.periodStart.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  if (v.periodEndExclusive !== end) return false;
  const startMs = Date.parse(v.periodStart);
  const n = (Date.parse(end) - startMs) / 86400000;
  if (v.days.length !== n) return false;
  let missing = 0;
  let seconds = 0;
  for (const [i, d] of v.days.entries()) {
    if (d.day !== new Date(startMs + i * 86400000).toISOString().slice(0, 10)) return false;
    if (d.state === 'unconfirmed') {
      if (d.confirmedWorkedSeconds !== null) return false;
      missing += 1;
    } else if (d.state === 'confirmed-nonwork') {
      if (d.confirmedWorkedSeconds !== 0) return false;
    } else {
      if (d.confirmedWorkedSeconds === null || d.confirmedWorkedSeconds === 0) return false;
      seconds += d.confirmedWorkedSeconds;
    }
  }
  return v.missingDays === missing && (missing > 0
    ? v.status === 'incomplete' && v.confirmedWorkedSeconds === null && v.candidateRevision === null
    : v.status === 'ready' && v.confirmedWorkedSeconds === seconds && v.candidateRevision !== null);
}
function parse(lane: CloseLane, raw: unknown, caseId: string): Ticket | Terminal | null {
  const term = z.strictObject({ status: lane === 'nonwork' ? z.literal('confirmed') : z.enum(['held', 'finalized']) }).safeParse(raw);
  if (term.success) return term.data;
  const value = (lane === 'nonwork' ? nonwork : month).safeParse(raw);
  if (!value.success || value.data.caseId !== caseId || Date.parse(value.data.expiresAt) <= Date.now()) return null;
  return 'periodStart' in value.data && !isValidMonth(value.data) ? null : value.data;
}
async function readPinned(lane: CloseLane, caseId: string, ports: CloseCasePorts, pin?: CloseCasePin,
  beforeRecheck?: (expectedWorkspace: string) => Promise<void>) {
  if (!ports.permitted() || !id.safeParse(caseId).success) return null;
  const target = workspace.safeParse(await ports.workspace());
  if (!ports.permitted() || !target.success) return null;
  const expectedWorkspace = workspaceVersion(target.data);
  if (pin && pin.expectedWorkspace !== expectedWorkspace) return null;
  const scope = { organizationId: target.data.organizationId, caseId };
  const ticket = parse(lane, await ports.read(lane, scope), caseId);
  if (!ports.permitted() || !ticket) return null;
  const expectedTicket = digest(ticket);
  if (pin && pin.expectedTicket !== expectedTicket) return null;
  // Give secondary reads no authority over this ticket. Recheck its
  // workspace, contents, and expiry after any independent menu probe.
  if (beforeRecheck) {
    await beforeRecheck(expectedWorkspace);
    if (!ports.permitted()) return null;
  }
  const current = workspace.safeParse(await ports.workspace());
  if (!ports.permitted() || !current.success || workspaceVersion(current.data) !== expectedWorkspace) return null;
  const final = parse(lane, await ports.read(lane, scope), caseId);
  if (!ports.permitted() || !final || digest(final) !== expectedTicket) return null;
  const finalWorkspace = workspace.safeParse(await ports.workspace());
  if (!ports.permitted() || !finalWorkspace.success || workspaceVersion(finalWorkspace.data) !== expectedWorkspace) return null;
  return { ticket: final, scope, pin: { caseId, lane, expectedTicket, expectedWorkspace } };
}

export async function prepareCloseCase(lane: CloseLane, caseId: string, ports: CloseCasePorts,
  beforeRecheck?: (expectedWorkspace: string) => Promise<void>, expected?: CloseCasePin) {
  try {
    if (expected && (expected.lane !== lane || expected.caseId !== caseId)) return null;
    const result = await readPinned(lane, caseId, ports, expected, beforeRecheck);
    if (!result) return null;
    const t = result.ticket;
    if (!('caseId' in t)) return { view: t, pin: result.pin };
    const commonView = {
      workerLabel: t.workerLabel, officeLabel: t.officeLabel, expiresAt: t.expiresAt,
      canReauthenticateWithPassword: t.canReauthenticateWithPassword,
    };
    const view: CloseCaseView = 'workDate' in t
      ? { ...commonView, status: t.status, workDate: t.workDate, kind: t.kind }
      : { ...commonView, status: t.status, periodStart: t.periodStart, periodEndExclusive: t.periodEndExclusive,
          days: t.days, missingDays: t.missingDays, confirmedWorkedSeconds: t.confirmedWorkedSeconds };
    return { view, pin: result.pin };
  } catch { return null; }
}

const totals = z.array(z.strictObject({
  day: date, workedSeconds: z.number().int().nonnegative().max(86400),
})).min(1).max(31);

export async function readMultiOfficeTotals(pin: CloseCasePin, view: CloseCaseView, ports: CloseCasePorts) {
  if (pin.lane !== 'month' || !('periodStart' in view) || !ports.totals || !ports.permitted()) return;
  try {
    const current = workspace.safeParse(await ports.workspace());
    if (!current.success || workspaceVersion(current.data) !== pin.expectedWorkspace || !ports.permitted()) return;
    const result = totals.safeParse(await ports.totals({ organizationId: current.data.organizationId, caseId: pin.caseId }));
    if (!result.success || !ports.permitted() || result.data.some(({ day }, i, rows) =>
      day < view.periodStart || day >= view.periodEndExclusive || (i > 0 && day <= rows[i - 1].day))) return;
    const final = workspace.safeParse(await ports.workspace());
    if (final.success && workspaceVersion(final.data) === pin.expectedWorkspace && ports.permitted()
      && Date.parse(view.expiresAt) > Date.now()) return result.data;
  } catch { return; }
}

export async function confirmCloseCase(pin: CloseCasePin, previous: CloseOutcome, form: FormData, ports: CloseCasePorts): Promise<CloseOutcome> {
  if (previous !== 'idle') return previous;
  if (!ports.permitted() || form.getAll('password').length !== 1 || form.getAll('intent').length !== 1
    || form.get('intent') !== 'confirm-fixed-close-case') return 'unavailable';
  const password = z.string().min(1).max(1024).safeParse(form.get('password'));
  if (!password.success) return 'unavailable';
  let dispatched = false;
  try {
    const before = await readPinned(pin.lane, pin.caseId, ports, pin);
    if (!before || before.ticket.status !== 'ready' || !before.ticket.canReauthenticateWithPassword) return 'unavailable';
    const proof = closeProofSchema.safeParse(await ports.proof(password.data, {
      organizationId: before.scope.organizationId, decisionId: before.ticket.caseId, reviewId: before.ticket.reviewId,
    }));
    if (!ports.permitted() || !proof.success) return 'unavailable';
    const fresh = await readPinned(pin.lane, pin.caseId, ports, pin);
    if (!fresh || fresh.ticket.status !== 'ready' || !fresh.ticket.canReauthenticateWithPassword) return 'unavailable';
    dispatched = true;
    const response = await ports.confirm(pin.lane, { ...fresh.scope, reviewId: fresh.ticket.reviewId, proof: proof.data,
      revision: 'candidateRevision' in fresh.ticket ? fresh.ticket.candidateRevision : null });
    if (!ports.permitted()) return 'unknown';
    const current = workspace.safeParse(await ports.workspace());
    if (!ports.permitted() || !current.success || workspaceVersion(current.data) !== pin.expectedWorkspace) return 'unknown';
    return response === true ? 'confirmed' : response === false ? 'unavailable' : 'unknown';
  } catch { return dispatched ? 'unknown' : 'unavailable'; }
}
