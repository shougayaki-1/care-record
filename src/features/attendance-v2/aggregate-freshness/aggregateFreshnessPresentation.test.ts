import { describe, expect, it } from 'vitest';
import { assessRecalculationReadiness } from '@/lib/attendance/recalculation/contract';
import { calculationFreshnessPresentation as present, sourceFreshnessPresentation } from './aggregateFreshnessPresentation';

type Input = Parameters<typeof assessRecalculationReadiness>[0];
type Snapshot = Input['current'];
const prior: Snapshot = { targetKey: 'fictional-target', version: { input: 'input-1', rule: 'rule-1', calculation: 'calc-1', output: 'out-1', stateEpoch: 'state-1' },
  requiredKeys: ['work', 'previous-week'], evidence: [{ key: 'work', kind: 'complete', revision: 'w-1' }, { key: 'previous-week', kind: 'complete', revision: 'p-1' }] };
const changed: Snapshot = { ...prior, version: { ...prior.version, input: 'input-2' } };
const sample = (current: Snapshot = prior, status: NonNullable<Input['candidate']>['status'] = 'complete') =>
  present(assessRecalculationReadiness({ mode: 'formal', current, candidate: { snapshot: prior, status, purpose: 'formal' } }));

describe('aggregate freshness presentation', () => {
  it('keeps source freshness separate from calculation completion for all three existing page results', () => {
    for (const state of ['unchanged', 'changed', 'unavailable'] as const) {
      const view = sourceFreshnessPresentation(state);
      expect(view.domain).toBe('source');
      expect(view.limitation).toContain('給与の確定を示すものではありません');
      expect(view.detail.join()).not.toContain('再計算の待機・処理中');
    }
    expect(sourceFreshnessPresentation('changed').detail.join()).toContain('最新値として使わない');
    expect(sourceFreshnessPresentation('unavailable').detail.join()).toContain('どちらかも判断できません');
  });
  it.each(['queued', 'running', 'failed'] as const)('retains both the stale revision and %s reason', status => {
    const view = sample(changed, status);
    expect(view.message).toBe('算定候補を保留しています。');
    expect(view.detail).toEqual(['版が一致していません。以前の結果は最新値ではありません。',
      status === 'failed' ? '再計算に失敗しています。' : '再計算の待機・処理中です。']);
    expect(view.limitation).toContain('状態は変更しません');
  });
  it.each(['missing', 'read-failed', 'contradictory', 'coverage-unproved'] as const)('distinguishes %s without a made-up total', kind => {
    const current: Snapshot = { ...prior, evidence: [{ key: 'work', kind }, prior.evidence[1]] };
    const view = sample(current);
    const label = { missing: '欠損', 'read-failed': '取得に失敗', contradictory: '内容が一致していません', 'coverage-unproved': '網羅性を確認できません' }[kind];
    expect(view.detail).toHaveLength(1);
    expect(view.detail[0]).toContain(label);
    expect(view.message).toBe('算定候補を保留しています。');
  });
  it('distinguishes a result not yet available from an explicitly complete zero-capable frame', () => {
    const none = present(assessRecalculationReadiness({ mode: 'formal', current: prior, candidate: null }));
    expect(none.detail).toContain('今回の算定候補は確認できません。');
    expect(sample().message).toBe('算定候補の根拠を照合済み');
    expect(sample().detail).toEqual(['確定・承認・発行の完了ではありません。']);
  });
  it('identifies comparison without promoting it or claiming formal completion', () => {
    const actual = present(assessRecalculationReadiness({ mode: 'comparison', current: prior,
      candidate: { snapshot: prior, purpose: 'comparison', status: 'complete' } }));
    expect(actual.message).toBe('比較結果のみ');
    expect(actual.detail).toEqual(['正式結果には使用できません。']);
  });
  it('avoids emitting multiple contradictory labels for a repeated reason', () => {
    expect(present({ state: 'held', reasons: ['missing', 'missing', 'recalculation-failed'] }).detail).toHaveLength(2);
  });
  it('does not aggregate one missing synthetic target into all ten independent presentation results', () => {
    const projected = Array.from({ length: 10 }, (_, index) => sample(index === 0
      ? { ...prior, evidence: [{ key: 'work', kind: 'missing' }, prior.evidence[1]] }
      : prior));
    expect(projected[0].message).toBe('算定候補を保留しています。');
    expect(projected.slice(1).every(result => result.message === '算定候補の根拠を照合済み')).toBe(true);
  });
});
