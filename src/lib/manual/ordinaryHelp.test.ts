import { describe, expect, it } from 'vitest';
import { getGuide, guides, manualHref, resolveManualHash, searchManual } from './catalog';
import { ordinaryHelpGuides } from './ordinaryHelp';

const cases = [
  ['通知の赤い点', 'notification-dot', 1],
  ['ﾍﾞﾙに点がついている', 'notification-dot', 1],
  ['通知　バッジ', 'notification-dot', 1],
  ['未読 件数', 'notification-dot', 1],
  ['通知の既読とは', 'notification-dot', 2],
  ['色に頼らない通知の見分け方', 'notification-dot', 2],
  ['研修の履歴を見たい', 'internal-work-month', 1],
  ['事務作業の実績はどこ', 'internal-work-month', 1],
  ['先月の内勤を見たい', 'internal-work-month', 2],
  ['内勤の 時間帯はどこ', 'internal-work-month', 2],
  ['日をまたぐ夜勤', 'overnight-notation', 1],
  ['翌０９：００', 'overnight-notation', 1],
  ['翌日は何月何日', 'overnight-notation', 2],
  ['月をまたぐ時刻の読み方', 'overnight-notation', 2],
] as const;

describe('追加公開記事: 通知・内勤履歴・夜勤の時刻表記', () => {
  it.each(cases)('「%s」は %s/%i に着地する', (query, id, stepId) => {
    for (const context of [undefined, { screenId: 'shifts.my' }, { screenId: 'internal-work.history' }]) {
      const hit = searchManual(query, context)[0];
      expect([hit?.guide.id, hit?.stepId]).toEqual([id, stepId]);
      expect(hit.excerpt).toBe(getGuide(id)?.steps.find(step => step.id === stepId)?.description);
    }
  });
  it('全追加ステップの直リンクが一意かつ往復でき、未登録ハッシュは解決しない', () => {
    for (const guide of ordinaryHelpGuides) {
      expect(guides.filter(g => g.id === guide.id)).toHaveLength(1);
      for (const step of guide.steps) {
        const href = manualHref(guide.id, step.id);
        expect(href).toBe(`/manual#${guide.id}/${step.id}`);
        expect(resolveManualHash(href.slice('/manual'.length))).toEqual({ guide, stepId: step.id });
      }
    }
    expect(resolveManualHash('#internal-work-month-error/1')).toBeUndefined();
  });
  it('既存の記事と言い換え・類似する先月/履歴の質問を混同しない', () => {
    const expected = [
      ['先月の記録が出ない', 'past'], ['先月のシフトを見たい', 'shift-month'],
      ['自分の履歴を日付で探したい', 'history-day'], ['ひな形とは', 'glossary-basics'],
      ['サイドバーはどこ', 'screen-navigation'],
    ];
    for (const [query, id] of expected) expect(searchManual(query)[0]?.guide.id).toBe(id);
  });
  it('空検索での既存シフト上位3件を維持し、未登録画面が選択を変えない', () => {
    expect(searchManual('', { screenId: 'shifts.my' }).slice(0, 3).map(x => x.guide.id))
      .toEqual(['shift', 'shift-month', 'shift-view']);
    expect(searchManual('', { screenId: 'internal-work.history' })[0]?.guide.id).toBe('internal-work-month');
    expect(searchManual('', { screenId: 'unknown.screen' })).toEqual(searchManual(''));
  });
});
