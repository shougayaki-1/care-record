import 'server-only';

import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { isPrivilegeActiveAt } from '../privileged-delegation/privilegeScope';
import { evaluateAttendancePrivilegeUse, type AttendancePrivilegeReceipt, type AttendancePrivilegeUseInput } from '../privileged-delegation/privilegeUse';
import { readMcpAttendanceSettings, type AttendanceMcpSettingsAdapters } from './readMcpAttendanceSettings';

type SettingsAccess = NonNullable<Awaited<ReturnType<AttendanceMcpSettingsAdapters['resolveCurrentSettingsAccess']>>>;
type SettingsRead = AttendanceMcpSettingsAdapters['readNonPersonalOfficeSettings'];
type PrivilegeFacts = Omit<AttendancePrivilegeUseInput, 'phase' | 'channel' | 'operation' | 'projection' | 'runtimePermitted'>;

const selector = z.strictObject({ organization_id: z.uuid() });
const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
const generation = z.int().positive();
const verifiedOAuth = z.strictObject({
  // Proven by the server behind the existing OAuth boundary, never from MCP
  // tool arguments, local token decoding, or an old connection list.
  active: z.literal(true),
  accountId: z.uuid(),
  sessionId: z.uuid(),
  clientId: z.uuid(),
  connectorId: key,
  connectionGeneration: generation,
});
const consentLink = z.strictObject({ version: generation, revision: key });

type Binding = Readonly<{
  oauth: Readonly<z.output<typeof verifiedOAuth>>;
  grant: AttendancePrivilegeReceipt;
  effectiveOn: string;
  workspaceId: string;
}>;
type Phase = Readonly<{ phase: 'admit' }> | Readonly<{ phase: 'execute'; admitted: Binding }>;
type Admission = Readonly<{
  oauth: z.input<typeof verifiedOAuth>;
  privilege: PrivilegeFacts;
  // Two representations issued by the same independent current consent record.
  consentLink: z.input<typeof consentLink>;
  settingsAccess: SettingsAccess;
}>;

export type AttendanceMcpTransportSources = Readonly<{
  // Captures the authenticated MCP session in the server closure. Resolve
  // verified OAuth/connector, canonical #509 identity and #510 grant facts,
  // office switch and independently sourced consent for this moment. The
  // provided prior receipt is comparison-only, and cannot replace a fresh read.
  resolveCurrentAdmission: (organizationId: string, stage: Phase) => Promise<Admission | null>;
  // The datastore must pin this office/read grant at read time under its own
  // user-scoped RLS. A service role or the Edge gate alone is not authorization.
  readAuthorizedSettings: (scope: Binding, settingsRevision: string) => ReturnType<SettingsRead>;
}>;

const unavailable = Object.freeze({ state: 'unavailable' } as const);

function immutableReceipt(receipt: AttendancePrivilegeReceipt): AttendancePrivilegeReceipt {
  return Object.freeze({
    ...receipt, basis: Object.freeze({ ...receipt.basis }),
    actorCanonical: Object.freeze({ ...receipt.actorCanonical }),
    targetCanonical: Object.freeze({ ...receipt.targetCanonical }),
    scope: Object.freeze({ ...receipt.scope, period: Object.freeze({ ...receipt.scope.period }) }),
  });
}

function sameOAuth(a: Binding['oauth'], b: Binding['oauth']) {
  return a.accountId === b.accountId && a.sessionId === b.sessionId && a.clientId === b.clientId &&
    a.connectorId === b.connectorId && a.connectionGeneration === b.connectionGeneration;
}

function checkedAdmission(raw: Admission | null, organizationId: string, stage: Phase) {
  if (!raw) return null;
  const oauth = verifiedOAuth.safeParse(raw.oauth);
  const consent = consentLink.safeParse(raw.consentLink);
  const access = raw.settingsAccess;
  const selection = access?.selection;
  const facts = raw.privilege;
  const scope = facts?.target?.scope;
  if (!oauth.success || !consent.success || !selection || !scope || scope.kind !== 'office-settings' ||
      scope.organizationId !== organizationId || facts.actor?.actorId !== oauth.data.accountId ||
      !isPrivilegeActiveAt(scope.period, facts.nowJstDate) || facts.mode !== 'formal' || access.mode !== facts.mode ||
      selection.actor !== oauth.data.accountId || selection.connector !== oauth.data.connectorId ||
      selection.generation !== oauth.data.connectionGeneration || selection.office !== scope.officeId ||
      !key.safeParse(selection.workspaceId).success || access.consentRevision !== consent.data.revision) return null;

  const previous = stage.phase === 'execute' ? stage.admitted : undefined;
  if (previous && (!sameOAuth(oauth.data, previous.oauth) || facts.nowJstDate !== previous.effectiveOn ||
      selection.workspaceId !== previous.workspaceId)) return null;
  const decision = evaluateAttendancePrivilegeUse({
    ...facts, phase: stage.phase, channel: 'mcp', operation: 'read-office-settings',
    projection: undefined, runtimePermitted: true,
  }, previous?.grant);
  if (decision.status !== 'allowed') return null;
  const receipt = decision.receipt;
  if (receipt.boundary !== 'static-settings' || receipt.mcpConnectionVersion !== oauth.data.connectionGeneration ||
      receipt.mcpConsentVersion !== consent.data.version || receipt.grantVersion !== access.grantVersion ||
      receipt.modeVersion !== access.modeVersion || receipt.resultVersion !== access.resultVersion) return null;

  const binding: Binding = Object.freeze({
    oauth: Object.freeze(oauth.data), grant: immutableReceipt(receipt),
    effectiveOn: receipt.authorizationDate, workspaceId: selection.workspaceId,
  });
  return { binding, access, selection };
}

/**
 * Server transport boundary for the existing #286 settings reader. A future
 * authenticated MCP registration can call it only with authoritative ports.
 * This module registers nothing and cannot send, store, approve or finalize.
 */
export async function readMcpSettingsFromOAuth(input: unknown, sources?: AttendanceMcpTransportSources) {
  if (!isAttendanceV2RuntimePermitted() || !sources) return unavailable;
  try {
    const parsed = selector.safeParse(input);
    if (!parsed.success) return unavailable;
    const organizationId = parsed.data.organization_id;
    const admit = { phase: 'admit' } as const;
    const evidence = await sources.resolveCurrentAdmission(organizationId, admit);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const first = checkedAdmission(evidence, organizationId, admit);
    if (!first) return unavailable;
    const { binding, selection } = first;

    let pendingFirst = true;
    return await readMcpAttendanceSettings(selection, {
      resolveCurrentSettingsAccess: async () => {
        if (!isAttendanceV2RuntimePermitted()) return null;
        if (pendingFirst) {
          pendingFirst = false;
          return first.access;
        }
        // For this read, execute is the final shared gate before disclosure;
        // the scope remains fixed instead of following a remapped identity.
        const execute = { phase: 'execute', admitted: binding } as const;
        const latest = await sources.resolveCurrentAdmission(organizationId, execute);
        if (!isAttendanceV2RuntimePermitted()) return null;
        return checkedAdmission(latest, organizationId, execute)?.access ?? null;
      },
      readNonPersonalOfficeSettings: (_selected, revision) => sources.readAuthorizedSettings(binding, revision),
    });
  } catch {
    // Errors, existence, scope, identity, versions and callback details are
    // deliberately indistinguishable to an unpermitted external caller.
    return unavailable;
  }
}
