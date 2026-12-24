import 'server-only';

import { z } from 'zod';
import type { InitialSetupCaseOutcome, InitialSetupCaseSummary } from '../InitialSetupCaseView';
import { parseSetupBrowserScope, sameSetupBrowserScope, type SetupBrowserScope } from '../setupBrowserScope';

const id = z.uuid();
const day = z.iso.date().refine(date => !date.startsWith('0000-'));
const instant = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)));
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const seed = z.strictObject({
  status: z.literal('ready'), action: z.literal('initial'), intakeId: id, employerLabel: label, officeLabel: label,
  recipientLabel: label, validUntil: day, expiresAt: instant,
});
const prepare = seed.extend({ stage: z.literal('prepare') });
const review = seed.extend({ stage: z.enum(['review','register']), caseId: id, reviewId: id,
  validFrom: day, canReauthenticateWithPassword: z.boolean() })
  .refine(value => value.validFrom < value.validUntil);
const ready = z.union([prepare,review]);
const denied = { state: 'denied' } as const;
const held = { state: 'held' } as const;

export type OfficeIntakeView = Readonly<{ employerLabel: string; officeLabel: string; subjectLabel: string; validUntil: string; deadlineAt: string }>;
export type PrepareOfficeIntakeOutcome = 'ready' | 'prepared' | 'denied' | 'held' | 'unknown';

type InitPin = Readonly<SetupBrowserScope & { intakeId: string }>;
type ReviewPin = InitPin & Readonly<{ reviewId: string; caseId: string }>;

type DataPorts = Readonly<{
  permitted: () => boolean;
  browserScope: () => Promise<unknown>;
  readInbox: (selection: Readonly<{ organizationId: string }>) => Promise<unknown>;
}>;
type ExecutePorts = DataPorts & Readonly<{
  prepareIntake: (selection: Readonly<{ organizationId: string; intakeId: string }>) => Promise<unknown>;
  reviewIntake: (selection: Readonly<{ organizationId: string; intakeId: string; reviewId: string; password: string }>) => Promise<unknown>;
}>;

async function readPinnedOfficeInbox(ports: DataPorts, expected?: SetupBrowserScope) {
  if (!ports.permitted()) return denied;
  try {
    const scope = parseSetupBrowserScope(await ports.browserScope());
    if (!scope || (expected && !sameSetupBrowserScope(expected, scope)) || !ports.permitted()) return denied;
    const data = await ports.readInbox({ organizationId: scope.organizationId });
    if (!ports.permitted()) return denied;
    const reply = ready.safeParse(data);
    if (!reply.success && !z.strictObject({ status: z.literal('held') }).safeParse(data).success) return denied;
    if (!sameSetupBrowserScope(scope, parseSetupBrowserScope(await ports.browserScope())) || !ports.permitted()) return denied;
    return reply.success ? { state: 'ready' as const, scope, review: reply.data } : held;
  } catch {
    return denied;
  }
}

type InboxView = typeof denied | typeof held |
  Readonly<{ state: 'prepare'; view: OfficeIntakeView; pin: InitPin }> |
  Readonly<{ state: 'review'; view: InitialSetupCaseSummary; pin: ReviewPin; canConfirm: boolean }> |
  Readonly<{ state: 'register'; view: InitialSetupCaseSummary; href: string }>;

export async function readOfficeInboxPage(ports: DataPorts): Promise<InboxView> {
  const found = await readPinnedOfficeInbox(ports);
  if (found.state !== 'ready') return found;
  const { stage, intakeId, employerLabel, officeLabel, recipientLabel, validUntil, expiresAt } = found.review;
  const intake = { employerLabel, officeLabel, subjectLabel: recipientLabel, deadlineAt: expiresAt };
  if (found.review.stage === 'prepare') return {
    state: 'prepare',
    pin: { ...found.scope, intakeId },
    view: { ...intake, validUntil },
  };
  const view = {
    ...intake, kind: 'office' as const,
    stage: found.review.stage, effectivePeriod: { from: found.review.validFrom, until: validUntil },
  };
  if (stage === 'review') return {
    state: 'review', pin: { ...found.scope, intakeId, caseId: found.review.caseId, reviewId: found.review.reviewId },
    view, canConfirm: found.review.canReauthenticateWithPassword,
  };
  return { state: 'register', view, href: `/attendance-v2/setup/office/${found.review.caseId}` };
}

export async function prepareOfficeIntakeForm(pin: InitPin, data: FormData, ports: ExecutePorts):
  Promise<Exclude<PrepareOfficeIntakeOutcome, 'ready'>> {
  if (!ports.permitted() || data.getAll('confirm').length !== 1 || data.get('confirm') !== 'prepare-office-intake') return 'denied';
  let dispatched = false;
  try {
    const current = await readPinnedOfficeInbox(ports, pin);
    if (!ports.permitted() || current.state === 'denied') return 'denied';
    if (current.state === 'held') return 'held';
    if (current.review.stage !== 'prepare' || current.review.intakeId !== pin.intakeId) return 'denied';
    dispatched = true;
    const response = await ports.prepareIntake({ organizationId: pin.organizationId, intakeId: pin.intakeId });
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope()))
      || !ports.permitted()) return 'unknown';
    if (z.strictObject({ status: z.literal('prepared'), caseId: id }).safeParse(response).success) return 'prepared';
    const no = z.strictObject({ status: z.enum(['denied','held','unknown']) }).safeParse(response);
    return no.success ? no.data.status : 'unknown';
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}

export async function confirmOfficeIntakeReviewForm(pin: ReviewPin, data: FormData, ports: ExecutePorts):
  Promise<Exclude<InitialSetupCaseOutcome, 'ready'>> {
  if (!ports.permitted() || data.getAll('confirm').length !== 1 || data.get('confirm') !== 'confirm-setup-review'
    || data.getAll('password').length !== 1) return 'denied';
  const password = z.string().min(1).max(1024).safeParse(data.get('password'));
  if (!password.success) return 'denied';
  let dispatched = false;
  try {
    const current = await readPinnedOfficeInbox(ports, pin);
    if (!ports.permitted() || current.state === 'denied') return 'denied';
    if (current.state === 'held') return 'held';
    const r = current.review;
    if (r.stage !== 'review' || r.intakeId !== pin.intakeId || r.caseId !== pin.caseId || r.reviewId !== pin.reviewId
      || !r.canReauthenticateWithPassword) return 'denied';
    dispatched = true;
    const response = z.strictObject({ status: z.enum(['confirmed','held','denied','unknown']) }).safeParse(
      await ports.reviewIntake({ organizationId: pin.organizationId, intakeId: pin.intakeId, reviewId: pin.reviewId, password: password.data }),
    );
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope()))
      || !ports.permitted() || !response.success) return 'unknown';
    return response.data.status;
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}
