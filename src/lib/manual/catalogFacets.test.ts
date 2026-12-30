import { expect, it } from 'vitest';
import { guides, searchManual } from './catalog';
import { filterManualHits, manualFacetOptions, noGuideFacets } from './catalogFacets';

it('公開データからのみ絞り込み候補を作り、全員は役割ではなく全役割共通とする', () => {
  const options = manualFacetOptions(guides);
  expect(options.audiences).toEqual(['管理者', 'スタッフ']);
  expect(options.categories).toContain('内勤');
  const hits = searchManual('');
  const selected = filterManualHits(hits, { audience: 'スタッフ', category: '' });
  expect(selected.map(hit => hit.guide.id)).toContain('notification-dot');
  expect(selected.map(hit => hit.guide.id)).not.toContain('past');
  expect(selected).toEqual(hits.filter(hit => ['全員', 'スタッフ'].includes(hit.guide.audience)));
  const added = { ...guides[0], audience: '管理者・担当A', category: '新しい分類' };
  expect(manualFacetOptions([...guides, added]).audiences).toContain('担当A');
  expect(manualFacetOptions([...guides, added]).categories).toContain('新しい分類');
  expect(filterManualHits([{ ...hits[0], guide: added }], { audience: '担当A', category: '新しい分類' })).toHaveLength(1);
});

it('役割・分類はAND。既存の検索順・一致した手順・抜粋を維持し、候補なしは補充しない', () => {
  const hits = searchManual('終了日');
  expect(filterManualHits(hits, noGuideFacets)).toEqual(hits);
  expect(filterManualHits(hits, { audience: '管理者', category: '提供記録' })[0]).toBe(hits[0]);
  expect(filterManualHits(hits, { audience: 'スタッフ', category: '提供記録' })).not.toContain(hits[0]);
  expect(filterManualHits(searchManual('該当なしabc'), { audience: '管理者', category: '提供記録' })).toEqual([]);
});
