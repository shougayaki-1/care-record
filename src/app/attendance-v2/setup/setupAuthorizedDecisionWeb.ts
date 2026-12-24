import 'server-only';

import { z } from 'zod';
import type { InitialSetupCaseOutcome, InitialSetupCaseSummary } from './InitialSetupCaseView';
import type { SetupModeDecisionView, SetupModeOutcome } from './InitialSetupModeDecision';
import { parseSetupBrowserScope, sameSetupBrowserScope, type SetupBrowserScope } from './setupBrowserScope';

const uuid = z.uuid();
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const instant = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)));
const jstDate = z.iso.date().refine(value => !value.startsWith('0000-'));
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const password = z.string().min(1).max(1024);
const held = { state: 'held' } as const;
const denied = { state: 'denied' } as const;
type Unavailable = typeof denied | typeof held;

const readiness = z.strictObject({
  decisionId: uuid, reviewId: uuid, reviewExpiresAt: instant, canReauthenticateWithPassword: z.boolean(),
});
const modeReview = readiness.extend({
  action: z.enum(['start','finish']), organizationLabel: label, expectedModeVersion: version,
});
const initialResponsibleReview = readiness.extend({
  action: z.literal('initial'), permission: z.null(),
  employerLabel: label, officeLabel: label, recipientLabel: label,
  scopeFrom: jstDate, scopeUntil: jstDate, validFrom: jstDate, validUntil: jstDate,
}).refine(review => review.scopeFrom < review.scopeUntil && review.validFrom < review.validUntil);

type ReadPort = Readonly<{
  permitted: () => boolean;
  browserScope: () => Promise<unknown>;
  // This must be a *dedicated*, application server port: the target/mode/purpose
  // and current actor are co-checked in the real authorized SQL lookup.
  readDecision: (input: Readonly<{ organizationId: string; decisionId: string }>) => Promise<unknown>;
}>;
type Prepared<T> = Readonly<{ state: 'ready'; actor: SetupBrowserScope; review: T }>;
type ApprovalPin = Readonly<SetupBrowserScope & { decisionId: string; reviewId: string }>;
type ControlPin = ApprovalPin & Readonly<{ action: 'start' | 'finish'; expectedModeVersion: number }>;
type ReadConfirmPort<P> = ReadPort & Readonly<{
  confirmDecision: (input: Readonly<P & { password: string }>) => Promise<unknown>;
}>;
type ConfirmRequest = Readonly<{ organizationId: string; decisionId: string; reviewId: string }>;

async function readAuthorizedSetupReview<T extends z.infer<typeof readiness>>(
  decisionId: unknown, ports: ReadPort, shape: z.ZodType<T>, expected?: SetupBrowserScope,
): Promise<Prepared<T> | Unavailable> {
  if (!ports.permitted() || typeof decisionId !== 'string' || !uuid.safeParse(decisionId).success) return denied;
  try {
    const current = parseSetupBrowserScope(await ports.browserScope());
    if (!current || (expected && !sameSetupBrowserScope(expected, current)) || !ports.permitted()) return denied;
    const found = await ports.readDecision({ organizationId: current.organizationId, decisionId });
    if (!ports.permitted()) return denied;
    const expectedReady = z.strictObject({ status: z.literal('ready'), review: shape }).safeParse(found);
    const knownHold = z.strictObject({ status: z.literal('held') }).safeParse(found).success;
    if (!expectedReady.success && !knownHold) return denied;
    if (expectedReady.success && expectedReady.data.review.decisionId !== decisionId) return denied;
    const latest = parseSetupBrowserScope(await ports.browserScope());
    if (!sameSetupBrowserScope(current, latest) || !ports.permitted()) return denied;
    return expectedReady.success ? { state: 'ready', actor: current, review: expectedReady.data.review } : held;
  } catch {
    return denied;
  }
}

export async function prepareSetupModeDecisionPage(decisionId: unknown, ports: ReadPort): Promise<Unavailable | Readonly<{
  state: 'ready'; view: SetupModeDecisionView; pin: ControlPin; canConfirm: boolean;
}>> {
  const lookedUp = await readAuthorizedSetupReview(decisionId, ports, modeReview);
  if (lookedUp.state !== 'ready') return lookedUp;
  const { action, organizationLabel, reviewExpiresAt, decisionId: chosen, reviewId, expectedModeVersion, canReauthenticateWithPassword } = lookedUp.review;
  return {
    state: 'ready',
    view: { action, organizationLabel, reviewExpiresAt },
    pin: { ...lookedUp.actor, action, decisionId: chosen, reviewId, expectedModeVersion },
    canConfirm: canReauthenticateWithPassword,
  };
}

export async function prepareInitialResponsiblePage(decisionId: unknown, ports: ReadPort): Promise<Unavailable | Readonly<{
  state: 'ready'; view: InitialSetupCaseSummary; pin: ApprovalPin; canConfirm: boolean;
}>> {
  const lookedUp = await readAuthorizedSetupReview(decisionId, ports, initialResponsibleReview);
  if (lookedUp.state !== 'ready') return lookedUp;
  const {
    employerLabel, officeLabel, recipientLabel, validFrom, validUntil, scopeFrom, scopeUntil,
    reviewExpiresAt, decisionId: chosen, reviewId, canReauthenticateWithPassword,
  } = lookedUp.review;
  return {
    state: 'ready',
    view: {
      kind: 'responsible', stage: 'designate', employerLabel, officeLabel, subjectLabel: recipientLabel,
      effectivePeriod: { from: validFrom, until: validUntil }, coveredPeriod: { from: scopeFrom, until: scopeUntil },
      deadlineAt: reviewExpiresAt,
    },
    pin: { ...lookedUp.actor, decisionId: chosen, reviewId },
    canConfirm: canReauthenticateWithPassword,
  };
}

function receivedPassword(data: FormData, confirmation: string): string | null {
  if (data.getAll('confirm').length !== 1 || data.get('confirm') !== confirmation
    || data.getAll('password').length !== 1) return null;
  const value = password.safeParse(data.get('password'));
  return value.success ? value.data : null;
}

export async function confirmSetupModeForm(pin: ControlPin, data: FormData, ports: ReadConfirmPort<ConfirmRequest>):
  Promise<Exclude<SetupModeOutcome, 'ready'>> {
  if (!ports.permitted()) return 'denied';
  const value = receivedPassword(data, pin.action === 'start' ? 'start-setup-only' : 'finish-setup-only');
  if (value === null) return 'denied';
  let dispatched = false;
  try {
    const fresh = await readAuthorizedSetupReview(pin.decisionId, ports, modeReview, pin);
    if (!ports.permitted() || fresh.state === 'denied') return 'denied';
    if (fresh.state !== 'ready') return 'held';
    if (fresh.review.reviewId !== pin.reviewId || fresh.review.expectedModeVersion !== pin.expectedModeVersion
      || fresh.review.action !== pin.action || !fresh.review.canReauthenticateWithPassword) return 'denied';

    dispatched = true;
    const result = await ports.confirmDecision({ organizationId: pin.organizationId, decisionId: pin.decisionId, reviewId: pin.reviewId, password: value });
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope()))
      || !ports.permitted()) return 'unknown';
    const applied = z.strictObject({ status: z.literal('applied'), modeVersion: version }).safeParse(result);
    if (applied.success) {
      if (applied.data.modeVersion <= pin.expectedModeVersion) return 'unknown';
      return pin.action === 'start' ? 'started' : 'finished';
    }
    const other = z.strictObject({ status: z.enum(['held','denied','unknown']) }).safeParse(result);
    return other.success ? other.data.status : 'unknown';
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}

export async function confirmInitialResponsibleForm(pin: ApprovalPin, data: FormData, ports: ReadConfirmPort<ConfirmRequest>):
  Promise<Exclude<InitialSetupCaseOutcome, 'ready'>> {
  if (!ports.permitted()) return 'denied';
  const value = receivedPassword(data, 'designate-initial-responsible');
  if (value === null) return 'denied';
  let dispatched = false;
  try {
    const fresh = await readAuthorizedSetupReview(pin.decisionId, ports, initialResponsibleReview, pin);
    if (!ports.permitted() || fresh.state === 'denied') return 'denied';
    if (fresh.state !== 'ready') return 'held';
    if (fresh.review.reviewId !== pin.reviewId || !fresh.review.canReauthenticateWithPassword) return 'denied';

    dispatched = true;
    const result = z.strictObject({ status: z.enum(['applied','held','denied','unknown']) }).safeParse(
      await ports.confirmDecision({ organizationId: pin.organizationId, decisionId: pin.decisionId, reviewId: pin.reviewId, password: value }),
    );
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope()))
      || !ports.permitted() || !result.success) return 'unknown';
    return result.data.status === 'applied' ? 'designated' : result.data.status;
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}
