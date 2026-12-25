import 'server-only';

import { z } from 'zod';
import type { IdentityDecisionOutcome, IdentityDecisionView } from './IdentityDecisionPanel';

const opaqueId = z.uuid();
const workspace = z.strictObject({ actorId: opaqueId, organizationId: opaqueId });
const passwordShape = z.string().min(1).max(1024);
const reauthToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const modeVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.iso.date().refine(value => !value.startsWith('0000-'));

const readyDecision = z.strictObject({
  state: z.literal('ready'),
  operation: z.enum(['register', 'rebind']),
  effectiveFrom: date,
  effectiveUntil: date.nullable(),
  legacyStaffDisplay: z.string().min(1).max(100).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value)),
  modeVersion,
  canReauthenticateWithPassword: z.boolean(),
}).refine(decision => decision.effectiveUntil === null || decision.effectiveFrom < decision.effectiveUntil);

type Selection = Readonly<z.infer<typeof workspace>>;
type Pin = Readonly<Selection & { decisionId: string; modeVersion: number }>;

type IdentityDecisionWebReads = Readonly<{
  permitted: () => boolean;
  getWorkspace: () => Promise<unknown>;
  readDecision: (requested: Readonly<{ organizationId: string; decisionId: string }>) => Promise<unknown>;
}>;

type DecisionRequest = Readonly<{ organizationId: string; decisionId: string; expectedModeVersion: number }>;
type IdentityDecisionWebPorts = IdentityDecisionWebReads & Readonly<{
  reauthenticateDecision: (requested: DecisionRequest & Readonly<{ password: string }>) => Promise<unknown>;
  applyDecision: (requested: DecisionRequest & Readonly<{ reauthToken: string }>) => Promise<unknown>;
}>;

function matchesWorkspace(expected: Selection, observed: unknown) {
  const fresh = workspace.safeParse(observed);
  return fresh.success && fresh.data.actorId === expected.actorId && fresh.data.organizationId === expected.organizationId;
}

export async function readIdentityDecisionPage(decisionId: unknown, ports: IdentityDecisionWebReads): Promise<
  Readonly<{ pin: Pin; decision: IdentityDecisionView; canReauthenticateWithPassword: boolean }> | null
> {
  if (!ports.permitted() || !opaqueId.safeParse(decisionId).success || typeof decisionId !== 'string') return null;
  try {
    const selected = workspace.safeParse(await ports.getWorkspace());
    if (!selected.success || !ports.permitted()) return null;
    const { organizationId } = selected.data;
    const parsed = readyDecision.safeParse(await ports.readDecision({ organizationId, decisionId }));
    if (!parsed.success || !ports.permitted()) return null;
    if (!matchesWorkspace(selected.data, await ports.getWorkspace()) || !ports.permitted()) return null;
    const { operation, effectiveFrom, effectiveUntil, legacyStaffDisplay, modeVersion, canReauthenticateWithPassword } = parsed.data;
    return {
      pin: { ...selected.data, decisionId, modeVersion },
      decision: { operation, effectiveFrom, effectiveUntil, legacyStaffDisplay },
      canReauthenticateWithPassword,
    };
  } catch {
    return null;
  }
}

/** Treat the form as a confirmation only. The selected actor, office, mode and
 * server-issued decision are the captured server values, never form fields.
 * The current password is sent only to the scope-bound reauthentication port;
 * the resulting one-shot receipt never leaves the server. The actual apply
 * independently reauthorizes under one DB transaction.
 */
export async function applyIdentityDecisionForm(pin: Pin, formData: FormData, ports: IdentityDecisionWebPorts):
  Promise<Exclude<IdentityDecisionOutcome, 'idle'>> {
  if (!ports.permitted() || formData.getAll('confirm').length !== 1 || formData.get('confirm') !== 'apply-identity'
    || formData.getAll('password').length !== 1) return 'unavailable';
  const password = passwordShape.safeParse(formData.get('password'));
  if (!password.success) return 'unavailable';
  const request = { organizationId: pin.organizationId, decisionId: pin.decisionId, expectedModeVersion: pin.modeVersion };
  let dispatched = false;
  try {
    if (!matchesWorkspace(pin, await ports.getWorkspace()) || !ports.permitted()) return 'unavailable';
    const current = readyDecision.safeParse(await ports.readDecision({ organizationId: pin.organizationId, decisionId: pin.decisionId }));
    if (!current.success || current.data.modeVersion !== pin.modeVersion || !current.data.canReauthenticateWithPassword
      || !ports.permitted()) return 'unavailable';
    if (!matchesWorkspace(pin, await ports.getWorkspace()) || !ports.permitted()) return 'unavailable';
    const proof = z.strictObject({ status: z.literal('ready'), token: reauthToken }).safeParse(await ports.reauthenticateDecision({
      ...request, password: password.data,
    }));
    if (!proof.success || !ports.permitted() || !matchesWorkspace(pin, await ports.getWorkspace()) || !ports.permitted()) {
      return 'unavailable';
    }

    dispatched = true;
    const result = z.strictObject({ state: z.enum(['applied', 'unavailable', 'unknown']) }).safeParse(await ports.applyDecision({
      ...request, reauthToken: proof.data.token,
    }));
    if (!ports.permitted() || !matchesWorkspace(pin, await ports.getWorkspace()) || !ports.permitted()) return 'unknown';
    return result.success ? result.data.state : 'unknown';
  } catch {
    return dispatched ? 'unknown' : 'unavailable';
  }
}
