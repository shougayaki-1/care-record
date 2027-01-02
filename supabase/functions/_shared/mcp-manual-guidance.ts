import { manualHref, searchManual } from './manual/catalog.ts';
import { articleHash, searchManualArticles } from './manual/articles.ts';

/** Public editorial information only. No organization or user data is fetched. */
export function searchManualGuidance(query: string, appOrigin?: string, screenId?: string) {
  const uri = (path: string) => {
    try {
      const origin = new URL(appOrigin ?? '');
      if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null;
      return new URL(path, origin).href;
    } catch { return null; }
  };
  const hits = searchManual(query, { screenId });
  const articles = query.trim() ? searchManualArticles(query) : [];
  const guidance = hits.slice(0, 8).map(({ guide, stepId, excerpt }) => ({
    guide_id: guide.id, title: guide.title, audience: guide.audience, summary: guide.summary,
    step_id: stepId, excerpt, manual_url: uri(manualHref(guide.id, stepId)),
    steps: guide.steps.map(step => ({ title: step.title, description: step.description })),
    web_url: uri(guide.id === 'past' ? '/app/reports' : guide.id === 'mcp-approval-help' ? '/app/settings?tab=ai&feature=report-transition' : guide.id === 'work-payroll-setting-help' ? '/app/attendance-v2/settings' : manualHref(guide.id, stepId)),
    suggested_check: guide.id === 'mcp-approval-help' ? { tool: 'get_workspace_capabilities', purpose: 'record_review' } : guide.id === 'past' ? { tool: 'list_records', note: '対象事業所と実際に確認したい期間を明示して、許可範囲の記録のみ確認してください。' } : null,
  }));
  return {
    source: 'public-manual', current_state: 'unverified', match_status: hits.length || articles.length ? 'matched' : 'no_match',
    message: '公開手順です。事業所・権限・設定値・適用日・業務状態は取得していません。正規画面では対象事業所に切り替えて確認してください。必要に応じ既存の許可済み照会を使用してください。',
    manual_url: uri('/manual'), guides: guidance,
    articles: articles.slice(0, 5).map(article => ({ article_id: article.id, title: article.title, summary: article.subtitle, audience: article.audience, manual_url: uri('/manual' + articleHash(article.id)) })),
    has_more: hits.length > 8 || articles.length > 5,
  };
}
