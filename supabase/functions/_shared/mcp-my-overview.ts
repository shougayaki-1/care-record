import { z } from 'npm:zod@^4.3.6';
import { readAttendanceReview } from './attendance-review.ts';

export const myOverviewSelector = z.strictObject({
  organization_id: z.uuid(),
  day: z.iso.date().optional(),
  own_payroll_resource_id: z.uuid().optional(),
});
type Input = z.output<typeof myOverviewSelector>;
type RpcReply = { data: unknown; error: unknown };
type Rpc = (name: string, args?: Record<string, string>) => PromiseLike<RpcReply>;
export const myOverviewUri = 'ui://carerecord/my-overview-v1.html';

function safeOrigin(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password &&
      url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch { /* No link without a valid deployment setting. */ }
  return null;
}

export async function readMyOverview(input: Input, rpc: Rpc, appOrigin?: string) {
  // Membership establishes selection only; it is not proof of staff linkage,
  // current business rights or permission to release individual material.
  const origin = safeOrigin(appOrigin);
  const link = (path: string, query = '') => origin ? origin + path + query : null;
  const unavailable = (state: 'unverified' | 'unavailable') => ({
    state, day: input.day ?? null,
    message: state === 'unverified' ? '所属事業所を確認できませんでした。接続状態を確認してください。'
      : '選択できる事業所に含まれていません。所属事業所を選び直してください。',
    links: [], payroll: { state: 'not_checked' },
  });
  try {
    const { data, error } = await rpc('list_mcp_workspaces');
    const rows = z.array(z.object({ id: z.guid(), name: z.string() })).parse(data);
    const ids = new Set(rows.map(row => row.id.toLowerCase()));
    if (error || rows.length !== ids.size) return unavailable('unverified');
    if (!ids.has(input.organization_id.toLowerCase())) return unavailable('unavailable');
  } catch { return unavailable('unverified'); }

  const day = input.day ?? null;
  const month = day?.slice(0, 7);
  const monthQuery = month ? '?month=' + month : '';
  const dayQuery = day ? '?day=' + day : '';
  // These are display coordinates supported by current Web pages, not
  // authorization or proof of the period for the selected payroll material.
  const links = [
    { kind: 'schedule', label: '自分のシフト', state: 'web_only', url: link('/app/shifts/my', monthQuery) },
    { kind: 'records', label: '自分の記録履歴', state: 'web_only', url: link('/app/history') },
    { kind: 'attendance', label: '自分の勤務・休暇', state: 'web_only', url: link('/app/attendance-v2/me/work', dayQuery) },
    { kind: 'statements', label: '本人公開済みの給与明細', state: 'web_only', url: link('/app/attendance-v2/me/statements', monthQuery) },
    { kind: 'permit', label: '勤怠・給与データの照会許可', state: 'web_only', url: link('/app/attendance-v2/me/connector') },
  ] as const;
  // No discovery, enumeration, inference, or broad query of payroll. Call
  // the original exact permit reader ONLY for a user-selected concrete ID.
  let payroll: { state: 'not_requested' | 'unavailable' } | { state: 'available'; grossYen: number } = { state: 'not_requested' };
  if (input.own_payroll_resource_id) {
    const result = await readAttendanceReview({
      organization_id: input.organization_id, resource_id: input.own_payroll_resource_id, purpose: 'own-payroll',
    }, args => rpc('read_mcp_attendance_review', args));
    if (result.state === 'available' && 'grossYen' in result) payroll = { state: 'available', grossYen: result.grossYen };
    else payroll = { state: 'unavailable' };
  }
  return {
    state: 'links_available', day,
    message: '所属のみ確認済みです。各画面では選択した事業所へ切り替えてください。表示可否はCareRecordで確認されます。予定・勤務実績・休暇・記録・明細の件数や値は未取得です。',
    links, payroll,
    payroll_note: '選択した許可資料の控除前総額のみ。締め月・内訳・手取額・支給状況は未取得です。',
  };
}
