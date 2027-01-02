// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { normalizeManualQuery } from './searchText.ts';

/** The same public titles power the handbook, search, and links. Articles aren't practice guides. */
export const manualArticles = [
  { id: 'proposal', title: '提案書サマリー', subtitle: '導入価値・対象者・業務全体像', audience: '全員', aliases: ['導入', '全体の流れ'] },
  { id: 'start', title: '利用開始・ログイン', subtitle: '招待承諾、参加、事業所切替', audience: '全員', aliases: [] },
  { id: 'common', title: '共通画面と基本操作', subtitle: '上部バー、通知、サイドバー、一覧', audience: '全員', aliases: ['上部メニュー', '通知の見方'] },
  { id: 'permissions', title: '権限と見え方の設計', subtitle: '全体・担当のみ・なしの実務差', audience: '管理者', aliases: [] },
  { id: 'clients', title: '利用者管理と担当割当', subtitle: '登録、担当、詳細設定、表示範囲', audience: '管理者', aliases: [] },
  { id: 'form-settings', title: '初期セットアップと記録フォーム設計', subtitle: '迷わない入力項目、必須、詳細入力', audience: '管理者', aliases: [] },
  { id: 'record', title: '日々の記録作成', subtitle: 'シフトから入力、日跨ぎ、必須チェック', audience: 'スタッフ', aliases: ['日報', '訪問記録'] },
  { id: 'ai-import', title: 'AI一括取込とペーパーレス化', subtitle: '紙/PDFから候補作成、レビュー、警告確認', audience: '管理者', aliases: [] },
  { id: 'internal-work', title: '内勤記録と労務集計', subtitle: '訪問外業務の時間記録', audience: 'スタッフ', aliases: ['内勤', '訪問以外'] },
  { id: 'shifts', title: 'シフト作成とカレンダー展開', subtitle: 'ひな形、月次展開、上書き保護、同期', audience: '管理者・スタッフ', aliases: ['予定表', 'シフト表'] },
  { id: 'reports', title: '提供記録一覧と帳票出力', subtitle: '承認、差戻し、PDF一括生成', audience: '管理者', aliases: ['過去の提供記録'] },
  { id: 'statistics', title: '月末の予実確認', subtitle: '差異、担当不一致、実績漏れを潰す', audience: '管理者', aliases: ['予実', '予定と実績'] },
  { id: 'attendance', title: 'マイ勤怠・勤怠管理・給与管理', subtitle: '日別実績、月締め、給与条件、明細', audience: '全員', aliases: ['勤怠', '勤務実績', '給与明細', '勤務実績の確認', '給与確定', '月締め', '休暇', '勤怠・給与設定'] },
  { id: 'staff', title: '職員・アカウント管理：職員', subtitle: '名簿、職種、在籍、勤務・給与条件', audience: '管理者', aliases: ['スタッフ管理', 'スタッフ名簿', '職員管理', '職員詳細'] },
  { id: 'accounts', title: '職員・アカウント管理：アカウント・ロール', subtitle: '招待、ロール割当、担当範囲', audience: 'オーナー', aliases: ['アカウント管理', 'アカウント・権限管理', 'ロール・権限'] },
  { id: 'settings', title: 'Google連携・AI連携・帳票セットアップ', subtitle: 'Drive、Calendar、AI機能、テンプレート、同期修復', audience: 'オーナー', aliases: ['Google連携と帳票セットアップ', 'AI連携', '接続済みAIアプリ', '勤怠・給与データの照会許可'] },
  { id: 'logs-backup', title: '監査ログ・バックアップ', subtitle: '操作証跡、CSV、保全確認', audience: '管理者', aliases: [] },
  { id: 'security', title: 'セキュリティと監査対応', subtitle: '3省2ガイドライン、ログ、保持、削除', audience: '管理者', aliases: [] },
  { id: 'troubleshooting', title: '同期エラーと困ったとき', subtitle: 'Google同期、保存不可、帳票不一致', audience: '全員', aliases: ['困った', '同期エラー'] },
  { id: 'glossary', title: '用語集', subtitle: 'CareRecord の主要用語', audience: '全員', aliases: ['言葉の意味', '用語'] },
] as const;

/** Index is a separate location; it never resolves to a proposal or a chapter. */
export const articleIndexHash = '#article-index';

export type ManualArticle = typeof manualArticles[number];
export type ManualId = ManualArticle['id'];

export function articleHash(id: ManualId): string {
  return `#article-${id}`;
}

export function articleFromHash(hash: string): ManualArticle | undefined {
  return manualArticles.find(article => articleHash(article.id) === hash);
}

/** No reading of article bodies, screen contents, or saved search history. */
const index = manualArticles.map(article => ({
  article,
  title: normalizeManualQuery(article.title),
  aliases: article.aliases.map(normalizeManualQuery),
  subtitle: normalizeManualQuery(article.subtitle),
}));

export function searchManualArticles(query: string, audience = ''): ManualArticle[] {
  const terms = query.trim().split(/\s+/u).map(normalizeManualQuery).filter(Boolean);
  const whole = normalizeManualQuery(query);
  if (!whole && !audience) return [];
  return index.flatMap(({ article, title, aliases, subtitle }, position) => {
    if (audience && article.audience !== '全員' && !article.audience.split('・').includes(audience)) return [];
    if (!whole) return [{ article, score: 1, position }];
    const score = title === whole ? 6 : aliases.includes(whole) ? 5 : title.includes(whole) ? 4
      : aliases.some(alias => alias.includes(whole)) ? 3 : subtitle.includes(whole) ? 2
      : terms.length > 1 && terms.every(term => [title, subtitle, ...aliases].some(text => text.includes(term))) ? 1 : 0;
    return score ? [{ article, score, position }] : [];
  }).sort((a, b) => b.score - a.score || a.position - b.position).map(hit => hit.article);
}
