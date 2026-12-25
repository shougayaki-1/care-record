import 'server-only';

import { z } from 'zod';
import type { OfficePrivilegeDecisionOutcome, OfficePrivilegeDecisionView } from './OfficePrivilegeDecisionPanel';

const id = z.uuid();
const workspace = z.strictObject({ actorId: id, organizationId: id });
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const date = z.iso.date().refine(value => !value.startsWith('0000-'));
const instant = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)));
const passwordShape = z.string().min(1).max(1024);
const ready = z.strictObject({
  status: z.literal('ready'),
  review: z.strictObject({
    decisionId: id, reviewId: id,
    action: z.enum(['initial', 'replace', 'recover', 'end-responsible', 'delegate', 'revoke-delegation', 'issue', 'revoke-grant']),
    permission: z.literal('read-office-settings').nullable(),
    employerLabel: label, officeLabel: label, recipientLabel: label,
    scopeFrom: date, scopeUntil: date, validFrom: date, validUntil: date,
    reviewExpiresAt: instant,
    canReauthenticateWithPassword: z.boolean(),
  }).refine(review => review.scopeFrom < review.scopeUntil && review.validFrom < review.validUntil
    && ((review.action === 'issue' || review.action === 'revoke-grant' || review.action === 'delegate'
      || review.action === 'revoke-delegation') === (review.permission === 'read-office-settings'))),
});

type Scope = Readonly<z.infer<typeof workspace>>;
type Pin = Readonly<Scope & { decisionId: string; reviewId: string }>;
type DataSource = Readonly<{
  permitted: () => boolean;
  getWorkspace: () => Promise<unknown>;
  readDecision: (input: Readonly<{ organizationId: string; decisionId: string }>) => Promise<unknown>;
}>;
type OperatorWebPorts = DataSource & Readonly<{
  confirmDecision: (input: Readonly<{ organizationId: string; decisionId: string; reviewId: string; password: string }>) => Promise<unknown>;
}>;

function workspaceMatches(expected: Scope, observed: unknown): boolean {
  const fresh = workspace.safeParse(observed);
  return fresh.success && fresh.data.actorId === expected.actorId && fresh.data.organizationId === expected.organizationId;
}

type PageDecision = Readonly<
  { state: 'denied' | 'held' } |
  { state: 'ready'; pin: Pin; view: OfficePrivilegeDecisionView; canReauthenticateWithPassword: boolean }
>;

const denied = { state: 'denied' } as const;
const held = { state: 'held' } as const;

export async function readOfficePrivilegeDecisionPage(decisionId: unknown, ports: DataSource, expected?: Scope): Promise<PageDecision> {
  if (!ports.permitted() || !id.safeParse(decisionId).success || typeof decisionId !== 'string') return denied;
  try {
    const selected = workspace.safeParse(await ports.getWorkspace());
    if (!selected.success || (expected && !workspaceMatches(expected, selected.data)) || !ports.permitted()) return denied;
    const observed = await ports.readDecision({ organizationId: selected.data.organizationId, decisionId });
    if (!ports.permitted()) return denied;
    const result = ready.safeParse(observed);
    // A held indication is from the already-authorized provider only; not a
    // proxy for missing scope, malformed data, or denial.
    const authorizedHold = z.strictObject({ status: z.literal('held') }).safeParse(observed).success;
    if (!result.success && !authorizedHold) return denied;
    if (!workspaceMatches(selected.data, await ports.getWorkspace()) || !ports.permitted()) return denied;
    if (!result.success) return held;
    const {
      decisionId: found, reviewId, action, permission, employerLabel, officeLabel, recipientLabel,
      scopeFrom, scopeUntil, validFrom, validUntil, reviewExpiresAt, canReauthenticateWithPassword,
    } = result.data.review;
    if (found !== decisionId) return denied;
    return {
      state: 'ready', pin: { ...selected.data, decisionId, reviewId },
      view: { action, permission, employerLabel, officeLabel, recipientLabel, scopeFrom, scopeUntil, validFrom, validUntil, reviewExpiresAt },
      canReauthenticateWithPassword,
    };
  } catch {
    return denied;
  }
}

export async function confirmOfficePrivilegeDecisionForm(pin: Pin, data: FormData, ports: OperatorWebPorts):
  Promise<Exclude<OfficePrivilegeDecisionOutcome, 'review'>> {
  if (!ports.permitted() || data.getAll('confirm').length !== 1 || data.get('confirm') !== 'apply-office-privilege'
    || data.getAll('password').length !== 1) return 'denied';
  const password = passwordShape.safeParse(data.get('password'));
  if (!password.success) return 'denied';
  let handedToProvider = false;
  try {
    const current = await readOfficePrivilegeDecisionPage(pin.decisionId, ports, pin);
    if (!ports.permitted() || current.state === 'denied') return 'denied';
    if (current.state !== 'ready') return 'held';
    if (!workspaceMatches(pin, { actorId: current.pin.actorId, organizationId: current.pin.organizationId })
      || current.pin.reviewId !== pin.reviewId || !current.canReauthenticateWithPassword) return 'denied';

    // One server call does scoped password reauthentication and atomic commit.
    // No token leaves that server call. Ignore all browser-supplied scope data.
    handedToProvider = true;
    const result = z.strictObject({ status: z.enum(['applied', 'denied', 'held', 'unknown']) }).safeParse(await ports.confirmDecision({
      organizationId: pin.organizationId, decisionId: pin.decisionId, reviewId: pin.reviewId, password: password.data,
    }));
    if (!ports.permitted() || !workspaceMatches(pin, await ports.getWorkspace()) || !ports.permitted()) return 'unknown';
    return result.success ? result.data.status : 'unknown';
  } catch {
    return handedToProvider ? 'unknown' : 'denied';
  }
}
