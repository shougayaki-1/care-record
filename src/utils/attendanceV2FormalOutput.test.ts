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
  webFinalRows: rows,
  proposedOutputRows: rows,
};

describe('#305 synthetic same-version output evidence only', () => {
  it('requires formal state and explicit shared authorization, and matches finalized zero correctly', () => {
    expect(evaluateSyntheticFormalOutput(ready)).toEqual({ syntheticEvidence: 'matches', rows: 2 });
    expect(evaluateSyntheticFormalOutput({ ...ready, proposedOutputRows: [...rows].reverse() })).toEqual({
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
      expect(evaluateSyntheticFormalOutput({ ...ready, proposedOutputRows })).toMatchObject({ reason: 'rows' });
    }
  });

  it('rejects a malformed or empty canonical set rather than providing a success receipt', () => {
    for (const webFinalRows of [
      [], [rows[0], rows[0]], [{ ...rows[0], workedSeconds: NaN }, rows[1]], [{ ...rows[0], grossYen: 2.5 }, rows[1]],
    ]) {
      expect(evaluateSyntheticFormalOutput({ ...ready, webFinalRows })).toMatchObject({ reason: 'rows' });
    }
  });
});
