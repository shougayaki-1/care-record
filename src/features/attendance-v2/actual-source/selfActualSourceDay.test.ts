import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttendanceV2SelfContext } from '../access/selfReadContext';
import { readAttendanceV2SelfActualSourceDay } from './selfActualSourceDay';

const { flag, auth, client, rpc } = vi.hoisted(() => ({
  flag: vi.fn(), auth: vi.fn(), client: vi.fn(), rpc: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: flag }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: auth, createSessionClient: client }));

const guid = (n: number) => `28800000-1000-4000-8000-${String(n).padStart(12, '0')}`;
const day = '2026-12-23';
const own: AttendanceV2SelfContext = {
  organizationId: guid(1), actorId: guid(2), staffId: guid(3),
  mode: 'formal', projection: 'current', modeVersion: 3, grantVersion: 5,
};
const seconds = (time: string) => Date.parse(time) / 1000;

function packet() {
  return {
    organizationId: own.organizationId, actorId: own.actorId, staffId: own.staffId,
    workDate: day, modeVersion: 3, grantVersion: 5,
    status: 'held', reason: 'attendance-approvals-unattested',
    identityVersions: { employer: 1, staff: 2, employment: 3, assignment: 4, account: 5, authority: 6,
      authorizationDate: day, incident: null, dayIncident: null },
    officeBindingVersion: 7,
    selection: { status: 'configured', sourceSelection: 'care_records', selectionRevision: 8, headVersion: 9,
      from: '2026-12-21', until: '2027-01-01' },
    v1CareEvidence: { visits: [{ reportId: guid(4), sourceRevisionId: guid(5), approvalBearingRevisionId: guid(6),
      startSecond: seconds('2026-12-22T23:59:59+09:00'), endSecond: seconds('2026-12-23T01:10:01+09:00') }],
      holdsVisitEvidence: false, unversionedInternalCanNotBeVerified: true },
  };
}

beforeEach(() => {
  flag.mockReset().mockReturnValue(true);
  auth.mockReset().mockResolvedValue({ id: own.actorId });
  client.mockReset().mockResolvedValue({ rpc });
  rpc.mockReset().mockImplementation(async () => ({ data: packet(), error: null }));
});

describe('own V2 day source is not a formal attendance result', () => {
  it('independently compares approved V1 trace versions without treating the visit as work approval', async () => {
    const result = await readAttendanceV2SelfActualSourceDay(own, day);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenNthCalledWith(2, 'read_attendance_v2_self_actual_source_day', {
      p_organization_id: own.organizationId, p_work_date: day, p_mode_version: 3, p_grant_version: 5,
    });
    expect(result).toEqual({ status: 'held', reason: 'attendance-approvals-unattested', comparisonOnly: {
      kind: 'v1-care-visits', visits: packet().v1CareEvidence.visits,
      holdsVisitEvidence: false, completeAttendanceCoverage: false,
    } });
    expect(result).not.toHaveProperty('identityVersions');
    expect(result).not.toHaveProperty('confirmedSeconds');
  });

  it('does not call any read while disabled, invalid, comparison-only, or not own', async () => {
    flag.mockReturnValueOnce(false);
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toEqual({ status: 'unavailable' });
    expect(await readAttendanceV2SelfActualSourceDay(own, '2026-02-30')).toEqual({ status: 'unavailable' });
    expect(await readAttendanceV2SelfActualSourceDay({ ...own, mode: 'comparison' }, day)).toEqual({ status: 'unavailable' });
    auth.mockResolvedValue({ id: guid(100) });
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toEqual({ status: 'unavailable' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rechecks OFF after the first awaited read before fetching again or returning any evidence', async () => {
    rpc.mockImplementationOnce(async () => {
      flag.mockReturnValue(false);
      return { data: packet(), error: null };
    });
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toEqual({ status: 'unavailable' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['office', (item: ReturnType<typeof packet>) => { item.officeBindingVersion += 1; }],
    ['person authority', (item: ReturnType<typeof packet>) => { item.identityVersions.authority += 1; }],
    ['historical incident', (item: ReturnType<typeof packet>) => { Object.assign(item.identityVersions, { dayIncident: 34 }); }],
    ['selection head', (item: ReturnType<typeof packet>) => { item.selection.headVersion += 1; }],
    ['independent V1 approval', (item: ReturnType<typeof packet>) => { item.v1CareEvidence.visits[0].approvalBearingRevisionId = guid(9); }],
  ])('drops the entire observation after a change to %s', async (_label, change) => {
    const updated = packet();
    change(updated);
    rpc.mockResolvedValueOnce({ data: packet() }).mockResolvedValueOnce({ data: updated });
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toEqual({ status: 'unavailable' });
  });

  it('provides a distinct safe unconfigured reason without values or an assumed alternate source', async () => {
    rpc.mockResolvedValue({ data: { ...packet(), reason: 'source-selection-unavailable',
      selection: null, v1CareEvidence: null } });
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toEqual({ status: 'held', reason: 'source-selection-unavailable' });
  });

  it.each([
    ['scope', { ...packet(), staffId: guid(222) }],
    ['end date exclusive', { ...packet(), selection: { ...packet().selection, until: day } }],
    ['duplicate visit', { ...packet(), v1CareEvidence: { ...packet().v1CareEvidence,
      visits: [...packet().v1CareEvidence.visits, ...packet().v1CareEvidence.visits] } }],
    ['old amount projection', { ...packet(), confirmedSeconds: 0 }],
    ['backend transport absence', null],
  ])('rejects %s before using source facts', async (_label, data) => {
    rpc.mockResolvedValue({ data, error: null });
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toEqual({ status: 'unavailable' });
  });

  it('distinguishes an observed empty visit trace from a V2 confirmed zero', async () => {
    rpc.mockResolvedValue({ data: { ...packet(), v1CareEvidence: { ...packet().v1CareEvidence,
      visits: [], holdsVisitEvidence: true } } });
    expect(await readAttendanceV2SelfActualSourceDay(own, day)).toMatchObject({
      status: 'held', reason: 'attendance-approvals-unattested',
      comparisonOnly: { visits: [], holdsVisitEvidence: true, completeAttendanceCoverage: false },
    });
  });
});
