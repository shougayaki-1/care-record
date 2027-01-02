import { z } from 'npm:zod@^4.3.6';

const id = z.uuid().transform(value => value.toLowerCase());
const cost = z.number().int().min(0).max(100000).nullable();
const assignment = z.strictObject({ staff_id: id, default_travel_cost_yen: cost });
const edit = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('add'), staff_id: id, default_travel_cost_yen: cost }),
  z.strictObject({ operation: z.literal('remove'), staff_id: id }),
  z.strictObject({ operation: z.literal('change_cost'), staff_id: id, default_travel_cost_yen: cost }),
]);

// The supplied snapshot is advisory, never a trusted DB baseline or save payload.
export const clientAssignmentReviewInput = z.strictObject({
  organization_id: id, client_id: id,
  snapshot: z.strictObject({
    completeness: z.enum(['complete_claimed', 'partial', 'unknown']),
    assignments: z.array(assignment).max(200),
  }),
  changes: z.array(edit).min(1).max(200),
});

type AssignmentInput = z.output<typeof clientAssignmentReviewInput>;
export function reviewClientAssignments(input: AssignmentInput, appOrigin: string | null) {
  const { client_id, organization_id, snapshot, changes } = clientAssignmentReviewInput.parse(input);
  const base = {
    organization_id, client_id,
    authorization: 'web_recheck_required',
    snapshot_source: 'user_supplied_not_verified',
    saved: false,
    web_url: appOrigin ? `${appOrigin}/app/clients/${client_id}` : null,
    next_step: 'CareRecordで指定事業所に切り替え、対象利用者の担当スタッフ設定を開いて最新の全担当・交通費を確認してください。',
  } as const;
  const held = (reason: string) => ({ ...base, state: 'held' as const, reason });
  if (snapshot.completeness !== 'complete_claimed') return held('全担当がそろっていないため、変更差分を作れません。');
  const current = new Map(snapshot.assignments.map(row => [row.staff_id, row.default_travel_cost_yen]));
  if (current.size !== snapshot.assignments.length) return held('同じ職員が複数行あります。対象を確認してください。');
  if (new Set(changes.map(row => row.staff_id)).size !== changes.length) return held('同じ職員に複数の変更が指定されています。');
  const diff = [];
  for (const change of changes) {
    const exists = current.has(change.staff_id);
    if (change.operation === 'add' ? exists : !exists) return held('追加・除外・変更の対象と現在の担当集合が一致しません。');
    const before = exists ? { default_travel_cost_yen: current.get(change.staff_id)! } : null;
    const after = change.operation === 'remove' ? null : { default_travel_cost_yen: change.default_travel_cost_yen };
    if (before && after && before.default_travel_cost_yen === after.default_travel_cost_yen) continue;
    diff.push({ staff_id: change.staff_id, operation: change.operation, before, after });
  }
  const finalCount = current.size + diff.filter(row => row.operation === 'add').length - diff.filter(row => row.operation === 'remove').length;
  if (finalCount > 200) return held('担当数の上限を超える候補です。');
  return {
    ...base, state: 'draft_only' as const, changes: diff,
    unchanged_count_in_supplied_snapshot: current.size - diff.filter(row => row.before !== null).length,
    message: '提示された情報だけの差分です。現在の担当・在籍・権限・未取得行は未確認です。画面の全件確認後に本人が編集・保存してください。通常交通費の未設定(null)と0円を区別し、当日の実績や給与は変更しません。',
  };
}

// Only returns a Web destination; does not read, infer or grant permission.
export const roleReviewInput = z.strictObject({
  organization_id: id,
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('role'), role_id: id }),
    z.strictObject({ kind: z.literal('account'), account_id: id }),
  ]),
});

export function roleReviewGuidance(input: z.output<typeof roleReviewInput>, appOrigin: string | null) {
  const { organization_id, target } = roleReviewInput.parse(input);
  const path = target.kind === 'role' ? '/app/settings/roles' : '/app/accounts';
  return {
    organization_id, target, state: 'web_review_required', authorization: 'web_recheck_required',
    saved: false, current_permissions: 'unverified',
    web_url: appOrigin ? `${appOrigin}${path}` : null,
    next_step: 'CareRecordで指定事業所に切り替え、対象のロールまたはアカウントを確認してください。ロール定義とアカウントへの付与は別の操作です。既存の権限・在籍・本人紐付けを確認し、正規画面で本人が明示変更してください。',
  } as const;
}
