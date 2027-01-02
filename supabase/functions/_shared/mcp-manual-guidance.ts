import { guides, manualHref, searchManual } from './manual/catalog.ts';
import { articleHash, searchManualArticles } from './manual/articles.ts';

function isPublicManualScreen(screenId: string): boolean {
  return Boolean(screenId && guides.some(guide => guide.screenIds.includes(screenId)));
}

const businessEntrances: Record<string, readonly { label: string; path: string }[]> = {
  past: [{ label: '提供記録一覧', path: '/app/reports' }],
  'mcp-approval-help': [
    { label: '本人の接続済みAIアプリ', path: '/app/ai-connections' },
    { label: '事業所のAI記録参照設定', path: '/app/settings?tab=ai&feature=record-read' },
    { label: '事業所のAI記録承認・差戻し設定', path: '/app/settings?tab=ai&feature=report-transition' },
    { label: '未承認・差戻しの提供記録を確認', path: '/app/reports?status=unapproved' },
  ],
  'client-assignment-help': [{ label: '利用者管理から対象の担当スタッフ設定を開く', path: '/app/clients' }],
  'account-role-help': [
    { label: 'アカウント管理から対象の権限を変更', path: '/app/accounts' },
    { label: 'ロール詳細で権限内容を確認（権限がある場合）', path: '/app/settings/roles' },
  ],
  'business-alert-help': [{ label: '本人の業務通知設定', path: '/app/profile' }],
  'payroll-release-help': [
    { label: '給与管理から職員と期間を選択', path: '/app/attendance-v2/payroll' },
    { label: '勤怠・給与データの照会許可', path: '/app/attendance-v2/me/connector' },
  ],
  'work-payroll-setting-help': [
    { label: '事業所の勤怠・給与運用', path: '/app/attendance-v2/settings' },
    { label: '正式な勤務規則', path: '/app/attendance-v2/settings/work' },
    { label: '休日・休暇・上限', path: '/app/attendance-v2/settings/work?settingsPane=individual' },
    { label: '給与条件', path: '/app/attendance-v2/settings/payroll' },
    { label: '職員一覧・職員詳細を開く', path: '/app/staff' },
  ],
};

/** Public editorial information only. No organization or user data is fetched. */
export function searchManualGuidance(input: string, appOrigin?: string) {
  const term = input.trim();
  // One required public search value: exact published screen IDs select screen
  // suggestions; all other terms use the existing explicit article search.
  const screenId = isPublicManualScreen(term) ? term : undefined;
  const query = screenId ? '' : term;
  const uri = (path: string) => {
    try {
      const origin = new URL(appOrigin ?? '');
      if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null;
      return new URL(path, origin).href;
    } catch { return null; }
  };
  const hits = searchManual(query, { screenId }).filter(({ guide }) => query.trim() || guide.screenIds.includes(screenId ?? ''));
  const articles = query.trim() ? searchManualArticles(query) : [];
  const suggestedChecks: Record<string, { tool: string; purpose?: string; note?: string }> = {
    'mcp-approval-help': { tool: 'get_workspace_capabilities', purpose: 'record_review' },
    past: { tool: 'list_records', note: '対象事業所と実際に確認したい期間を明示して、許可範囲の記録のみ確認してください。' },
    'client-assignment-help': { tool: 'prepare_client_assignments', note: '比較が必要な場合のみ、本人がWebで確認した対象の現在値を明示して候補を作成します。現在値はMCPから直接取得できません。' },
    'account-role-help': { tool: 'prepare_role_update', note: '対象アカウント・現在ロール・増減する通常ロールを本人が確認した場合だけ候補を作成します。' },
    'business-alert-help': { tool: 'get_business_alert_status', note: '本人の現在設定だけを確認できます。単純な変更・停止はWebで行い、必要なら prepare_business_alert_preferences の候補を比較します。' },
    'payroll-release-help': { tool: 'prepare_payroll_operation', note: '対象職員・契約・給与期間を固定し、別途許可された状況に限り release を準備します。正式公開はWebです。' },
  };
  const guidance = hits.slice(0, 8).map(({ guide, stepId, excerpt }) => ({
    guide_id: guide.id, title: guide.title, audience: guide.audience, summary: guide.summary,
    step_id: stepId, excerpt, manual_url: uri(manualHref(guide.id, stepId)),
    steps: guide.steps.map(step => ({ title: step.title, description: step.description })),
    web_links: (businessEntrances[guide.id] ?? []).map(({ label, path }) => ({ label, url: uri(path) })),
    suggested_check: suggestedChecks[guide.id] ?? null,
  }));
  return {
    source: 'public-manual', current_state: 'unverified', match_status: hits.length || articles.length ? 'matched' : 'no_match',
    message: '公開手順です。事業所・権限・設定値・適用日・業務状態は取得していません。正規画面では対象事業所に切り替えて確認してください。必要に応じ既存の許可済み照会を使用してください。',
    manual_url: uri('/manual'), guides: guidance,
    articles: articles.slice(0, 5).map(article => ({ article_id: article.id, title: article.title, summary: article.subtitle, audience: article.audience, manual_url: uri('/manual' + articleHash(article.id)) })),
    has_more: hits.length > 8 || articles.length > 5,
  };
}
