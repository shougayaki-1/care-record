import 'server-only';

import { z } from 'zod';
import type { InitialSetupCaseOutcome } from '../InitialSetupCaseView';
import { parseSetupBrowserScope, sameSetupBrowserScope, type SetupBrowserScope } from '../setupBrowserScope';

const uuid = z.uuid();
const purposeSchema = z.enum(['review','register']);
type Purpose = z.infer<typeof purposeSchema>;

const code = z.string().regex(/^[A-Z0-9][A-Z0-9-]{5,31}$/u);
const date = z.iso.date().refine(value => !value.startsWith('0000-'));
const instant = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)));
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const refs = z.strictObject({ intentId: uuid, reviewId: uuid });
const baseCase = z.object({ caseCode: code, expiresAt: instant });
const candidates = z.discriminatedUnion('state', [
  baseCase.extend({ state: z.literal('start'), sourceId: uuid, sourceVersion: version }).strict(),
  baseCase.extend({ state: z.literal('awaiting-review'), ...refs.shape }).strict(),
  baseCase.extend({ state: z.literal('review'), ...refs.shape }).strict(),
  baseCase.extend({ state: z.literal('register'), ...refs.shape }).strict(),
]);
const listReply = z.strictObject({ state: z.literal('available'), cases: z.array(candidates).min(1).max(50) });

const detailReply = z.object({
  state: z.literal('ready'), organizationId: uuid, ...refs.shape, purpose: purposeSchema,
  caseCode: code, expiresAt: instant, issuerValidUntil: date,
  operatorEffectiveFrom: date, operatorEffectiveUntil: date.nullable(),
  reviewerEffectiveFrom: date, reviewerEffectiveUntil: date.nullable(),
  signerEffectiveFrom: date, signerEffectiveUntil: date.nullable(),
  canReauthenticateWithPassword: z.boolean(),
}).refine(r => [
  [r.operatorEffectiveFrom, r.operatorEffectiveUntil],
  [r.reviewerEffectiveFrom, r.reviewerEffectiveUntil],
  [r.signerEffectiveFrom, r.signerEffectiveUntil],
].every(([from, until]) => from !== null && (until === null || from < until)));

type ScopePort = Readonly<{ permitted: () => boolean; browserScope: () => Promise<unknown> }>;
type ListPort = ScopePort & Readonly<{
  listCases: (selection: Readonly<{ organizationId: string; purpose: Purpose }>) => Promise<unknown>;
}>;
type StartPin = Readonly<SetupBrowserScope & { caseCode: string; sourceId: string; sourceVersion: number }>;
type StartPort = ListPort & Readonly<{
  prepareCase: (request: Readonly<{ organizationId: string; sourceId: string; sourceVersion: number }>) => Promise<unknown>;
}>;
type DetailPin = Readonly<SetupBrowserScope & { caseCode: string; intentId: string; reviewId: string; purpose: Purpose }>;
type DetailPort = ScopePort & Readonly<{
  readCase: (ref: Readonly<{ organizationId: string; intentId: string; reviewId: string; purpose: Purpose }>) => Promise<unknown>;
}>;
type ConfirmPort = DetailPort & Readonly<{
  reviewCase: (request: Readonly<{ organizationId: string; intentId: string; reviewId: string; password: string }>) => Promise<unknown>;
  registerCase: (request: Readonly<{ organizationId: string; intentId: string; reviewId: string; password: string }>) => Promise<unknown>;
}>;

export type IdentityOnboardingCaseListView = Readonly<{
  caseCode: string; expiresAt: string; state: 'start' | 'awaiting-review' | 'review' | 'register'; href?: string;
}>;
export type IdentityOnboardingDetailView = Readonly<{
  purpose: Purpose; caseCode: string; expiresAt: string; issuerValidUntil: string;
  periods: readonly Readonly<{ role: 'registrar' | 'reviewer' | 'signer'; from: string; until: string | null }>[];
}>;
export type StartOnboardingOutcome = 'ready' | 'prepared' | 'denied' | 'unknown';

function validListForPurpose(
  cases: readonly z.infer<typeof candidates>[], purpose: Purpose,
) {
  return new Set(cases.map(item => item.caseCode)).size === cases.length
    && cases.every(item => purpose === 'review' ? item.state === 'review' : item.state !== 'review');
}

async function readList(purpose: Purpose, ports: ListPort, expected?: SetupBrowserScope) {
  if (!ports.permitted()) return null;
  try {
    const scope = parseSetupBrowserScope(await ports.browserScope());
    if (!scope || (expected && !sameSetupBrowserScope(expected, scope)) || !ports.permitted()) return null;
    const list = listReply.safeParse(await ports.listCases({ purpose, organizationId: scope.organizationId }));
    if (!list.success || !validListForPurpose(list.data.cases, purpose) || !ports.permitted()) return null;
    if (!sameSetupBrowserScope(scope, parseSetupBrowserScope(await ports.browserScope())) || !ports.permitted()) return null;
    return { scope, cases: list.data.cases };
  } catch {
    return null;
  }
}

export async function readIdentityOnboardingList(purpose: unknown, ports: ListPort): Promise<Readonly<{
  purpose: Purpose; cases: readonly Readonly<{ view: IdentityOnboardingCaseListView; startPin?: StartPin }>[];
}> | null> {
  const chosen = purposeSchema.safeParse(purpose);
  if (!chosen.success) return null;
  const result = await readList(chosen.data, ports);
  if (!result) return null;
  return {
    purpose: chosen.data,
    cases: result.cases.map(item => {
      const view = { caseCode: item.caseCode, expiresAt: item.expiresAt, state: item.state };
      if (item.state === 'start') {
        return { view, startPin: { ...result.scope, caseCode: item.caseCode, sourceId: item.sourceId, sourceVersion: item.sourceVersion } };
      }
      if (item.state === 'awaiting-review') return { view };
      return { view: { ...view, href: `/attendance-v2/setup/identity/${chosen.data}/${item.intentId}/${item.reviewId}` } };
    }),
  };
}

export async function prepareIdentityOnboardingForm(pin: StartPin, fields: FormData, ports: StartPort):
  Promise<Exclude<StartOnboardingOutcome, 'ready'>> {
  if (!ports.permitted() || fields.getAll('confirm').length !== 1 || fields.get('confirm') !== 'start-identity-case') return 'denied';
  let dispatched = false;
  try {
    const current = await readList('register', ports, pin);
    if (!current || !ports.permitted() || !current.cases.some(item => item.state === 'start' && item.caseCode === pin.caseCode
      && item.sourceId === pin.sourceId && item.sourceVersion === pin.sourceVersion)) return 'denied';
    dispatched = true;
    const result = await ports.prepareCase({ organizationId: pin.organizationId, sourceId: pin.sourceId, sourceVersion: pin.sourceVersion });
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope()))
      || !ports.permitted()) return 'unknown';
    if (z.strictObject({ state: z.literal('prepared'), ...refs.shape }).safeParse(result).success) return 'prepared';
    return 'unknown';
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}

async function readDetail(purpose: Purpose, request: z.infer<typeof refs>, ports: DetailPort, expected?: SetupBrowserScope) {
  if (!ports.permitted()) return null;
  try {
    const scope = parseSetupBrowserScope(await ports.browserScope());
    if (!scope || (expected && !sameSetupBrowserScope(expected, scope)) || !ports.permitted()) return null;
    const current = detailReply.safeParse(await ports.readCase({ organizationId: scope.organizationId, ...request, purpose }));
    if (!current.success || !ports.permitted() || current.data.purpose !== purpose ||
      current.data.organizationId !== scope.organizationId || current.data.intentId !== request.intentId ||
      current.data.reviewId !== request.reviewId) return null;
    if (!sameSetupBrowserScope(scope, parseSetupBrowserScope(await ports.browserScope())) || !ports.permitted()) return null;
    return { scope, ready: current.data };
  } catch {
    return null;
  }
}

export async function readIdentityOnboardingDetail(purpose: unknown, review: unknown, ports: DetailPort): Promise<Readonly<{
  view: IdentityOnboardingDetailView; canConfirm: boolean; pin: DetailPin;
}> | null> {
  const chosen = purposeSchema.safeParse(purpose);
  const request = refs.safeParse(review);
  if (!chosen.success || !request.success) return null;
  const item = await readDetail(chosen.data, request.data, ports);
  if (!item) return null;
  const { ready: r } = item;
  return {
    pin: { ...item.scope, ...request.data, purpose: chosen.data, caseCode: r.caseCode },
    canConfirm: r.canReauthenticateWithPassword,
    view: {
      purpose: chosen.data, caseCode: r.caseCode, expiresAt: r.expiresAt, issuerValidUntil: r.issuerValidUntil,
      periods: [
        { role: 'registrar', from: r.operatorEffectiveFrom, until: r.operatorEffectiveUntil },
        { role: 'reviewer', from: r.reviewerEffectiveFrom, until: r.reviewerEffectiveUntil },
        { role: 'signer', from: r.signerEffectiveFrom, until: r.signerEffectiveUntil },
      ],
    },
  };
}

export async function confirmIdentityOnboardingForm(pin: DetailPin, data: FormData, ports: ConfirmPort):
  Promise<Exclude<InitialSetupCaseOutcome, 'ready'>> {
  const intent = pin.purpose === 'review' ? 'confirm-identity-case-review' : 'register-identity-case';
  if (!ports.permitted() || data.getAll('confirm').length !== 1 || data.get('confirm') !== intent
    || data.getAll('password').length !== 1) return 'denied';
  const password = z.string().min(1).max(1024).safeParse(data.get('password'));
  if (!password.success) return 'denied';
  let dispatched = false;
  try {
    const refs = { intentId: pin.intentId, reviewId: pin.reviewId };
    const fresh = await readDetail(pin.purpose, refs, ports, pin);
    if (!fresh || !ports.permitted() || !fresh.ready.canReauthenticateWithPassword || fresh.ready.caseCode !== pin.caseCode) return 'denied';
    dispatched = true;
    const request = { organizationId: pin.organizationId, ...refs, password: password.data };
    const observed = await (pin.purpose === 'review' ? ports.reviewCase(request) : ports.registerCase(request));
    if (!ports.permitted() || !sameSetupBrowserScope(pin, parseSetupBrowserScope(await ports.browserScope()))
      || !ports.permitted()) return 'unknown';
    const parsed = z.strictObject({ state: z.enum(['applied','unknown','unavailable']) }).safeParse(observed);
    if (!parsed.success || parsed.data.state === 'unknown') return 'unknown';
    if (parsed.data.state === 'unavailable') return 'held';
    return pin.purpose === 'review' ? 'confirmed' : 'registered';
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}
