import { z } from 'npm:zod@^4.3.6';

export const alertPreferenceSchema = z.strictObject({
  enabled: z.boolean(), frequency: z.enum(['daily', 'weekly']),
  pending_reports: z.boolean(), unassigned_shifts: z.boolean(),
});
export const businessAlertReviewInput = z.strictObject({
  organization_id: z.uuid(),
  desired: alertPreferenceSchema,
});
type Input = z.output<typeof businessAlertReviewInput>;
// A fresh read of the existing own-subscription RPC; no mutation or delivery operation.
export async function reviewBusinessAlertPreference(
  input: Input,
  appOrigin: string | null,
  read: (organizationId: string) => PromiseLike<{ data: unknown; error: unknown }>,
) {
  const { organization_id, desired } = businessAlertReviewInput.parse(input);
  const base = {
    organization_id, saved: false, dispatched: false,
    delivery_state: 'unverified',
    settings_url: appOrigin ? `${appOrigin}/app/profile` : null,
    next_step: 'CareRecordで指定事業所に切り替え、プロフィールの業務通知から本人が現在の権限・対象を確認して保存または停止してください。',
  } as const;
  const held = (reason: string) => ({ ...base, state: 'held' as const, reason });
  if (desired.enabled && !desired.pending_reports && !desired.unassigned_shifts) return held('有効にする通知種別を選択してください。');
  try {
    const result = await read(organization_id);
    const current = alertPreferenceSchema.safeParse(result.data);
    if (result.error || !current.success) return held('本人の現在の通知設定を確認できませんでした。');
    const fields = ['enabled', 'frequency', 'pending_reports', 'unassigned_shifts'] as const;
    const changes = fields.filter(field => current.data[field] !== desired[field])
      .map(field => ({ field, before: current.data[field], after: desired[field] }));
    return { ...base, state: 'draft_only' as const, current: current.data, desired, changes,
      candidate: { organization_id, current: current.data, desired },
      copy_json: JSON.stringify({ organization_id, current: current.data, desired }),
      message: 'これは保存しない比較案です。設定状態は実配信の成功、受信権限、定期AI点検への同意を保証しません。既存の通知は本人の選択した種別・頻度に限ります。単純な変更・停止はプロフィールの設定で直接行えます。複数条件の比較が必要な場合は「AIの通知設定候補を確認」に copy_json の内容を貼り付けて差分を反映し、本人が通常保存します。保存後は get_business_alert_status で同じ本人の現在設定を再確認できます。自動的な有効化・配信・再送は行いません。' };
  } catch {
    return held('本人の現在の通知設定を確認できませんでした。');
  }
}
