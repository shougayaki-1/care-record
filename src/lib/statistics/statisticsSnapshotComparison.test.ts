import { describe, expect, it } from 'vitest';

import { compareStatisticsSnapshot } from './statisticsSnapshotComparison';

type Result = Parameters<typeof compareStatisticsSnapshot>[1];
const scope = { organizationId: 'synthetic-org', month: '2026-12' };
const shift = {
  id: 'shift', start_at: '2026-12-04T03:00:00Z', end_at: '2026-12-04T05:00:00Z',
  status: 'published', client_id: 'client', clients: { name: '合成利用者' },
  shift_staffs: [{ staff_id: 'staff', staffs: { name: '合成職員' } }],
  shift_segments: [], report_shifts: [],
};
const one: Result = {
  shiftsWithLinks: [shift], reports: [], premiumTypes: [],
  internalWorkRecords: [{
    id: 'work', staff_id: 'staff', title: '合成内勤', start_at: shift.start_at, end_at: shift.end_at,
    work_hours: 2, status: 'pending', staffs: { name: '合成職員' },
  }],
};
const receipt = (data: unknown = one) => ({ status: 'comparison_only', version: 1, ...scope, data });

describe('statistics snapshot comparison (not connected)', () => {
  it('matches exact same-scope results and ignores object key ordering only', () => {
    expect(compareStatisticsSnapshot(scope, one, receipt({
      premiumTypes: [], internalWorkRecords: one.internalWorkRecords, reports: [], shiftsWithLinks: [shift],
    }))).toEqual({ status: 'match' });
  });

  it('matches an explicitly complete empty fixture, not an incomplete read', () => {
    const empty = { shiftsWithLinks: [], reports: [], premiumTypes: [], internalWorkRecords: [] };
    expect(compareStatisticsSnapshot(scope, empty, receipt(empty))).toEqual({ status: 'match' });
    expect(compareStatisticsSnapshot(scope, empty, { status: 'incomplete', reason: 'comparison_limit' }))
      .toEqual({ status: 'held', reason: 'comparison_limit' });
  });

  it.each(['comparison_limit', 'legacy_order_unverified', 'scope_unverified'] as const)('handles a fixed no-payload rejection (%s)', (reason) => {
    expect(compareStatisticsSnapshot(scope, one, { status: 'incomplete', reason })).toEqual({ status: 'held', reason });
    expect(compareStatisticsSnapshot(scope, one, { status: 'incomplete', reason, data: one }))
      .toEqual({ status: 'held', reason: 'invalid_receipt' });
  });

  it.each([
    { organizationId: 'different-organization' }, { month: '2027-01' },
  ])('does not compare different scopes (%j)', override => {
    expect(compareStatisticsSnapshot(scope, one, { ...receipt(), ...override }))
      .toEqual({ status: 'held', reason: 'scope_mismatch' });
  });

  it.each([
    null,
    { ...receipt(), version: 0 },
    { ...receipt(), status: 'ok' },
    { ...receipt(), credentials: 'synthetic' },
    receipt({ ...one, reports: null }),
    receipt({ ...one, extra: [] }),
    receipt({ shiftsWithLinks: [], reports: [], premiumTypes: [] }),
  ])('fails closed on missing, malformed or unrecognized receipts', candidate => {
    expect(compareStatisticsSnapshot(scope, one, candidate)).toEqual({ status: 'held', reason: 'invalid_receipt' });
  });

  it('rejects reordered arrays and ambiguous partial output rather than sorting or padding', () => {
    const other = { ...one.internalWorkRecords[0], id: 'later', start_at: '2026-12-04T06:00:00Z' };
    const two = { ...one, internalWorkRecords: [...one.internalWorkRecords, other] };
    expect(compareStatisticsSnapshot(scope, two, receipt({ ...two, internalWorkRecords: [other, ...one.internalWorkRecords] })))
      .toEqual({ status: 'held', reason: 'output_mismatch' });
    expect(compareStatisticsSnapshot(scope, one, receipt({ ...one, shiftsWithLinks: [] })))
      .toEqual({ status: 'held', reason: 'output_mismatch' });
    expect(compareStatisticsSnapshot(scope, one, receipt({ ...one, shiftsWithLinks: [{ ...shift, clients: null }] })))
      .toEqual({ status: 'held', reason: 'output_mismatch' });
  });

  it('does not coerce numeric strings or missing nested fields to legacy zero or null', () => {
    const [work] = one.internalWorkRecords;
    expect(compareStatisticsSnapshot(scope, one, receipt({
      ...one, internalWorkRecords: [{ ...work, work_hours: '2' }],
    }))).toEqual({ status: 'held', reason: 'output_mismatch' });
    const withoutStaffs: Partial<typeof work> = { ...work };
    delete withoutStaffs.staffs;
    expect(compareStatisticsSnapshot(scope, one, receipt({
      ...one, internalWorkRecords: [withoutStaffs],
    }))).toEqual({ status: 'held', reason: 'output_mismatch' });
  });

  it('never treats a receipt as authorization to compare an enabled staff-ID trial', () => {
    const enabled = { ...one, staffIdentityPreviewEnabled: true as const };
    expect(compareStatisticsSnapshot(scope, enabled, receipt(enabled)))
      .toEqual({ status: 'held', reason: 'not_legacy_staff_mode' });
  });
});
