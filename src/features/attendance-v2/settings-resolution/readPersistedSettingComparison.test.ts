import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPersistedAttendanceSettingComparison } from './readPersistedSettingComparison';

const mock = vi.hoisted(() => ({ user: vi.fn(), create: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mock.user, createSessionClient: mock.create }));

const id = (n: number) => `a2840000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const selection = { organizationId: id(1), targetId: id(2), axis: 'contract-and-work-condition', key: 'baseWage', onDate: '2026-12-22' } as const;
const head = {
  ...selection, actorId: id(3), mode: 'comparison', modeVersion: 1, grantVersion: 2, headVersion: 3,
  version: 4, ruleVersion: id(5), contextVersion: id(6), coverageFrom: '2026-09-01', coverageUntil: null,
  valueKind: 'integer', allowedLayers: ['organization','workplace','group','staff'],
  expectedCandidates: 3, expectedPriorities: 2,
};
const organization = { revisionId: id(21), layer: 'organization', sourceId: id(11), from: '2026-01-01', until: null, local: { kind: 'set', value: 0 } };
const a = { ...organization, revisionId: id(22), layer: 'group', sourceId: id(12), local: { kind: 'set', value: 1300 } };
const b = { ...organization, revisionId: id(23), layer: 'group', sourceId: id(13), local: { kind: 'set', value: 1500 } };
const priorities = [{ sourceId: id(12), standardRank: 0, itemRank: 1 }, { sourceId: id(13), standardRank: 1, itemRank: 0 }];
const snapshot = { head, entries: [organization,a,b], priorities };
const origin = { layer: 'group', sourceId: id(13), revisionId: id(23), effective: { from: '2026-01-01', until: null } };
const versions = { ruleVersion: id(5), contextVersion: id(6) };
const rpcArgs = {
  p_organization_id: selection.organizationId, p_axis: selection.axis, p_target_id: selection.targetId,
  p_item_key: selection.key, p_on_date: selection.onDate,
};
const stale = { status: 'unresolved', reason: 'snapshot-mismatch' };

describe('durable setting comparison', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mock.user.mockResolvedValue({ id: id(3) });
    mock.create.mockResolvedValue({ rpc: mock.rpc });
    mock.rpc.mockImplementation(async name => ({
      data: name === 'read_attendance_v2_setting_comparison_snapshot' ? snapshot : head,
      error: null,
    }));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('OFF resolves before selection reading or authentication', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', undefined);
    const trapped = { ...selection, get organizationId(): string { throw new Error('must not inspect'); } };
    await expect(readPersistedAttendanceSettingComparison(trapped)).resolves.toEqual({ status: 'off' });
    expect(mock.user).not.toHaveBeenCalled();
  });
  it('uses browser-session scoped values and resolves item-specific group override with provenance', async () => {
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({
      status: 'comparison-only', value: 1500, origins: [origin], versions,
    });
    expect(mock.rpc).toHaveBeenNthCalledWith(1,'read_attendance_v2_setting_comparison_snapshot',rpcArgs);
    expect(mock.rpc).toHaveBeenNthCalledWith(2,'read_attendance_v2_setting_comparison_head',rpcArgs);
    expect(mock.user).toHaveBeenCalledTimes(2);
  });
  it('holds equally ranked unequal values without using name or input order', async () => {
    mock.rpc.mockResolvedValueOnce({ data: { ...snapshot, priorities: priorities.map(r => ({ ...r, itemRank:0 })) }, error: null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status: 'unresolved', reason: 'group-conflict' });
  });
  it.each([0,false])('preserves explicit %s and effective-dated inherit to parent without filling missing values', async value => {
    const variant = { ...head, expectedCandidates: 3, expectedPriorities: 0, valueKind: typeof value === 'boolean' ? 'boolean' : 'integer' };
    mock.rpc.mockResolvedValueOnce({ data: {
      head: variant, priorities: [], entries: [
        { ...organization, local: { kind:'set', value } },
        { ...a, layer: 'staff', until: '2026-12-22', local: { kind: 'set', value: typeof value === 'boolean' ? true : 1 } },
        { ...b, layer: 'staff', sourceId: a.sourceId, from: '2026-12-22', local: { kind: 'inherit' } },
      ],
    }, error: null }).mockResolvedValueOnce({ data: variant, error: null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toMatchObject({
      status: 'comparison-only', value, origins: [{ layer: 'organization' }], versions,
    });
  });
  it.each([
    { actorId: id(41) }, { organizationId:id(41) }, { axis:'employer-staff' }, { targetId:id(41) },
    { key:'otherItem' }, { onDate:'2026-12-21' }, { coverageFrom:'2026-12-23' },
    { coverageUntil:'2026-12-22' }, { expectedCandidates:4 }, { expectedPriorities:1 },
    { allowedLayers:['staff','staff'] },
  ])('withholds mismatched or incomplete initial evidence %j', async extra => {
    mock.rpc.mockResolvedValueOnce({ data: { ...snapshot, head:{ ...head, ...extra } }, error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual(stale);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it.each([
    { headVersion:51 }, { version:50 }, { modeVersion:51 }, { grantVersion:51 },
    { ruleVersion:id(41) }, { contextVersion: id(41) }, { expectedCandidates:4 },
  ])('does not return a previously valid candidate after its evidence changed: %j', async extra => {
    mock.rpc.mockResolvedValueOnce({ data: snapshot,error:null })
      .mockResolvedValueOnce({ data: { ...head, ...extra },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual(stale);
  });
  it('does not reuse an old evaluation after sign out/switch',async () => {
    mock.user.mockResolvedValueOnce({ id:id(3) }).mockResolvedValueOnce({ id:id(4) });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'unresolved',reason:'authorization' });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('does not leak other ungranted item properties or infer a baseline on no data',async () => {
    mock.rpc.mockResolvedValueOnce({ data:null,error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'unresolved',reason:'authorization' });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects inconsistent typed rows before evaluation', async () => {
    mock.rpc.mockResolvedValueOnce({
      data:{ ...snapshot, entries:[{ ...organization, local:{ kind:'set',value:false } },a,b] },error:null,
    });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual(stale);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
