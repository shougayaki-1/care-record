import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readMcpAttendanceSettings, type AttendanceMcpSettingsAdapters } from './readMcpAttendanceSettings';

vi.mock('server-only', () => ({}));
beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

type Context = Parameters<typeof readMcpAttendanceSettings>[0];
type Access = NonNullable<Awaited<ReturnType<AttendanceMcpSettingsAdapters['resolveCurrentSettingsAccess']>>>;
type Snapshot = NonNullable<Awaited<ReturnType<AttendanceMcpSettingsAdapters['readNonPersonalOfficeSettings']>>>;

const context = { actor: 'fixture-actor', office: 'fixture-office', connector: 'fixture-connector', generation: 3,
  workspaceId: 'fixture-workspace' } satisfies Context;
const consent = { active: true, identityConfirmationCurrent: true, binding: context,
  grants: [{ operation: 'read', disclosure: 'non-personal-settings' }], independentlyApprovedSensitiveClasses: [] } as const;
const access = {
  mode: 'formal', modeVersion: 5, resultVersion: 8, grantVersion: 13, capabilityEnabled: true, selection: context,
  consentRevision: 'fixture-consent', settingsRevision: 'fixture-settings', consent,
  actor: { active: true, officeMembership: true, grants: ['configure'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: false },
} satisfies Access;
const snapshot = {
  workspaceId: context.workspaceId, officeId: context.office, settingsRevision: access.settingsRevision,
  workRules: 'verified', calculationSettings: 'needs-review',
} satisfies Snapshot;
const unavailable = { state: 'unavailable' };

function adaptersFor(before: Access | null = access, read: Snapshot | null = snapshot, after: Access | null = before) {
  return {
    resolveCurrentSettingsAccess: vi.fn<AttendanceMcpSettingsAdapters['resolveCurrentSettingsAccess']>()
      .mockResolvedValueOnce(before).mockResolvedValueOnce(after),
    readNonPersonalOfficeSettings: vi.fn<AttendanceMcpSettingsAdapters['readNonPersonalOfficeSettings']>().mockResolvedValue(read),
  };
}

describe('readMcpAttendanceSettings (#286, no registered transport)', () => {
  it('defaults OFF without an authority adapter and never consults the connector context', async () => {
    expect(await readMcpAttendanceSettings({ ...context, get actor(): never { throw Error('must not read'); } }))
      .toEqual(unavailable);
  });

  it('does not read any connector state when the process switch is OFF even with an adapter', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    const adapters = adaptersFor();
    expect(await readMcpAttendanceSettings(context, adapters)).toEqual(unavailable);
    expect(adapters.resolveCurrentSettingsAccess).not.toHaveBeenCalled();
  });

  it('rejects a zero connection epoch even if all adapter facts match', async () => {
    const zero = { ...context, generation: 0 };
    const adapters = adaptersFor({ ...access, selection: zero, consent: { ...consent, binding: zero } });
    expect(await readMcpAttendanceSettings(zero, adapters)).toEqual(unavailable);
    expect(adapters.resolveCurrentSettingsAccess).not.toHaveBeenCalled();
  });

  it('discards the result if the kill switch is turned OFF by the time the settings read returns', async () => {
    const adapters = adaptersFor();
    adapters.readNonPersonalOfficeSettings.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return snapshot;
    });
    expect(await readMcpAttendanceSettings(context, adapters)).toEqual(unavailable);
    expect(adapters.resolveCurrentSettingsAccess).toHaveBeenCalledTimes(1);
  });

  it('does not disclose when the switch turns OFF during the final authorization read', async () => {
    const adapters = adaptersFor();
    adapters.resolveCurrentSettingsAccess.mockReset().mockResolvedValueOnce(access).mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return access;
    });
    expect(await readMcpAttendanceSettings(context, adapters)).toEqual(unavailable);
    expect(adapters.resolveCurrentSettingsAccess).toHaveBeenCalledTimes(2);
  });

  it.each([
    { mode: 'comparison' }, { mode: 'off' }, { mode: 'normal-stop' }, { mode: 'emergency-stop' }, { capabilityEnabled: false },
    { actor: { ...access.actor, grants: ['view-own', 'view-employer-total'] } },
    { target: { ...access.target, sameOffice: false } },
    { selection: { ...context, workspaceId: 'another-workspace' } },
    { consent: { ...consent, active: false } }, { consent: { ...consent, identityConfirmationCurrent: false } },
    { consent: { ...consent, binding: { ...context, generation: 2 } } },
    { consent: { ...consent, binding: { ...context, connector: 'another-connector' } } },
    { consent: { ...consent, grants: [{ operation: 'simulate', disclosure: 'payroll' }] } },
  ] satisfies Partial<Access>[])('requires both current shared authority and exact non-personal read consent: %o', async (patch) => {
    const adapters = adaptersFor({ ...access, ...patch });
    expect(await readMcpAttendanceSettings(context, adapters)).toEqual(unavailable);
    expect(adapters.readNonPersonalOfficeSettings).not.toHaveBeenCalled();
  });

  it.each([
    null, { ...access, modeVersion: 6 }, { ...access, resultVersion: 9 }, { ...access, grantVersion: 14 },
    { ...access, consentRevision: 'new-consent' }, { ...access, settingsRevision: 'new-settings' },
    { ...access, actor: { ...access.actor, active: false } },
  ] satisfies (Access | null)[])('does not disclose already-read data after revocation, stop, or version changes', async (latest) => {
    const adapters = adaptersFor(access, snapshot, latest);
    expect(await readMcpAttendanceSettings(context, adapters)).toEqual(unavailable);
    expect(adapters.readNonPersonalOfficeSettings).toHaveBeenCalledWith(context, access.settingsRevision);
  });

  it.each([
    null, { ...snapshot, workspaceId: 'another-workspace' },
    { ...snapshot, officeId: 'another-office' }, { ...snapshot, settingsRevision: 'old-settings' },
  ] satisfies (Snapshot | null)[])('does not expose an unscoped or stale read', async (read) => {
    expect(await readMcpAttendanceSettings(context, adaptersFor(access, read))).toEqual(unavailable);
  });

  it('returns only the two validated office-level readiness states, never identities or payload rows', async () => {
    const read = { ...snapshot, grossYen: 135000, workerRef: 'fixture-worker', rawPayload: { unexpected: true } };
    const result = await readMcpAttendanceSettings(context, adaptersFor(access, read));
    expect(result).toEqual({ state: 'available', workRules: 'verified', calculationSettings: 'needs-review' });
    expect(JSON.stringify(result)).not.toMatch(/fixture-|135000|worker|connector|rawPayload/);
  });
});
