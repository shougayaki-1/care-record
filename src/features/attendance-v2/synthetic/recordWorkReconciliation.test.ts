import { describe, expect, it } from 'vitest';
import { classifySyntheticExtension, reconcileSyntheticRecordWork, type SyntheticRecordWork } from './recordWorkReconciliation';

const record: SyntheticRecordWork = {
  provided: { revision: 'service-r1', seconds: 5_400 },
  billing: { revision: 'billing-r3', seconds: 3_600, status: 'approved' },
  ancillary: { revision: 'notes-r2', seconds: 900 },
  intervals: 'verified_disjoint',
  nonBillableReason: 'verified_office_burden',
};

describe('synthetic provided / billed / attendance reconciliation (#290)', () => {
  it('keeps 90 min service, 60 min billable and 15 min record creation; never shortens 105 min actual', () => {
    expect(reconcileSyntheticRecordWork(record)).toMatchObject({
      providedSeconds: 5_400, confirmedBillableSeconds: 3_600, ancillarySeconds: 900,
      confirmedWorkSeconds: 6_300, confirmedOfficeBurdenSeconds: 1_800,
      revisions: { provided: 'service-r1', billing: 'billing-r3', ancillary: 'notes-r2' },
      classification: 'confirmed_non_billable', provisionSubmission: 'unchanged', attendanceReview: 'no_reconciliation_hold',
    });
  });

  it('does not infer financial responsibility from a difference or amount alone', () => {
    expect(reconcileSyntheticRecordWork({ ...record, nonBillableReason: 'unresolved' })).toMatchObject({
      confirmedWorkSeconds: 6_300, confirmedOfficeBurdenSeconds: null, attendanceReview: 'hold', provisionSubmission: 'unchanged',
    });
    expect(reconcileSyntheticRecordWork({ ...record, nonBillableReason: 'verified_other' }).confirmedOfficeBurdenSeconds).toBeNull();
    expect(reconcileSyntheticRecordWork({ ...record, billing: { ...record.billing, status: 'unconfirmed' } })).toMatchObject({
      confirmedWorkSeconds: 6_300, confirmedBillableSeconds: null, attendanceReview: 'hold',
    });
  });

  it('does not add overlapping or unlocated intervals or treat missing data as a zero', () => {
    expect(reconcileSyntheticRecordWork({ ...record, intervals: 'unresolved' })).toMatchObject({
      confirmedWorkSeconds: null, confirmedOfficeBurdenSeconds: null, attendanceReview: 'hold',
    });
    expect(reconcileSyntheticRecordWork({ ...record, ancillary: { revision: 'notes-r2', seconds: null } }).confirmedWorkSeconds).toBeNull();
  });

  it('detects a contradictory billing quantity independent of the actual quantity', () => {
    expect(reconcileSyntheticRecordWork({ ...record, billing: { ...record.billing, seconds: 9_000 } })).toMatchObject({
      confirmedWorkSeconds: 6_300, classification: 'conflict', attendanceReview: 'hold', provisionSubmission: 'unchanged',
    });
  });

  it('proposes different actions after an explicit reason, without changing a provided record', () => {
    expect(classifySyntheticExtension('ancillary_work')).toBe('ancillary_candidate');
    expect(classifySyntheticExtension('service_extension_or_error')).toBe('record_correction_candidate');
    expect(classifySyntheticExtension('other')).toBe('manual_review');
    expect(record.provided).toEqual({ revision: 'service-r1', seconds: 5_400 });
  });
});
