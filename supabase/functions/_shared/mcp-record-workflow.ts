// Navigation and receipt guidance only. Authorization, validation and saves
// remain in the existing Web actions and MCP RPCs.
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
function origin(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : null;
  } catch { return null; }
}

const workspaceNote = 'CareRecordで選択した事業所が対象の事業所であることを確認してください。Webの認可・保存条件に従います。';

export function recordEntryGuidance(appOrigin: string | undefined) {
  const base = origin(appOrigin);
  return {
    web_url: base ? base + '/app/record' : null,
    message: 'このフォームは資料取込用の既定項目であり、利用者固有の正式記録フォームではありません。新規作成・下書き・正式提出はCareRecordの記録作成から行ってください。' + workspaceNote,
  };
}

export function recordWorkflowGuidance(data: unknown, recordId: string, appOrigin: string | undefined) {
  const record = object(data);
  if (!record || !uuid(record.id) || record.id.toLowerCase() !== recordId.toLowerCase() || !uuid(record.client_id)) return null;
  const base = origin(appOrigin);
  const web_url = base ? base + '/app/record/' + record.client_id + '?reportId=' + record.id : null;
  const options = {
    draft: { next: 'edit_or_submit_draft', message: '下書きです。最新の原本ID・版と利用者別フォームを確認し、prepare_record_prefill で入力候補を作成できます（または既存の get_record_edit_template から変更案）。CareRecordで本人が候補を反映・保存・正式提出してください。' },
    pending: { next: 'web_review_or_edit', message: '承認待ちです。最新の原本ID・版と利用者別フォームを確認して prepare_record_prefill で修正候補を作成できる場合があります。CareRecordで本人が修正資格を確認し、候補反映・変更保存を行ってください。' },
    remanded: { next: 'web_correct_and_resubmit', message: '差戻し済みです。CareRecordで差戻し理由を確認した後、最新の原本ID・版と利用者別フォームを確認して prepare_record_prefill で修正候補を作成できる場合があります。本人がCareRecordで候補を反映し、確認して再提出してください。MCPだけで正式保存・再提出は行いません。' },
    approved: { next: 'propose_correction', message: '承認済みです。変更案を作成する場合は get_record_edit_template で最新の版と項目を取得してください。本人確認後も訂正案の保存であり原本は変更されません。' },
  } as const;
  const state = record.status;
  const guidance = typeof state === 'string' && Object.hasOwn(options, state) ? options[state as keyof typeof options] :
    { next: 'web_check_status', message: '記録の状態をCareRecordで確認してください。MCPで編集可能とは判断できません。' };
  return { ...guidance, web_url, message: guidance.message + workspaceNote };
}

export function editProposalReviewUrl(data: unknown, appOrigin: string | undefined) {
  const base = origin(appOrigin), proposal = object(data);
  return base && proposal?.status === 'confirmation_required' && uuid(proposal.proposal_id) ?
    base + '/app/mcp-record-edit/' + proposal.proposal_id : null;
}

export function editReceiptGuidance(data: unknown) {
  const receipt = object(data);
  switch (receipt?.status) {
    case 'confirmation_required': return '本人確認待ちです。記録はまだ変更されていません。';
    case 'expired': return '変更案の期限が切れました。対象を再取得してから必要な案を作成してください。';
    case 'changed': return '変更前の記録が変わりました。対象を再取得してから必要な案を作成してください。';
    case 'updated': return '下書きの保存結果です。正式提出されたことを意味しません。CareRecordで内容を確認して提出してください。';
    case 'correction_proposed': return '訂正案の保存結果です。承認済み原本の修正完了ではありません。';
    default: return '結果を確認できません。変更案や記録の状態を確認してから次の操作に進んでください。自動で再作成しないでください。';
  }
}
