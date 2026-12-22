import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClosingPreflightPanel } from './ClosingPreflightPanel';
import type { FinalizationEvidenceRow } from './finalizationPreflight';
import { projectClosingPreflight } from './projectClosingPreflight';

const selection = { month: '2026-12', kind: 'attendance' } as const;
const row: FinalizationEvidenceRow = {
  target: 'internal-worker', kind: 'attendance', actionPermitted: true, operationState: 'formal_allowed', phase: 'open',
  candidateRevision: 'private-work-revision', approvedRevision: 'private-work-revision',
  ruleRevision: 'private-rule-revision', approvedRuleRevision: 'private-rule-revision',
  contextRevision: 'private-context-revision', approvedContextRevision: 'private-context-revision',
  dependencyRevision: 'private-dependency-revision', dependencyState: 'current', stateEpoch: 'private-epoch',
};

function source(targets: NonNullable<Parameters<typeof projectClosingPreflight>[1]>['targets']) {
  return { selection, completeAuthorizedSelection: true as const, targets };
}

const markup = (view: ReturnType<typeof projectClosingPreflight>) => renderToStaticMarkup(<ClosingPreflightPanel view={view} />);

describe('attendance V2 close review view', () => {
  it('T46/Q16: retains 26 eligible and four excluded independently, without claiming any write', () => {
    const targets = Array.from({ length: 30 }, (_, i) => ({
      label: `合成職員 ${i + 1}`,
      evidence: { ...row, target: `internal-worker-${i}`, dependencyState: i < 4 ? 'incomplete' as const : 'current' as const },
    }));
    const view = projectClosingPreflight(selection, source(targets));
    if (view.state !== 'ready') throw new Error('missing synthetic preview');
    expect(view.ready).toHaveLength(26);
    expect(view.excluded).toHaveLength(4);
    expect(view.excluded.every(target => target.reason === 'dependency_pending')).toBe(true);
    const html = markup(view);
    for (const expected of ['確定候補：26件', '保留：4件', '関連する記録・集計の確認が必要です', '支払期限は自動では変わりません']) {
      expect(html).toContain(expected);
    }
    expect(html).not.toMatch(/internal-worker|private-.*revision|private-epoch|<button/);
    expect(html).toContain('正式な確定や、ほかの締め・支払・出力の処理は行われません');
  });

  it('distinguishes different closing operations and never mixes another period or workflow', () => {
    const targets = [{ label: '合成職員', evidence: row }];
    expect(projectClosingPreflight({ ...selection, month: '2027-01' }, source(targets))).toEqual({ state: 'unavailable' });
    expect(projectClosingPreflight({ ...selection, kind: 'payroll' }, source(targets))).toEqual({ state: 'unavailable' });
    expect(projectClosingPreflight(selection, source([{ label: '合成職員', evidence: { ...row, kind: 'billing' } }])))
      .toEqual({ state: 'unavailable' });
  });

  it('names separate follow-up for already closed, new approval for changed inputs, and no authority for operations', () => {
    const html = markup(projectClosingPreflight(selection, source([
      { label: '締め済みの合成職員', evidence: { ...row, target: 'a', phase: 'closed' } },
      { label: '未承認の合成職員', evidence: { ...row, target: 'b', approvedRevision: null } },
      { label: '操作不可の合成職員', evidence: { ...row, target: 'c', actionPermitted: false } },
    ])));
    expect(html).toContain('締め済み・支給済みの場合は別の手続が必要です');
    expect(html).toContain('現在の版の承認が必要です');
    expect(html).toContain('現在の条件では対象にできません');
  });

  it('never considers duplicate target facts eligible or displays competing identity labels', () => {
    const listed = { label: '合成職員', evidence: row };
    expect(projectClosingPreflight(selection, source([listed, listed]))).toMatchObject({
      ready: [], excluded: [{ label: '合成職員', reason: 'unavailable' }],
    });
    expect(projectClosingPreflight(selection, source([listed, { ...listed, label: '別の合成職員' }]))).toEqual({ state: 'unavailable' });
  });

  it('shows neither the target list nor zero counts without complete authorized evidence', () => {
    const view = projectClosingPreflight(selection, null);
    expect(markup(view)).toContain('締めの確認結果は表示できません');
    expect(markup(view)).not.toContain('0件');
    expect(markup(projectClosingPreflight(selection, source([])))).toContain('確定候補：0件');
  });
});
