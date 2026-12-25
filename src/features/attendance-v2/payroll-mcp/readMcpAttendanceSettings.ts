import 'server-only';

import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { evaluateAttendanceMcpConsent, isAttendanceMcpConnectionGeneration, type AttendanceMcpConsentInput } from './attendanceMcpConsent';

type Binding = AttendanceMcpConsentInput['requestedBinding'];
type SettingsSelection = Binding & Readonly<{ workspaceId: string }>;

// This is authenticated connector context, never a model argument or an OAuth token. No
// production transport is registered by this module. The independently scoped reader
// must still honor the datastore's actual identity / membership / RLS requirements.
type CurrentMcpSettingsAccess = Pick<ResolvedAttendanceAccess, 'mode' | 'modeVersion' | 'resultVersion' | 'actor' | 'target'> &
  Pick<AttendanceMcpConsentInput, 'capabilityEnabled' | 'consent'> & Readonly<{
    selection: SettingsSelection;
    grantVersion: number;
    consentRevision: string;
    settingsRevision: string;
  }>;

type Readiness = 'verified' | 'needs-review';
type OfficeSettingsRead = Readonly<{
  workspaceId: string;
  officeId: string;
  settingsRevision: string;
  workRules: Readiness;
  calculationSettings: Readiness;
}>;

export type AttendanceMcpSettingsAdapters = Readonly<{
  resolveCurrentSettingsAccess: (selection: SettingsSelection) => Promise<CurrentMcpSettingsAccess | null>;
  // Read only non-personal, predefined office configuration readiness.
  readNonPersonalOfficeSettings: (selection: SettingsSelection, settingsRevision: string) => Promise<OfficeSettingsRead | null>;
}>;

type SettingsResponse =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'available'; workRules: Readiness; calculationSettings: Readiness }>;

const unavailable = { state: 'unavailable' } as const;

function key(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function sameSelection(a: SettingsSelection | undefined, b: SettingsSelection) {
  return a?.actor === b.actor && a.office === b.office && a.connector === b.connector && a.generation === b.generation &&
    a.workspaceId === b.workspaceId;
}

function permits(
  evidence: CurrentMcpSettingsAccess | null,
  requested: SettingsSelection,
  stage: ResolvedAttendanceAccess['stage'],
): evidence is CurrentMcpSettingsAccess {
  if (!evidence || !sameSelection(evidence.selection, requested) ||
      evidence.capabilityEnabled !== true || !Number.isSafeInteger(evidence.grantVersion) || evidence.grantVersion < 0 ||
      !key(evidence.consentRevision) || !key(evidence.settingsRevision)) return false;
  const shared = evaluateAttendanceAccess({ ...evidence, stage, channel: 'mcp', capability: 'configure' });
  if (shared.sharedGate !== 'passes' || shared.projection !== 'existing-scope') return false;
  return evaluateAttendanceMcpConsent({
    sharedGate: 'passes', capabilityEnabled: evidence.capabilityEnabled,
    requestedBinding: requested, consent: evidence.consent, operation: 'read', disclosure: 'non-personal-settings',
  }).permittedByMcpConsent;
}

function readiness(value: unknown): value is Readiness {
  return value === 'verified' || value === 'needs-review';
}

/**
 * Narrow new V2 MCP read handler, intentionally not registered with the existing
 * MCP transport. It can only return two office-level configuration statuses.
 */
export async function readMcpAttendanceSettings(
  authenticatedContext: SettingsSelection,
  adapters?: AttendanceMcpSettingsAdapters,
): Promise<SettingsResponse> {
  if (!isAttendanceV2RuntimePermitted() || !adapters) return unavailable;
  try {
    const { actor, office, connector, generation, workspaceId } = authenticatedContext;
    if (![actor, office, connector, workspaceId].every(key) || !isAttendanceMcpConnectionGeneration(generation)) return unavailable;
    const requested = Object.freeze({ actor, office, connector, generation, workspaceId });

    const authorized = await adapters.resolveCurrentSettingsAccess(requested);
    if (!isAttendanceV2RuntimePermitted() || !permits(authorized, requested, { phase: 'admit' })) return unavailable;
    const { mode, modeVersion, resultVersion, grantVersion, consentRevision, settingsRevision } = authorized;
    const read = await adapters.readNonPersonalOfficeSettings(requested, settingsRevision);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const current = await adapters.resolveCurrentSettingsAccess(requested);
    if (!isAttendanceV2RuntimePermitted() || !permits(current, requested, { phase: 'execute', expectedModeVersion: modeVersion, expectedResultVersion: resultVersion }) ||
        current.mode !== mode || current.grantVersion !== grantVersion || current.consentRevision !== consentRevision || current.settingsRevision !== settingsRevision ||
        read?.workspaceId !== workspaceId || read.officeId !== office || read.settingsRevision !== settingsRevision ||
        !readiness(read.workRules) || !readiness(read.calculationSettings)) return unavailable;

    const { workRules, calculationSettings } = read;
    return { state: 'available', workRules, calculationSettings };
  } catch {
    return unavailable;
  }
}
