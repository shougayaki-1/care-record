import { describe, expect, it } from 'vitest';
import { previewSyntheticFinalization, recheckSyntheticFinalization, type SyntheticFinalizationRow } from './finalizationPreflight';

const row: SyntheticFinalizationRow = {
  target: 'worker-1', kind: 'attendance', actionPermitted: true, operationState: 'formal_allowed', phase: 'open',
  candidateRevision: 'work-r2', approvedRevision: 'work-r2', ruleRevision: 'rules-r1', approvedRuleRevision: 'rules-r1',
  contextRevision: 'context-r1', approvedContextRevision: 'context-r1', dependencyRevision: 'deps-r3', dependencyState: 'current',
};

describe('synthetic attendance closing preflight (#292)', () => {
  it('rejects no approval and stale approval even when every other requirement passes', () => {
    expect(previewSyntheticFinalization('attendance', [{ ...row, approvedRevision: null }])).toEqual({
      kind: 'attendance', ready: [], excluded: [{ target: 'worker-1', reason: 'approval_required' }],
    });
    expect(previewSyntheticFinalization('attendance', [{ ...row, approvedRevision: 'work-r1' }]).excluded).toEqual([
      { target: 'worker-1', reason: 'approval_required' },
    ]);
  });

  it('requires an approval matching the rule plus configuration-context versions', () => {
    for (const changes of [{ ruleRevision: 'rules-r2' }, { contextRevision: 'context-r2' }]) {
      expect(previewSyntheticFinalization('attendance', [{ ...row, ...changes }]).excluded[0].reason).toBe('approval_required');
    }
  });

  it('sends only independent eligible workers forward, then removes just the changed target', () => {
    const rows = Array.from({ length: 30 }, (_, index): SyntheticFinalizationRow => ({ ...row, target: `worker-${index}`,
      dependencyState: index < 4 ? 'incomplete' : 'current',
    }));
    const preview = previewSyntheticFinalization('attendance', rows);
    expect(preview.ready).toHaveLength(26);
    expect(preview.excluded).toHaveLength(4);
    const updated = rows.map((current, index) => index === 4 ? { ...current, dependencyRevision: 'deps-r4' } : current);
    const recheck = recheckSyntheticFinalization(preview, updated);
    expect(recheck.ready).toHaveLength(25);
    expect(recheck.excluded).toContainEqual({ target: 'worker-4', reason: 'changed' });
    expect(recheck.ready.map(item => item.target)).not.toContain('worker-0');
    expect(recheckSyntheticFinalization(preview, updated)).toEqual(recheck);
  });

  it('does not include a newly eligible worker after preview nor broaden revoked permissions', () => {
    const preview = previewSyntheticFinalization('attendance', [row, { ...row, target: 'not-ready', approvedRevision: null }]);
    const out = recheckSyntheticFinalization(preview, [{ ...row, actionPermitted: false }, { ...row, target: 'not-ready' }]);
    expect(out.ready).toHaveLength(0);
    expect(out.excluded).toEqual([{ target: 'worker-1', reason: 'unavailable' }]);
  });

  it('does not infer a new close for a different operation or silently reopen a closed/paid case', () => {
    expect(previewSyntheticFinalization('billing', [row]).excluded[0].reason).toBe('unavailable');
    expect(previewSyntheticFinalization('attendance', [{ ...row, phase: 'closed' }]).excluded[0].reason).toBe('separate_review_required');
    expect(previewSyntheticFinalization('payroll', [{ ...row, kind: 'payroll', phase: 'paid' }]).excluded[0].reason).toBe('separate_review_required');
  });

  it('rejects unknown dependency, missing version pins, operation stop and duplicate targets', () => {
    expect(previewSyntheticFinalization('attendance', [{ ...row, dependencyState: 'unknown' }]).excluded[0].reason).toBe('dependency_pending');
    expect(previewSyntheticFinalization('attendance', [{ ...row, dependencyRevision: ' ' }]).excluded[0].reason).toBe('dependency_pending');
    expect(previewSyntheticFinalization('attendance', [{ ...row, operationState: 'blocked' }]).excluded[0].reason).toBe('unavailable');
    expect(previewSyntheticFinalization('attendance', [row, row]).ready).toHaveLength(0);
    const preview = previewSyntheticFinalization('attendance', [row]);
    expect(recheckSyntheticFinalization(preview, [row, row]).ready).toHaveLength(0);
  });
});
