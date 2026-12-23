import 'server-only';

import { z } from 'zod';
import type { InitialSetupCaseOutcome, InitialSetupCaseSummary } from './InitialSetupCaseView';
import { parseSetupBrowserScope, sameSetupBrowserScope, type SetupBrowserScope } from './setupBrowserScope';

const uuid = z.uuid();
const jstDate = z.iso.date().refine(value => !value.startsWith('0000-'));
const instant = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)));
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const ready = z.strictObject({
  status: z.literal('ready'), caseId: uuid, reviewId: uuid,
  stage: z.enum(['review','register']), action: z.literal('initial'),
  employerLabel: label, officeLabel: label, recipientLabel: label,
  validFrom: jstDate, validUntil: jstDate, expiresAt: instant, canReauthenticateWithPassword: z.boolean(),
}).refine(candidate => candidate.validFrom < candidate.validUntil);
const registered = z.strictObject({ status: z.literal('registered'), decisionId: uuid });
const held = { state: 'held' } as const;
const denied = { state: 'denied' } as const;
const forwarded = { state: 'forwarded' } as const;

type Pin = Readonly<SetupBrowserScope & { caseId: string; reviewId: string }>;
type Ports = Readonly<{
  permitted: () => boolean;
  browserScope: () => Promise<unknown>;
  readCase: (input: Readonly<{ organizationId: string; caseId: string }>) => Promise<unknown>;
  registerCase: (input: Readonly<{ organizationId: string; caseId: string; reviewId: string; password: string }>) => Promise<unknown>;
}>;
type Pending = Readonly<{ state: 'ready'; canRegister: boolean; view: InitialSetupCaseSummary; pin: Pin }>;

export async function readOfficeSetupCasePage(caseId: unknown, ports: Pick<Ports, 'permitted' | 'browserScope' | 'readCase'>,
  expected?: SetupBrowserScope): Promise<typeof denied | typeof held | typeof forwarded | Pending> {
  if (!ports.permitted() || typeof caseId !== 'string' || !uuid.safeParse(caseId).success) return denied;
  try {
    const scope = parseSetupBrowserScope(await ports.browserScope());
    if (!scope || (expected && !sameSetupBrowserScope(expected, scope)) || !ports.permitted()) return denied;
    const raw = await ports.readCase({ organizationId: scope.organizationId, caseId });
    if (!ports.permitted()) return denied;

    const review = ready.safeParse(raw);
    const isHeld = z.strictObject({ status: z.literal('held') }).safeParse(raw).success;
    const isRegistered = registered.safeParse(raw).success;
    if (!review.success && !isRegistered && !isHeld) return denied;
    if (review.success && review.data.caseId !== caseId) return denied;
    if (!sameSetupBrowserScope(scope, parseSetupBrowserScope(await ports.browserScope())) || !ports.permitted()) return denied;
    if (!review.success) return isRegistered ? forwarded : held;

    const { reviewId, stage, employerLabel, officeLabel, recipientLabel, validFrom, validUntil, expiresAt,
      canReauthenticateWithPassword } = review.data;
    return {
      state: 'ready', pin: { ...scope, caseId, reviewId }, canRegister: stage === 'register' && canReauthenticateWithPassword,
      view: { kind: 'office', stage, employerLabel, officeLabel, subjectLabel: recipientLabel,
        effectivePeriod: { from: validFrom, until: validUntil }, deadlineAt: expiresAt },
    };
  } catch {
    return denied;
  }
}

/** Only an already independently confirmed case has a registrar action. The
 * independent reviewer has a distinct evidence requirement and never uses
 * the registration proof or the original designation evidence in its place.
 */
export async function registerOfficeSetupCaseForm(pin: Pin, data: FormData, ports: Ports):
  Promise<Exclude<InitialSetupCaseOutcome, 'ready'>> {
  if (!ports.permitted() || data.getAll('confirm').length !== 1 || data.get('confirm') !== 'register-setup-case'
    || data.getAll('password').length !== 1) return 'denied';
  const password = z.string().min(1).max(1024).safeParse(data.get('password'));
  if (!password.success) return 'denied';
  let dispatched = false;
  try {
    const current = await readOfficeSetupCasePage(pin.caseId, ports, pin);
    if (!ports.permitted() || current.state === 'denied') return 'denied';
    // A visible registered case can be read again, but never sent again.
    if (current.state === 'forwarded') return 'forwarded';
    if (current.state === 'held') return 'held';
    if (!current.canRegister || current.pin.reviewId !== pin.reviewId) return 'denied';
    dispatched = true;
    const result = await ports.registerCase({
      organizationId: pin.organizationId, caseId: pin.caseId, reviewId: pin.reviewId, password: password.data,
    });
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope())) || !ports.permitted()) return 'unknown';
    if (registered.safeParse(result).success) return 'forwarded';
    const failed = z.strictObject({ status: z.enum(['denied','held','unknown']) }).safeParse(result);
    return failed.success ? failed.data.status : 'unknown';
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}
