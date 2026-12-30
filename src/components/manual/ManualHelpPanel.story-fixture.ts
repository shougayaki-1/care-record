import type { ManualHelpPanelCatalog, ManualHelpPanelGuide } from './ManualHelpPanel';

const past: ManualHelpPanelGuide = {
  id: 'past', title: '過去の提供記録を探す', summary: '対象の期間を指定して一覧を見直す。', screenIds: ['reports.list'],
  steps: [
    { id: 1, title: '対象の期間を確認', description: '一覧の期間表示を確認します。' },
    { id: 2, title: '結果を確認', description: '表示された対象月を確認します。' },
  ],
  faq: [{ question: '見つからないときは？', answer: '検索条件を確認してください。' }],
};
const shift: ManualHelpPanelGuide = {
  id: 'shift', title: '予定を確認する', summary: '自分の予定の日付や一覧表示を確認する。', screenIds: ['shifts.my'],
  steps: [{ id: 1, title: '予定を確認', description: '予定の日付を確認します。' }], faq: [],
};

const normalizeManualQuery = (query: string) => query.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** Synthetic stand-in for the #723 catalog; intended for component tests only. */
export const syntheticManualCatalog: ManualHelpPanelCatalog = {
  normalizeManualQuery,
  searchManual(query) {
    const normal = normalizeManualQuery(query);
    return [past, shift].flatMap((guide) => {
      const step = normal && guide.steps.find((item) => normalizeManualQuery(item.title).includes(normal));
      return !normal || step || normalizeManualQuery(guide.title + guide.summary).includes(normal)
        ? [{ guide, stepId: step ? step.id : 1, excerpt: step ? step.description : guide.summary }]
        : [];
    });
  },
  manualHref(id, stepId) { return `/manual#${id}/${stepId}`; },
};
