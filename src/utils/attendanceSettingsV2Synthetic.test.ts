import { describe, expect, it } from 'vitest';

import {
  resolveSyntheticAttendanceSetting as resolve,
  type SyntheticSettingRequest,
} from '../../scripts/testing/attendance-settings-synthetic';

type Value = number | boolean;
type Request = SyntheticSettingRequest<Value>;
type Candidate = Request['candidates'][number];
const scope = { axis: 'contract-and-work-condition', targetId: 'synthetic-contract' } as const;
const versions = { ruleVersion: 'rule-v3', contextVersion: 'context-v2' };
const basePeriod = { from: '2026-12-01', until: null };

const candidate = (
  layer: Candidate['layer'],
  sourceId: string,
  value: Value,
  fields: Partial<Candidate> = {},
): Candidate => ({
  key: 'synthetic-rate',
  scope,
  layer,
  sourceId,
  revisionId: sourceId + '-v1',
  effective: basePeriod,
  local: { kind: 'set', value },
  ...fields,
});

const request = (candidates: readonly Candidate[], patch: Partial<Request> = {}): Request => ({
  key: 'synthetic-rate',
  scope,
  onDate: '2026-12-22',
  versions,
  definition: {
    axis: scope.axis,
    allowedLayers: ['organization', 'workplace', 'group', 'staff'],
    isValue: (value): value is Value => typeof value === 'boolean' || typeof value === 'number',
  },
  coverage: 'authorized-complete',
  candidates,
  groupPriorities: [],
  ...patch,
});

describe('#284 synthetic-only attendance setting resolution', () => {
  it('X03 applies the lowest eligible layer and returns source, period, and both versions', () => {
    const all = [
      candidate('organization', 'org', 1000),
      candidate('workplace', 'site', 1200),
      candidate('group', 'group', 1300),
      candidate('staff', 'staff', 1600),
    ];
    [1000, 1200, 1300, 1600].forEach((value, index) => {
      const source = all[index];
      expect(resolve(request(all.slice(0, index + 1)))).toStrictEqual({
        status: 'comparison-only', value, versions,
        origins: [{
          sourceId: source.sourceId, layer: source.layer,
          revisionId: source.revisionId, effective: basePeriod,
        }],
      });
    });
  });

  it('keeps explicit 0 and false but allows an explicit release to inherit', () => {
    for (const value of [0, false]) {
      const parent = candidate('workplace', 'site', 17);
      const local = candidate('staff', 'staff', value);
      expect(resolve(request([parent, local]))).toMatchObject({ status: 'comparison-only', value });
      expect(resolve(request([parent, { ...local, local: { kind: 'inherit' } }]))).toMatchObject({
        status: 'comparison-only', value: 17, origins: [{ sourceId: 'site' }],
      });
    }
  });

  it('uses half-open dates for a future change and permits a leap day', () => {
    const before = candidate('staff', 'staff', 1700, {
      revisionId: 'staff-v1', effective: { from: '2028-01-01', until: '2028-03-01' },
    });
    const after = candidate('staff', 'staff', 1800, {
      revisionId: 'staff-v2', effective: { from: '2028-03-01', until: null },
    });
    expect(resolve(request([after, before], { onDate: '2028-02-29' }))).toMatchObject({
      value: 1700, origins: [{ revisionId: 'staff-v1' }],
    });
    expect(resolve(request([before, after], { onDate: '2028-03-01' }))).toMatchObject({
      value: 1800, origins: [{ revisionId: 'staff-v2' }],
    });
  });

  it('uses Q08 item priority overrides only for that item', () => {
    const groupPriorities: Request['groupPriorities'] = [
      { sourceId: 'part-time', standard: 0, byItem: [{ key: 'hourly', rank: 1 }] },
      { sourceId: 'visit', standard: 1, byItem: [{ key: 'hourly', rank: 0 }] },
    ];
    const evaluate = (key: string, partTime: number | undefined, visit: number | undefined) => {
      const rows = [
        ...(partTime === undefined ? [] : [candidate('group', 'part-time', partTime, { key })]),
        ...(visit === undefined ? [] : [candidate('group', 'visit', visit, { key })]),
      ];
      return resolve(request(rows, { key, groupPriorities }));
    };
    expect(evaluate('hourly', 1300, 1500)).toMatchObject({ value: 1500, origins: [{ sourceId: 'visit' }] });
    expect(evaluate('office', 0, 300)).toMatchObject({ value: 0, origins: [{ sourceId: 'part-time' }] });
    expect(evaluate('night', 5000, undefined)).toMatchObject({ value: 5000 });
    expect(evaluate('movement', undefined, 200)).toMatchObject({ value: 200 });
  });

  it('preserves tied same-value sources deterministically and rejects tied different values', () => {
    const a = candidate('group', 'a', 0);
    const b = candidate('group', 'b', 0);
    const groupPriorities = [{ sourceId: 'a', standard: 1 }, { sourceId: 'b', standard: 1 }];
    const input = request([b, a], { groupPriorities });
    const original = structuredClone(input.candidates);
    const expected = resolve(request([a, b], { groupPriorities }));
    expect(expected).toMatchObject({ value: 0, origins: [{ sourceId: 'a' }, { sourceId: 'b' }] });
    expect(resolve(input)).toStrictEqual(expected);
    expect(input.candidates).toStrictEqual(original);
    expect(resolve(request([a, { ...b, local: { kind: 'set', value: 1 } }], { groupPriorities })))
      .toStrictEqual({ status: 'unresolved', reason: 'group-conflict' });
  });

  it('same values need no priority to choose a value, but different values do', () => {
    const a = candidate('group', 'a', false);
    const equal = candidate('group', 'b', false);
    expect(resolve(request([equal, a]))).toMatchObject({
      value: false, origins: [{ sourceId: 'a' }, { sourceId: 'b' }],
    });
    expect(resolve(request([a, candidate('group', 'b', true)], {
      groupPriorities: [{ sourceId: 'a', standard: 0 }],
    }))).toStrictEqual({ status: 'unresolved', reason: 'group-priority' });
  });

  it('does not use an ancestor value when a selected group has an unresolved conflict', () => {
    const org = candidate('organization', 'org', true);
    const a = candidate('group', 'a', true);
    const b = candidate('group', 'b', false);
    expect(resolve(request([org, a, b]))).toStrictEqual({
      status: 'unresolved', reason: 'group-priority',
    });
    // A higher explicit staff setting makes lower group priority irrelevant.
    expect(resolve(request([org, a, b, candidate('staff', 'staff', false)]))).toMatchObject({
      status: 'comparison-only', value: false, origins: [{ sourceId: 'staff' }],
    });
  });

  it.each([
    ['authorization-unavailable', 'authorization'],
    ['incomplete', 'coverage'],
    ['assignment-unresolved', 'assignment'],
  ] as const)('does not treat %s as a missing preference or expose input provenance', (coverage, reason) => {
    expect(resolve(request([candidate('organization', 'org', 500)], { coverage })))
      .toStrictEqual({ status: 'unresolved', reason });
    expect(resolve(request([]))).toStrictEqual({ status: 'unresolved', reason: 'unset' });
  });

  it('rejects mismatched subject axes, source scope, disallowed layers, and wrong item keys', () => {
    const org = candidate('organization', 'org', 5);
    const invalidRows = [
      { ...org, scope: { ...scope, targetId: 'other-synthetic-contract' } },
      { ...org, scope: { ...scope, axis: 'employer-staff' as const } },
      { ...org, key: 'unrelated' },
    ];
    for (const row of invalidRows) {
      expect(resolve(request([row]))).toStrictEqual({ status: 'unresolved', reason: 'invalid-input' });
    }
    const restricted = request([org]);
    expect(resolve({ ...restricted, definition: { ...restricted.definition, allowedLayers: ['staff'] } }))
      .toStrictEqual({ status: 'unresolved', reason: 'invalid-input' });
  });

  it('does not guess across overlapping revisions or two active sources for a singleton layer', () => {
    const a = candidate('staff', 'staff', 0);
    const b = candidate('staff', 'staff', 0, {
      revisionId: 'staff-v2', effective: { from: '2026-12-22', until: null },
    });
    for (const rows of [[a, b], [a, { ...b, sourceId: 'other-staff' }]]) {
      expect(resolve(request(rows))).toStrictEqual({ status: 'unresolved', reason: 'overlapping-versions' });
    }
  });

  it('rejects malformed date, empty period, non-finite numbers and duplicate priority entries', () => {
    expect(resolve(request([], { onDate: '2026-02-29' }))).toStrictEqual({
      status: 'unresolved', reason: 'invalid-input',
    });
    const invalid = candidate('organization', 'org', 1, {
      effective: { from: '2026-12-22', until: '2026-12-22' },
    });
    const invalidNum = candidate('organization', 'org', Number.POSITIVE_INFINITY);
    for (const row of [invalid, invalidNum]) {
      expect(resolve(request([row]))).toStrictEqual({ status: 'unresolved', reason: 'invalid-input' });
    }
    const rows = [candidate('group', 'a', 1), candidate('group', 'b', 3)];
    expect(resolve(request(rows, {
      groupPriorities: [{ sourceId: 'a', standard: 1 }, { sourceId: 'a', standard: 2 }],
    }))).toStrictEqual({ status: 'unresolved', reason: 'invalid-input' });
  });

  it('uses the item value guard and returns a detached snapshot of the effective result', () => {
    const c = candidate('organization', 'org', 0, { effective: { ...basePeriod } });
    const input = request([c], { versions: { ...versions } });
    const result = resolve(input);
    expect(result).toMatchObject({ value: 0 });
    if (result.status !== 'comparison-only') throw new Error('Unexpected result');
    expect(result.versions).not.toBe(input.versions);
    expect(result.origins[0].effective).not.toBe(c.effective);

    expect(resolve({
      ...input,
      definition: {
        ...input.definition,
        isValue: (value): value is boolean => typeof value === 'boolean',
      },
    })).toStrictEqual({ status: 'unresolved', reason: 'invalid-input' });
  });
});
