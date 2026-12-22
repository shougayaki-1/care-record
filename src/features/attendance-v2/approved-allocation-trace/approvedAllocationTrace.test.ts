import { describe, expect, it } from 'vitest';
import {
  traceApprovedAllocations,
  type ApprovedAllocationAnchor,
  type ApprovedAllocationEvidence,
} from './approvedAllocationTrace';

const pin = {
  organizationId: 'synthetic-office',
  employerId: 'synthetic-employer',
  subjectId: 'synthetic-subject',
  periodId: 'synthetic-period',
  periodRevision: 'synthetic-period-v1',
  sourceSnapshot: 'source-snapshot-v1',
  approvalSnapshot: 'approval-snapshot-v2',
  policyRevision: 'policy-v1',
} as const;

type Row = ApprovedAllocationEvidence['rows'][number];
type Line = Row['line'];

const baseLine = {
  recordRevision: 'record-v1', sourceRef: 'sample-trip', sourceRevision: 'trip-v2',
};
const travel = {
  ...baseLine, recordId: 'travel', itemId: 'sample-mileage', kind: 'expense', category: 'visit-travel', yen: 200,
} as const;
const parking = {
  ...baseLine, recordId: 'parking', itemId: 'sample-parking', kind: 'expense', category: 'parking', yen: 500,
} as const;
const qualification = {
  ...baseLine, sourceRef: 'synthetic-approved-qualification', sourceRevision: 'qualification-v1',
  recordId: 'qualification', itemId: 'sample-qualification', kind: 'wage-allowance', category: 'qualification', yen: 10_000,
} as const;

function approved(line: Line, approvalLineId = `approval:${line.recordId}`): Row {
  return { pin, line, approval: { pin, approvalLineId, approvalRevision: 'approval-line-v3', line: { ...line } } };
}

function complete(rows: readonly Row[], recordIds = [...new Set(rows.map(row => row.line.recordId))]) {
  return { anchor: { pin, recordIds } satisfies ApprovedAllocationAnchor, evidence: { pin, coverage: 'complete', rows } satisfies ApprovedAllocationEvidence };
}

function project(rows: readonly Row[]) {
  const fixture = complete(rows);
  return traceApprovedAllocations(fixture.anchor, fixture.evidence);
}

describe('traceApprovedAllocations', () => {
  it('traces approved mileage 200 and parking 500 as expenses, not wages, with separate input and approval versions', () => {
    const rows = [approved(travel), approved(qualification), approved(parking)];
    const before = JSON.stringify(rows);
    const result = project(rows);
    expect(result).toEqual({
      status: 'traced',
      wageAllowances: {
        yen: 10_000,
        lines: [{ ...qualification, approvalLineId: 'approval:qualification', approvalRevision: 'approval-line-v3' }],
      },
      expenses: {
        yen: 700,
        lines: [
          { ...parking, approvalLineId: 'approval:parking', approvalRevision: 'approval-line-v3' },
          { ...travel, approvalLineId: 'approval:travel', approvalRevision: 'approval-line-v3' },
        ],
      },
    });
    expect(project(rows.toReversed())).toEqual(result);
    expect(JSON.stringify(rows)).toBe(before);
    if (result.status !== 'traced') throw new Error('fixture must be traced');
    expect(result.expenses.lines[0]).not.toBe(rows[2].line);
  });

  it('deduplicates identical delivery retries without counting the line again', () => {
    const original = approved(travel);
    expect(project([original, structuredClone(original), approved(parking)])).toEqual(project([original, approved(parking)]));
  });

  it('holds competing record versions and alternate approvals for the same record', () => {
    expect(project([approved(travel), approved({ ...travel, recordRevision: 'record-v2' })]))
      .toEqual({ status: 'held', reason: 'conflicting-record' });
    expect(project([approved(travel), approved(travel, 'second-approval')]))
      .toEqual({ status: 'held', reason: 'conflicting-record' });
  });

  it('holds the same economic item submitted as both wage and expense or under distinct applications', () => {
    expect(project([approved(travel), approved({
      ...travel, recordId: 'copy', kind: 'wage-allowance', category: 'commute',
    })])).toEqual({ status: 'held', reason: 'duplicate-item' });
    expect(project([approved(travel), approved({ ...travel, recordId: 'copy' })]))
      .toEqual({ status: 'held', reason: 'duplicate-item' });
    expect(project([approved(travel), approved(parking, 'approval:travel')]))
      .toEqual({ status: 'held', reason: 'duplicate-approval-line' });
  });

  it('holds if the trusted inventory is incomplete, missing, ambiguous, or contains unexpected records', () => {
    const { anchor, evidence } = complete([approved(travel)]);
    for (const [inputAnchor, inputEvidence] of [
      [anchor, { ...evidence, coverage: 'incomplete' }],
      [{ ...anchor, recordIds: ['travel', 'parking'] }, evidence],
      [{ ...anchor, recordIds: ['travel', 'travel'] }, evidence],
      [{ ...anchor, recordIds: [] }, evidence],
    ] as const) {
      expect(traceApprovedAllocations(inputAnchor, inputEvidence))
        .toEqual({ status: 'held', reason: 'incomplete-inventory' });
    }
    expect(traceApprovedAllocations(anchor, null)).toEqual({ status: 'held', reason: 'snapshot-mismatch' });
  });

  it('holds scope or version drift in the row, approval, or complete snapshot', () => {
    const anchor = complete([]).anchor;
    expect(traceApprovedAllocations(anchor, { pin: { ...pin, employerId: 'other-employer' }, coverage: 'complete', rows: [] }))
      .toEqual({ status: 'held', reason: 'snapshot-mismatch' });
    for (const drift of [
      { subjectId: 'other-subject' }, { organizationId: 'other-office' }, { policyRevision: 'old-policy' },
      { periodId: 'other-period' }, { periodRevision: 'old-period' }, { sourceSnapshot: 'other-source' }, { approvalSnapshot: 'old-approval' },
    ]) {
      const row = approved(travel);
      expect(project([{ ...row, pin: { ...pin, ...drift } }])).toEqual({ status: 'held', reason: 'snapshot-mismatch' });
      expect(project([{ ...row, approval: { ...row.approval!, pin: { ...pin, ...drift } } }]))
        .toEqual({ status: 'held', reason: 'snapshot-mismatch' });
    }
  });

  it('requires a separate approval for the exact line classification, amount, and source revision', () => {
    expect(project([{ ...approved(travel), approval: null }])).toEqual({ status: 'held', reason: 'unproved-line' });
    for (const line of [
      { ...travel, yen: 201 }, { ...travel, sourceRevision: 'trip-v3' },
      { ...travel, recordRevision: 'record-v2' }, { ...travel, category: 'commute' },
      { ...travel, kind: 'wage-allowance', category: 'commute' },
    ] satisfies readonly Line[]) {
      expect(project([{ ...approved(travel), line }])).toEqual({ status: 'held', reason: 'unproved-line' });
    }
  });

  it('does not round, infer negative or unknown values, or emit overflow; a confirmed zero stays zero', () => {
    expect(project([])).toEqual({ status: 'traced', wageAllowances: { yen: 0, lines: [] }, expenses: { yen: 0, lines: [] } });
    expect(project([approved({ ...travel, yen: 0 })])).toMatchObject({ status: 'traced', expenses: { yen: 0 } });
    for (const yen of [-1, Infinity, NaN, 1.5]) {
      expect(project([approved({ ...travel, yen })])).toEqual({ status: 'held', reason: 'unproved-line' });
    }
    expect(project([approved({ ...travel, yen: Number.MAX_SAFE_INTEGER }), approved(parking)]))
      .toEqual({ status: 'held', reason: 'unsafe-total' });
  });
});
