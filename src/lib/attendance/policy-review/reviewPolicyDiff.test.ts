import { describe, expect, it } from 'vitest';
import { reviewPolicyDiff, type PolicyReviewSnapshot, type ReviewedPolicyProposal } from './reviewPolicyDiff';

const scope = { workspaceId: 'synthetic-workspace', level: 'office', scopeId: 'synthetic-office' } as const;
const effectiveOn = '2028-02-29';
const current = {
  scope, settingsVersion: 'settings-2', effectiveOn, coverage: 'complete',
  fields: [
    { key: 'hourly', type: { kind: 'number', canonicalUnit: 'yen' }, current: { kind: 'set', value: 1200 } },
    { key: 'allowance', type: { kind: 'number', canonicalUnit: 'yen' }, current: { kind: 'unset' } },
    { key: 'option', type: { kind: 'boolean' }, current: { kind: 'set', value: false } },
    { key: 'bonus', type: { kind: 'number', canonicalUnit: 'yen' }, current: { kind: 'set', value: 0 } },
    { key: 'rounding', type: { kind: 'choice', choices: ['as-is', 'by-policy'] }, current: { kind: 'set', value: 'as-is' } },
    { key: 'unverified', type: { kind: 'number', canonicalUnit: 'hours' }, current: { kind: 'unknown' } },
  ],
} satisfies PolicyReviewSnapshot;

const proposal = {
  scope, expectedSettingsVersion: 'settings-2', documentId: 'synthetic-regulation', documentVersion: 'synthetic-regulation-7', effectiveOn,
  entries: [
    { key: 'hourly', clause: 'article-4', kind: 'reviewed', candidate: 1300 },
    { key: 'allowance', clause: 'article-3', kind: 'reviewed', candidate: 0 },
    { key: 'option', clause: 'article-5', kind: 'reviewed', candidate: false },
    { key: 'bonus', clause: 'article-6', kind: 'reviewed', candidate: 0 },
  ],
} satisfies ReviewedPolicyProposal;

describe('#287 scoped policy comparison, never apply', () => {
  it('carries versions, units and evidence and distinguishes additions, actual changes, same values and omission', () => {
    const result = reviewPolicyDiff(current, proposal);
    expect(result).toMatchObject({
      purpose: 'dry-run', kind: 'preview', effectiveOn, settingsVersion: 'settings-2',
      scope, documentId: 'synthetic-regulation', documentVersion: 'synthetic-regulation-7', issues: [],
    });
    expect(result.kind).not.toBe('held');
    if (result.kind === 'held') return;
    expect(result.rows).toEqual([
      { key: 'allowance', clauses: ['article-3'], current: { kind: 'unset' }, valueKind: 'number', canonicalUnit: 'yen', difference: { kind: 'added', candidate: 0 } },
      { key: 'bonus', clauses: ['article-6'], current: { kind: 'set', value: 0 }, valueKind: 'number', canonicalUnit: 'yen', difference: { kind: 'unchanged', candidate: 0 } },
      { key: 'hourly', clauses: ['article-4'], current: { kind: 'set', value: 1200 }, valueKind: 'number', canonicalUnit: 'yen', difference: { kind: 'changed', candidate: 1300 } },
      { key: 'option', clauses: ['article-5'], current: { kind: 'set', value: false }, valueKind: 'boolean', difference: { kind: 'unchanged', candidate: false } },
      { key: 'rounding', clauses: [], current: { kind: 'set', value: 'as-is' }, valueKind: 'choice', difference: { kind: 'not-proposed' } },
      { key: 'unverified', clauses: [], current: { kind: 'unknown' }, valueKind: 'number', canonicalUnit: 'hours', difference: { kind: 'not-proposed' } },
    ]);
  });

  it('does not expose current values if an edit elsewhere advanced the exact settings version', () => {
    expect(reviewPolicyDiff({ ...current, settingsVersion: 'settings-3' }, proposal))
      .toEqual({ purpose: 'dry-run', kind: 'held', reason: 'stale-settings' });
  });

  it('rejects mismatched scope or application date without treating another scope as a fallback', () => {
    for (const patch of [
      { scope: { ...scope, workspaceId: 'other-tenant' } },
      { scope: { ...scope, level: 'worker' as const } },
      { scope: { ...scope, scopeId: 'other-office' } },
      { effectiveOn: '2028-03-01' },
    ]) {
      expect(reviewPolicyDiff(current, { ...proposal, ...patch }))
        .toEqual({ purpose: 'dry-run', kind: 'held', reason: 'different-target' });
    }
  });

  it('rejects blank or impossible version/scope/date evidence even if both sides are consistent', () => {
    expect(reviewPolicyDiff({ ...current, settingsVersion: '' }, { ...proposal, expectedSettingsVersion: '' }))
      .toMatchObject({ kind: 'held', reason: 'invalid-evidence' });
    expect(reviewPolicyDiff(current, { ...proposal, documentId: ' ' }))
      .toMatchObject({ kind: 'held', reason: 'invalid-evidence' });
    expect(reviewPolicyDiff(current, { ...proposal, documentVersion: ' ' }))
      .toMatchObject({ kind: 'held', reason: 'invalid-evidence' });
    expect(reviewPolicyDiff({ ...current, effectiveOn: '2027-02-29' }, { ...proposal, effectiveOn: '2027-02-29' }))
      .toMatchObject({ kind: 'held', reason: 'invalid-evidence' });
    expect(reviewPolicyDiff(current, { ...proposal, scope: { ...scope, scopeId: ' ' } }))
      .toMatchObject({ kind: 'held', reason: 'invalid-evidence' });
  });

  it('does not infer a new value or an unset field from unknown or incomplete settings coverage', () => {
    expect(reviewPolicyDiff({ ...current, coverage: 'unknown' }, proposal))
      .toEqual({ purpose: 'dry-run', kind: 'held', reason: 'snapshot-incomplete' });
    const result = reviewPolicyDiff(current, {
      ...proposal,
      entries: [
        { key: 'unverified', clause: 'article-2', kind: 'reviewed', candidate: 0 },
        { key: 'unregistered', clause: 'article-3', kind: 'reviewed', candidate: 0 },
      ],
    });
    expect(result).toMatchObject({
      kind: 'needs-clarification',
      issues: [{ key: 'unregistered', reason: 'unknown-setting' }, { key: 'unverified', reason: 'current-unknown' }],
    });
    expect(result.kind !== 'held' && result.rows.find(r => r.key === 'unverified'))
      .toMatchObject({ current: { kind: 'unknown' }, difference: { kind: 'unresolved' } });
  });

  it('reports only unresolved fields for missing clauses, invalid values and an unresolved reviewed source', () => {
    const result = reviewPolicyDiff(current, {
      ...proposal,
      entries: [
        { key: 'hourly', clause: ' ', kind: 'reviewed', candidate: 1400 },
        { key: 'option', clause: 'article-3', kind: 'reviewed', candidate: 0 },
        { key: 'rounding', clause: 'article-4', kind: 'reviewed', candidate: 'unlisted' },
        { key: 'allowance', clause: 'article-5', kind: 'unresolved' },
        { key: 'bonus', clause: 'article-6', kind: 'reviewed', candidate: 100 },
      ],
    });
    expect(result).toMatchObject({
      kind: 'needs-clarification',
      issues: [
        { key: 'allowance', reason: 'unresolved-proposal' },
        { key: 'hourly', reason: 'missing-clause' },
        { key: 'option', reason: 'invalid-value' },
        { key: 'rounding', reason: 'invalid-value' },
      ],
    });
    if (result.kind === 'held') throw new Error('expected usable unrelated rows');
    expect(result.rows.find(r => r.key === 'hourly')?.difference).toEqual({ kind: 'unresolved' });
    expect(result.rows.find(r => r.key === 'bonus')?.difference).toEqual({ kind: 'changed', candidate: 100 });
  });

  it('merges matching candidates, rejects conflicting candidates, and is independent of proposal order', () => {
    const entries: ReviewedPolicyProposal['entries'] = [
      { key: 'hourly', kind: 'reviewed', candidate: 1300, clause: 'article-5' },
      { key: 'hourly', kind: 'reviewed', candidate: 1300, clause: 'article-4' },
      { key: 'option', kind: 'reviewed', candidate: true, clause: 'article-3' },
      { key: 'option', kind: 'reviewed', candidate: false, clause: 'article-6' },
    ];
    const result = reviewPolicyDiff(current, { ...proposal, entries });
    expect(reviewPolicyDiff(current, { ...proposal, entries: [...entries].reverse() })).toEqual(result);
    expect(result).toMatchObject({ kind: 'needs-clarification', issues: [{ key: 'option', reason: 'conflicting-proposals' }] });
    if (result.kind === 'held') throw new Error('expected available review rows');
    expect(result.rows.find(r => r.key === 'hourly'))
      .toMatchObject({ difference: { kind: 'changed', candidate: 1300 }, clauses: ['article-4', 'article-5'] });
    expect(result.rows.find(r => r.key === 'option')?.difference).toEqual({ kind: 'unresolved' });
  });

  it('rejects duplicate fields or invalid current values, including NaN and out-of-range numbers', () => {
    const hourly = current.fields[0];
    for (const fields of [
      [...current.fields, hourly],
      [{ ...hourly, current: { kind: 'set' as const, value: '1200' } }],
      [{ ...hourly, current: { kind: 'set' as const, value: Number.NaN } }],
      [{ ...hourly, current: { kind: 'set' as const, value: Number.MAX_SAFE_INTEGER + 1 } }],
    ]) {
      expect(reviewPolicyDiff({ ...current, fields }, proposal))
        .toEqual({ purpose: 'dry-run', kind: 'held', reason: 'invalid-evidence' });
    }
  });

  it('does not treat missing proposal evidence as an explicit same value or mutate the snapshots', () => {
    const original = { ...structuredClone(current), scope: { ...scope, scopeId: String(scope.scopeId) } };
    const newProposal = { ...proposal, entries: [] };
    const result = reviewPolicyDiff(original, newProposal);
    expect(original).toEqual(current);
    expect(result).toMatchObject({ kind: 'needs-clarification', issues: [{ key: null, reason: 'no-proposal-evidence' }] });
    if (result.kind === 'held') throw new Error('expected only an empty proposal warning');
    expect(result.rows.every(x => x.difference.kind === 'not-proposed')).toBe(true);
    original.scope.scopeId = 'other';
    original.fields[0].current = { kind: 'set', value: 2 };
    expect(result.scope.scopeId).toBe('synthetic-office');
    expect(result.rows.find(r => r.key === 'hourly')?.current).toEqual({ kind: 'set', value: 1200 });
  });
});
