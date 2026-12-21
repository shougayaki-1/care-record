import { describe, expect, it } from 'vitest';
import { evaluateSyntheticFormalOutput, type SyntheticFormalOutput } from '../../scripts/testing/attendance-v2-formal-output';

const scope = { office: 'fictional-office', period: '2028-03' };
const version = { ...scope, snapshot: 'synthetic-final-3', rule: 'synthetic-policy-6', template: 'synthetic-layout-2' };
const rows = [
  { id: 'fictional-row-1', workedSeconds: 600, grossYen: 1250, source: 'final' },
  { id: 'fictional-row-2', workedSeconds: 0, grossYen: 0, source: 'final' },
] as const;

const ready: SyntheticFormalOutput = {
  sharedGate: 'passes',
  mode: 'formal',
  formalUseApproval: { ...scope, valid: true },
  requested: version,
  latestFinal: version,
  targetCompatibility: 'synthetic-verified',
  webFinal: { version, rows },
  proposedOutput: { version, rows },
};

describe('#305 synthetic same-version output evidence only', () => {
  it('requires formal state and explicit shared authorization, and matches finalized zero correctly', () => {
    expect(evaluateSyntheticFormalOutput(ready)).toEqual({ syntheticEvidence: 'matches', rows: 2 });
    expect(evaluateSyntheticFormalOutput({ ...ready, proposedOutput: { version, rows: [...rows].reverse() } })).toEqual({
      syntheticEvidence: 'matches', rows: 2,
    });
    expect(evaluateSyntheticFormalOutput({ ...ready, sharedGate: 'denies' })).toMatchObject({ reason: 'shared-gate' });
    for (const mode of ['off', 'comparison', 'normal-stop', 'emergency-stop'] as const) {
      expect(evaluateSyntheticFormalOutput({ ...ready, mode })).toMatchObject({ reason: 'state' });
    }
  });

  it('requires separate and in-scope formal payroll approval', () => {
    for (const formalUseApproval of [
      undefined,
      { ...scope, valid: false },
      { ...scope, valid: true, office: 'fictional-other-office' },
      { ...scope, valid: true, period: '2028-02' },
    ]) {
      expect(evaluateSyntheticFormalOutput({ ...ready, formalUseApproval })).toMatchObject({ reason: 'approval' });
    }
  });

  it('rechecks latest snapshot, period, office, rule and approved template version', () => {
    for (const [key, value] of Object.entries({
      snapshot: 'synthetic-final-4', rule: 'synthetic-policy-7', template: 'synthetic-layout-3',
      office: 'fictional-other-office', period: '2028-02',
    })) {
      expect(evaluateSyntheticFormalOutput({ ...ready, latestFinal: { ...version, [key]: value } })).toMatchObject({ reason: 'version' });
    }
  });

  it('rejects matching, one-sided and incomplete identifiers in both latest-version evidence records', () => {
    for (const field of ['office', 'period', 'snapshot', 'rule', 'template'] as const) {
      for (const value of ['', ' \t\n ']) {
        const incomplete = { ...version, [field]: value };
        expect(evaluateSyntheticFormalOutput({
          ...ready, requested: incomplete, latestFinal: incomplete,
          formalUseApproval: { office: incomplete.office, period: incomplete.period, valid: true },
        })).toMatchObject({ syntheticEvidence: 'holds', reason: 'version' });
        expect(evaluateSyntheticFormalOutput({ ...ready, requested: incomplete }))
          .toMatchObject({ syntheticEvidence: 'holds', reason: 'version' });
        expect(evaluateSyntheticFormalOutput({ ...ready, latestFinal: incomplete }))
          .toMatchObject({ syntheticEvidence: 'holds', reason: 'version' });
      }
    }
  });

  it.each(['webFinal', 'proposedOutput'] as const)('holds identical values if %s is stale, differently scoped or unbound', (key) => {
    // Exercise absent provenance as it might arrive through a future fixture boundary.
    const evaluateFixture = (input: Record<string, unknown>) =>
      evaluateSyntheticFormalOutput(input as unknown as SyntheticFormalOutput);
    for (const boundVersion of [
      { ...version, snapshot: 'synthetic-final-2' },
      { ...version, office: 'fictional-other-office' },
      { ...version, period: '2028-02' },
      { ...version, rule: 'synthetic-policy-5' },
      { ...version, template: 'synthetic-layout-1' },
      { ...version, snapshot: ' ' },
      undefined,
    ]) {
      expect(evaluateFixture({ ...ready, [key]: { version: boundVersion, rows } }))
        .toMatchObject({ syntheticEvidence: 'holds', reason: 'version' });
    }
    expect(evaluateFixture({ ...ready, [key]: undefined }))
      .toMatchObject({ syntheticEvidence: 'holds', reason: 'version' });
    for (const missingRows of [undefined, null, [null], [{ ...rows[0], id: null }, rows[1]]]) {
      expect(evaluateFixture({ ...ready, [key]: { version, rows: missingRows } }))
        .toMatchObject({ syntheticEvidence: 'holds', reason: 'rows' });
    }
  });

  it('does not declare an unverified file format compatible', () => {
    expect(evaluateSyntheticFormalOutput({ ...ready, targetCompatibility: 'unverified' })).toMatchObject({ reason: 'format' });
  });

  it('rejects estimates, planned time, inconsistent values, missing/extra records and duplicate identities', () => {
    for (const proposedOutputRows of [
      [{ ...rows[0], source: 'estimate' as const }, rows[1]],
      [{ ...rows[0], source: 'planned' as const }, rows[1]],
      [{ ...rows[0], workedSeconds: 599 }, rows[1]],
      [{ ...rows[0], grossYen: 1249 }, rows[1]],
      [rows[0]],
      [rows[0], rows[1], { ...rows[0], id: 'fictional-extra' }],
      [rows[0], rows[0]],
      [{ ...rows[0], id: 'fictional-extra' }, rows[1]],
    ]) {
      expect(evaluateSyntheticFormalOutput({ ...ready, proposedOutput: { version, rows: proposedOutputRows } })).toMatchObject({ reason: 'rows' });
    }
  });

  it('rejects a malformed or empty canonical set rather than providing a success receipt', () => {
    for (const webFinalRows of [
      [], [rows[0], rows[0]], [{ ...rows[0], workedSeconds: NaN }, rows[1]], [{ ...rows[0], grossYen: 2.5 }, rows[1]],
    ]) {
      expect(evaluateSyntheticFormalOutput({ ...ready, webFinal: { version, rows: webFinalRows } })).toMatchObject({ reason: 'rows' });
    }
  });
});
