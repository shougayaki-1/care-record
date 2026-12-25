import { describe, expect, it, vi } from 'vitest';
import { readOwnCurrentSchedulePage, type OwnCurrentSchedulePorts } from './ownCurrentScheduleWeb';

const now = new Date('2026-07-01T12:00:00+09:00');
const workspace = { actorId: 'actor', organizationId: 'organization', sessionId: 'session' };
const admission = { month: '2026-06', grantVersion: 7, modeVersion: 12 };
const plan = { status: 'visible-current-plan', month: '2026-06', segments: [
  { status: 'current-plan', startAt: '2026-06-01T00:00:00.000000Z', endAt: '2026-06-01T01:00:00.000000Z' },
] };
function fixture() {
  return {
    permitted: vi.fn(() => true),
    readWorkspace: vi.fn<OwnCurrentSchedulePorts['readWorkspace']>(async () => workspace),
    readAdmission: vi.fn<OwnCurrentSchedulePorts['readAdmission']>(async (_org, date) =>
      date === '2026-06-01' || date === undefined ? admission : null),
    readCurrentPlan: vi.fn<OwnCurrentSchedulePorts['readCurrentPlan']>(async () => plan),
  };
}

describe('own current schedule web boundary', () => {
  it('loads the admitted month at an unqualified entry and returns only authorized navigation', async () => {
    const ports = fixture();
    const result = await readOwnCurrentSchedulePage({}, now, ports);
    expect(result).toMatchObject({
      month: { month: '2026-06', previousMonth: null, nextMonth: null },
      view: { status: 'visible-current-plan', segments: plan.segments },
    });
    expect(ports.readCurrentPlan).toHaveBeenCalledExactlyOnceWith({
      p_organization_id: workspace.organizationId, p_period_start: '2026-06-01',
      p_grant_version: admission.grantVersion, p_mode_version: admission.modeVersion,
    });
    expect(ports.readAdmission).toHaveBeenCalledWith(workspace.organizationId, '2026-05-01');
    expect(ports.readAdmission).toHaveBeenCalledWith(workspace.organizationId, '2026-07-01');
  });

  it('allows adjacent navigation only for its own exact admission in the same mode', async () => {
    const ports = fixture();
    ports.readAdmission.mockImplementation(async (_org, date) => ({
      ...admission, month: date?.slice(0, 7) ?? admission.month, modeVersion: date === '2026-07-01' ? 13 : 12,
    }));
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toMatchObject({
      month: { previousMonth: '2026-05', nextMonth: null },
    });
    expect(ports.readCurrentPlan).toHaveBeenCalledTimes(1);
  });

  it.each([
    { month: '9999-12' }, { month: '2026-00' }, { month: ['2026-06', '2026-07'] }, { staffId: 'someone' },
  ])('rejects invalid and caller-supplied scope before any reads: %j', async search => {
    const ports = fixture();
    expect(await readOwnCurrentSchedulePage(search, now, ports)).toBeNull();
    expect(ports.readWorkspace).not.toHaveBeenCalled();
    expect(ports.readCurrentPlan).not.toHaveBeenCalled();
  });

  it('does not query or disclose data for the OFF switch or a foreign month', async () => {
    const ports = fixture();
    ports.permitted.mockReturnValue(false);
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toBeNull();
    expect(ports.readWorkspace).not.toHaveBeenCalled();
    ports.permitted.mockReturnValue(true);
    expect(await readOwnCurrentSchedulePage({ month: '2026-07' }, now, ports)).toBeNull();
    expect(ports.readCurrentPlan).not.toHaveBeenCalled();
  });

  it.each(['actorId', 'sessionId', 'organizationId'] as const)('vetoes a response after a %s change', async field => {
    const ports = fixture();
    ports.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValue({ ...workspace, [field]: 'different' });
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toBeNull();
    expect(ports.readCurrentPlan).toHaveBeenCalledTimes(1);
  });

  it('vetoes in-flight feature disable and grant replacement', async () => {
    const ports = fixture();
    ports.readCurrentPlan.mockImplementationOnce(async () => {
      ports.permitted.mockReturnValue(false);
      return plan;
    });
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toBeNull();
    const replaced = fixture();
    replaced.readAdmission.mockResolvedValueOnce(admission)
      .mockResolvedValue({ ...admission, grantVersion: admission.grantVersion + 1 });
    expect(await readOwnCurrentSchedulePage({}, now, replaced)).toBeNull();
  });

  it('distinguishes a safely admitted source hold from an empty month and denies packets with extras', async () => {
    const ports = fixture();
    ports.readCurrentPlan.mockResolvedValueOnce({ status: 'source-unavailable', month: '2026-06' })
      .mockResolvedValueOnce({ ...plan, segments: [] })
      .mockResolvedValueOnce({ ...plan, segments: [{ ...plan.segments[0], clientId: 'unexpected' }] });
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toMatchObject({ view: { status: 'unavailable' } });
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toMatchObject({ view: { status: 'visible-current-plan', segments: [] } });
    expect(await readOwnCurrentSchedulePage({}, now, ports)).toBeNull();
  });
});
