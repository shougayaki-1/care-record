import { describe, expect, it, vi } from 'vitest';

import {
  readAttendanceSettingComparison,
  type AttendanceSettingComparisonRequest,
  type AttendanceSettingSelection,
  type AttendanceSettingSnapshot,
} from './readAttendanceSettingComparison';

type Value = number | boolean;
const selection: AttendanceSettingSelection = {
  tenantId: 'synthetic-tenant',
  key: 'synthetic-rate',
  scope: { axis: 'contract-and-work-condition', targetId: 'synthetic-contract' },
  onDate: '2028-03-01',
  versions: { ruleVersion: 'rules-v2', contextVersion: 'context-v1' },
};
const definition = {
  axis: selection.scope.axis,
  allowedLayers: ['organization', 'staff'] as const,
  isValue: (v: unknown): v is Value => typeof v === 'boolean' || typeof v === 'number',
};
const request: AttendanceSettingComparisonRequest<Value> = {
  mode: 'comparison',
  selection,
  definition,
};
const snapshot: Extract<AttendanceSettingSnapshot<Value>, { status: 'authorized-complete' }> = {
  status: 'authorized-complete',
  selection,
  candidates: [
    {
      key: selection.key, scope: selection.scope, layer: 'organization', sourceId: 'org',
      revisionId: 'org-r1', effective: { from: '2028-01-01', until: null },
      local: { kind: 'set', value: 300 },
    },
    {
      key: selection.key, scope: selection.scope, layer: 'staff', sourceId: 'staff',
      revisionId: 'staff-r1', effective: { from: '2028-03-01', until: null },
      local: { kind: 'set', value: 0 },
    },
  ],
  groupPriorities: [],
};

describe('scoped attendance settings comparison', () => {
  it('defaults OFF without invoking the source', async () => {
    const read = vi.fn().mockResolvedValue(snapshot);
    for (const mode of [undefined, 'off'] as const) {
      await expect(readAttendanceSettingComparison({ ...request, mode }, read))
        .resolves.toEqual({ status: 'off' });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects mismatched item axis, invalid date, and missing version before any read', async () => {
    const read = vi.fn().mockResolvedValue(snapshot);
    for (const invalid of [
      { ...selection, onDate: '2028-02-30' },
      { ...selection, tenantId: '  ' },
      { ...selection, versions: { ...selection.versions, contextVersion: '' } },
      { ...selection, scope: { ...selection.scope, axis: 'workplace' as const } },
    ]) {
      await expect(readAttendanceSettingComparison({ ...request, selection: invalid }, read))
        .resolves.toEqual({ status: 'unresolved', reason: 'invalid-input' });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('reads one detached exact selection and preserves explicit zero with revision provenance', async () => {
    const read = vi.fn(async (key: AttendanceSettingSelection) => {
      expect(key).toStrictEqual(selection);
      expect(key).not.toBe(selection);
      expect(Object.isFrozen(key.scope)).toBe(true);
      expect(Object.isFrozen(key.versions)).toBe(true);
      return snapshot;
    });
    await expect(readAttendanceSettingComparison(request, read)).resolves.toEqual({
      status: 'comparison-only',
      value: 0,
      versions: selection.versions,
      origins: [{
        layer: 'staff',
        sourceId: 'staff',
        revisionId: 'staff-r1',
        effective: { from: '2028-03-01', until: null },
      }],
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('holds responses for a different tenant, target, axis, key, date, rule or context version', async () => {
    for (const wrong of [
      { ...selection, tenantId: 'other-tenant' },
      { ...selection, scope: { ...selection.scope, targetId: 'other-contract' } },
      { ...selection, scope: { ...selection.scope, axis: 'payroll-contract' as const } },
      { ...selection, key: 'other-item' },
      { ...selection, onDate: '2028-02-29' },
      { ...selection, versions: { ...selection.versions, ruleVersion: 'old-rules' } },
      { ...selection, versions: { ...selection.versions, contextVersion: 'old-context' } },
    ]) {
      await expect(readAttendanceSettingComparison(request, async () => ({ ...snapshot, selection: wrong })))
        .resolves.toStrictEqual({ status: 'unresolved', reason: 'snapshot-mismatch' });
    }
  });

  it.each([
    ['authorization-unavailable', 'authorization'],
    ['assignment-unresolved', 'assignment'],
    ['incomplete', 'coverage'],
  ] as const)('preserves %s as an unresolved result without any provenance', async (status, reason) => {
    await expect(readAttendanceSettingComparison(request, async () => ({ status })))
      .resolves.toStrictEqual({ status: 'unresolved', reason });
  });

  it('handles reader failure without exposing reader diagnostics or falling back to zero', async () => {
    const read = vi.fn().mockRejectedValue(new Error('private synthetic detail'));
    await expect(readAttendanceSettingComparison(request, read))
      .resolves.toStrictEqual({ status: 'unresolved', reason: 'read-failed' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('distinguishes absent complete settings, source scope mismatch and assignment uncertainty', async () => {
    await expect(readAttendanceSettingComparison(request, async () => ({ ...snapshot, candidates: [] })))
      .resolves.toStrictEqual({ status: 'unresolved', reason: 'unset' });
    const wrongCandidate = {
      ...snapshot.candidates[0],
      scope: { ...selection.scope, targetId: 'other-contract' },
    };
    await expect(readAttendanceSettingComparison(request, async () => ({ ...snapshot, candidates: [wrongCandidate] })))
      .resolves.toStrictEqual({ status: 'unresolved', reason: 'invalid-input' });
  });
});
