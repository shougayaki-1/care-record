// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { historyDayDrill, readOnlyDrills } from './readOnlyDrills.ts';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { normalizeManualQuery } from './searchText.ts';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { ordinaryHelpGuides, mcpWorkflowGuides } from './ordinaryHelp.ts';

/** Public, static guide data only. No user state or business record belongs here. */
export type Guide = {
  schemaVersion: 1;
  id: string;
  title: string;
  summary: string;
  audience: string;
  category: string;
  screenIds: readonly string[];
  availability: 'public-guide';
  keywords: readonly string[];
  steps: readonly { id: number; title: string; description: string; keywords: readonly string[] }[];
  faq: readonly { question: string; answer: string }[];
  relatedIds: readonly string[];
};
export const guides: readonly Guide[] = [
  {
    schemaVersion: 1, id: 'past', title: '先月の提供記録を探す',
    summary: '期間を指定して、先月の記録を見つける方法を確認します。',
    audience: '管理者', category: '提供記録', screenIds: ['reports.list'], availability: 'public-guide',
    keywords: ['先月の記録が出ない', '過去の実績が消えた', '先月の記録が見つからない', '過去の記録が見たい', '絞り込みを解除', 'フィルター', 'フィルタ', '期間指定'],
    steps: [
      { id: 1, title: '絞り込みをリセットする', description: '一覧の「絞り込みをリセット」を押します。開始日は今月の初日に戻るので、続けて日付を変更します。', keywords: ['絞り込み', 'リセット'] },
      { id: 2, title: '先月の期間を指定する', description: '開始日を先月の初日、終了日を先月の末日に指定します。練習例は11月1日から30日です。', keywords: ['開始日', '終了日'] },
      { id: 3, title: '検索する', description: '利用者が全員、ステータスが全てであることを確認して検索します。', keywords: ['検索結果'] },
      { id: 4, title: '対象の記録を開く', description: '検索結果の日付と利用者を確認して詳細を開きます。', keywords: ['詳細'] },
    ],
    faq: [{ question: '全件表示でも先月分が出ません', answer: '開始日と終了日の両方を確認してください。表示可能な記録の範囲は事業所で確認してください。' }],
    relatedIds: ['shift'],
  },
  {
    schemaVersion: 1, id: 'shift', title: '自分のシフトから記録を開く',
    summary: '一覧の勤務予定から、関連する記録の詳細を確認します。',
    audience: 'スタッフ', category: 'シフト', screenIds: ['shifts.my'], availability: 'public-guide',
    keywords: ['シフトを見たい', '予定表', '一覧にしたい', '自分の予定', 'シフトから実績', '記録を確認'],
    steps: [
      { id: 1, title: '一覧に切り替える', description: '自分のシフトで「一覧」を選びます。', keywords: ['一覧', 'リスト表示'] },
      { id: 2, title: '記録のある予定を探す', description: '利用者と時刻を照合して、「記録を確認」を開きます。', keywords: ['記録を確認'] },
      { id: 3, title: '詳細を開く', description: '「シフト内の記録」で該当する記録の詳細を開きます。', keywords: ['シフト内の記録'] },
    ],
    faq: [{ question: '予定が見つかりません', answer: '対象の月と選択中の事業所を確認してください。' }],
    relatedIds: ['past'],
  },
  {
    schemaVersion: 1, id: 'shift-month', title: '自分のシフトの表示月を切り替える',
    summary: '一覧で、見たい年月の勤務予定を探します。',
    audience: 'スタッフ', category: 'シフト', screenIds: ['shifts.my'], availability: 'public-guide',
    keywords: ['先月のシフトを見たい', '来月の予定を確認したい', '自分のシフトの月を変更'],
    steps: [
      { id: 1, title: '一覧と年月を確認する', description: '「自分のシフト」の「一覧」で対象月を確認します。', keywords: ['シフトの表示月'] },
      { id: 2, title: '前の月または次の月へ移動する', description: '年月の左右にある「前の月」「次の月」で、見たい年月へ移動します。年をまたぐときは年も確認します。', keywords: ['前の月', '次の月', 'シフトの月送り'] },
      { id: 3, title: '選んだ月の予定を確認する', description: '見たい年月になったら、一覧を確認します。読み込み中は完了を待ちます。', keywords: ['対象月の予定'] },
    ],
    faq: [{ question: 'この月のシフトはありませんと表示されます', answer: 'まず表示中の年月を確認します。読み込みエラーが出ているときは、予定が0件と判断しないでください。' }],
    relatedIds: ['shift-view', 'shift'],
  },
  {
    schemaVersion: 1, id: 'shift-view', title: 'シフトのリストとカレンダーを切り替える',
    summary: '勤務予定を、行で読むか月全体で見るかを選びます。',
    audience: 'スタッフ', category: 'シフト', screenIds: ['shifts.my'], availability: 'public-guide',
    keywords: ['シフトをカレンダーで見たい', 'シフトの表示を変えたい', '勤務予定の表示形式'],
    steps: [
      { id: 1, title: 'シフトのカレンダー表示を開く', description: '「自分のシフト」の表示切替で「カレンダー」を選びます。月全体の予定を見るときに使えます。', keywords: ['カレンダー表示', '月間表示'] },
      { id: 2, title: 'シフトの一覧へ戻る', description: '同じ切替で「一覧」を選び、予定を行ごとに確認します。切り替えるのは表示だけです。', keywords: ['シフトのリスト表示に戻りたい'] },
    ],
    faq: [{ question: 'アイコンだけで見分けにくいときは？', answer: '「一覧」「カレンダー」という操作名を確認します。見当たらなければ「自分のシフト」の見出しに戻ります。' }],
    relatedIds: ['shift', 'shift-month'],
  },
  historyDayDrill,
  {
    schemaVersion: 1, id: 'screen-navigation', title: 'スマホでメニューを開いて移動先を探す',
    summary: '小さい画面で左メニューが隠れているときの見方です。',
    audience: '全員', category: '基本操作', screenIds: ['layout.navigation'], availability: 'public-guide',
    keywords: ['スマホでメニューが見つからない', '左メニューが見えない', 'サイドバーはどこ'],
    steps: [
      { id: 1, title: 'メニューの入口を見つける', description: '上部に「メニューを開く」がある場合は選びます。PCで左メニューが細い場合は「サイドバーを展開」を確認します。', keywords: ['メニューを開く', 'サイドバーを展開'] },
      { id: 2, title: '移動先の名前を確認する', description: '「記録」「勤怠・シフト」「勤怠・給与管理」「事業所管理」などの見出しから、探している画面名を確認します。見当たらない場合はマニュアルの目次から説明を探せます。', keywords: ['メニューの見方'] },
    ],
    faq: [{ question: '一覧の見え方がPCと違います', answer: 'スマホでは一覧がカード形式になる画面があります。行やアイコンの並びだけでなく、項目名を目印にしてください。' }],
    relatedIds: ['manual-index'],
  },
  {
    schemaVersion: 1, id: 'manual-index', title: '操作マニュアルの目次から記事を探す',
    summary: '分からない操作を、公開マニュアルの分類から探します。',
    audience: '全員', category: '基本操作', screenIds: ['manual.index'], availability: 'public-guide',
    keywords: ['マニュアルはどこ', 'ヘルプはどこ', '操作手順の目次', '使い方を読みたい'],
    steps: [
      { id: 1, title: 'マニュアルを開く', description: '左メニューにある「マニュアル」を開きます。既存の入口では別タブで開きます。', keywords: ['マニュアルを開く'] },
      { id: 2, title: '読みたい記事を選ぶ', description: 'PCでは左の目次、スマホでは「既存資料の目次」から記事名を選びます。困りごとから探す場合は操作ガイドの検索を使います。', keywords: ['カテゴリから記事を選ぶ'] },
    ],
    faq: [{ question: '作業中の画面に戻るには？', answer: 'マニュアルを別タブで開いた場合は、元の作業タブを選びます。' }],
    relatedIds: ['glossary-basics', 'screen-navigation'],
  },
  {
    schemaVersion: 1, id: 'glossary-basics', title: '用語集で基本の言葉を確認する',
    summary: '「スタッフ」「利用者」「ひな形」などの意味を確認します。',
    audience: '全員', category: '基本操作', screenIds: ['manual.index'], availability: 'public-guide',
    keywords: ['用語集', 'ようごしゅう', '言葉の意味がわからない', 'スタッフと利用者の違い', 'ひな形とは'],
    steps: [
      { id: 1, title: 'マニュアルの用語集を開く', description: 'マニュアルの目次で「用語集」を選びます。', keywords: ['基本用語を読む'] },
      { id: 2, title: '利用者とスタッフを読み分ける', description: '利用者は訪問介護記録などの対象となる人、スタッフは職員名簿上の人です。', keywords: ['利用者とは', 'スタッフとは'] },
      { id: 3, title: 'ひな形の意味を確認する', description: 'ひな形は繰り返しシフトの基本パターンです。ひな形そのものは個々の日の勤務予定ではありません。', keywords: ['シフトのひな形の意味'] },
    ],
    faq: [{ question: '用語の意味が分かっても操作が見つかりません', answer: '用語集は言葉の説明です。操作方法は該当するマニュアル記事を探します。' }],
    relatedIds: ['manual-index', 'shift-view'],
  },
  {
    schemaVersion: 1, id: 'mcp-approval-help', title: 'MCPで記録の承認案が出ないとき',
    summary: '接続、選択した事業所、記録参照と承認案の利用条件を順に確認します。',
    audience: '管理者', category: '提供記録', screenIds: ['settings.ai'], availability: 'public-guide',
    keywords: ['MCPで承認案が出ない', 'AIで承認できない', 'MCP承認案', 'AI記録承認'],
    steps: [
      { id: 1, title: '接続と事業所を確認する', description: '接続済みAIアプリと、AI側で選択した事業所を確認します。所属だけで個別機能が使えるとは限りません。', keywords: ['MCP 接続状態'] },
      { id: 2, title: '記録参照と承認・差戻しの利用条件を確認する', description: '権限のある管理者は事業所設定の「AI連携」で「記録参照」「記録承認・差戻し」を確認します。利用許可や外部AI提供条件が確認できない場合は停止したままにします。', keywords: ['承認案の設定先'] },
      { id: 3, title: '承認対象と本人確認を確認する', description: '未承認の対象を確認し、案ができたらCareRecordの正規の本人確認に進みます。承認案だけでは承認済みにならず、処理結果を照合します。', keywords: ['承認案の結果'] },
    ],
    faq: [{ question: '接続しただけで承認できますか？', answer: '接続、各機能の利用許可、業務権限、対象の条件は別です。未確認の設定や権限を推測しません。' }],
    relatedIds: ['past'],
  },
  {
    schemaVersion: 1, id: 'work-payroll-setting-help', title: '勤務規程・給与条件の設定先を探す',
    summary: '事業所の正式な勤務規則と職員ごとの勤務・給与条件を分けて確認します。',
    audience: '管理者', category: '勤怠・給与', screenIds: ['settings.attendance'], availability: 'public-guide',
    keywords: ['規程条件の設定先', '勤務規程の設定', '給与条件を設定したい', '勤務規則の設定先'],
    steps: [
      { id: 1, title: '変更したい対象を分ける', description: '事業所全体の運用・正式な勤務規則と、職員別の勤務条件・休暇・給与条件を区別します。統計用の参考設定は正式な計算条件ではありません。', keywords: ['勤務規則と給与条件'] },
      { id: 2, title: '必要な設定先を選択する', description: '「勤怠・給与設定」の「勤務規則」「休日・休暇・上限」「給与条件」、または職員・アカウント管理の職員詳細から、権限のある項目を開きます。', keywords: ['勤怠給与の設定先'] },
      { id: 3, title: '適用日と規程の対応を確認する', description: '規程の条項を既存設定で表現できるか、既存設定の組合せか、業務手順か、新規設定が必要か、対象外か、人の解釈が必要かを分けます。現在値、対象、適用期間、過去の確定結果への影響は正規画面で確認し、不明な値や適用日を推測しません。', keywords: ['規程の設定分類'] },
    ],
    faq: [{ question: '全設定を入力する必要がありますか？', answer: '業務に必要な設定を確認してください。全項目が必須とは限りません。次の処理の不足理由に従います。' }],
    relatedIds: ['manual-index'],
  },
  ...readOnlyDrills,
  ...ordinaryHelpGuides,
  ...mcpWorkflowGuides,
];
export const deferredGuideIds = [
  'break', 'correct', 'first', 'withdraw', 'review',
  'record', 'draft', 'office', 'approve', 'remand', 'pdf',
] as const;

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
export { normalizeManualQuery } from './searchText.ts';
export function getGuide(id: string): Guide | undefined {
  return guides.find(guide => guide.id === id);
}
export function manualHref(id: string, stepId = 1): string {
  const guide = getGuide(id);
  return guide?.steps.some(step => step.id === stepId) ? `/manual#${id}/${stepId}` : '/manual';
}
export type ManualHit = { guide: Guide; stepId: number; excerpt: string; score: number };
// Build this index from public editorial text once. It contains no user queries or business records.
const searchIndex = guides.map((guide, position) => {
  const titles = [guide.title, ...guide.keywords].map(normalizeManualQuery);
  const descriptions = [guide.summary, ...guide.faq.flatMap(f => [f.question, f.answer])].map(normalizeManualQuery);
  const steps = guide.steps.map(step => ({
    step, name: normalizeManualQuery(step.title), aliases: step.keywords.map(normalizeManualQuery),
    description: normalizeManualQuery(step.description),
  }));
  return { guide, position, titles, descriptions, steps };
});

export function searchManual(query: string, context?: { screenId?: string }): ManualHit[] {
  const normalized = normalizeManualQuery(query);
  const terms = query.trim().split(/\s+/u).map(normalizeManualQuery).filter(Boolean);
  const includes = (text: string) => text.includes(normalized);
  const containsAll = (fields: readonly string[]) => terms.every(term => fields.some(field => field.includes(term)));

  return searchIndex.flatMap(({ guide, position, titles, descriptions, steps }) => {
    let score = 0;
    let matched = steps[0];
    if (!normalized) score = guide.screenIds.includes(context?.screenId ?? '') ? 2 : 1;
    else {
      if (titles.includes(normalized)) score = 100;
      for (const step of steps) {
        const match = step.name === normalized ? 90 : step.aliases.includes(normalized) ? 85
          : includes(step.name) || step.aliases.some(includes) ? 65 : includes(step.description) ? 20 : 0;
        if (match > score) { score = match; matched = step; }
      }
      if (score < 60 && titles.some(includes)) { score = 60; matched = steps[0]; }
      if (score < 10 && descriptions.some(includes)) score = 10;
      // A human may type e.g. 「先月 終了日」. Never rank an AND match above a phrase match.
      if (!score && terms.length > 1) {
        const specific = steps.find(step => containsAll([...titles, step.name, ...step.aliases, step.description])
          && terms.some(term => [step.name, ...step.aliases].some(field => field.includes(term))));
        if (specific) { score = 5; matched = specific; }
        else {
          const match = steps.find(step => containsAll([...titles, step.name, ...step.aliases, step.description]));
          if (match) { score = 3; matched = match; }
        }
      }
    }
    return score ? [{ guide, stepId: matched.step.id, excerpt: matched.step.description, score, position }] : [];
  }).sort((a, b) => b.score - a.score || a.position - b.position).map(({ guide, stepId, excerpt, score }) => ({ guide, stepId, excerpt, score }));
}
export function resolveManualHash(hash: string): { guide: Guide; stepId: number } | undefined {
  const match = /^#([a-z][a-z0-9-]*)(?:\/([1-9][0-9]*))?$/.exec(hash);
  if (!match) return undefined;
  const guide = getGuide(match[1]);
  if (!guide) return undefined;
  const step = guide.steps.find(item => item.id === Number(match[2]));
  return { guide, stepId: step?.id ?? guide.steps[0].id };
}
