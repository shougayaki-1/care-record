import 'server-only';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../../identity/additional/additionalIdentityWeb';

export const authorityPath = '/app/attendance-v2/admin/permissions/authority';
export const actions = {
  delegate: '付与権限の委任', 'revoke-delegation': '委任の終了', issue: '利用権限の付与',
  'revoke-grant': '利用権限の取り消し', ratify: '付与済み権限の再承認',
  replace: '責任者の交代', 'end-responsible': '責任者の任期終了', recover: '責任者の復旧',
  exception: '本人による一次承認の例外設定', 'revoke-exception': '一次承認の例外解除',
} as const;
const operations: Readonly<Record<string, string>> = {
  'attendance-approve': '勤怠の承認', 'attendance-finalize': '勤怠の締め',
  'attendance-view-own': '本人の勤怠閲覧', 'attendance-view-detail': '個別の勤怠閲覧',
  'attendance-request-own-correction': '本人の勤怠訂正申請', 'payroll-finalize': '給与の確定',
  'payroll-simulate': '給与の試算', 'payroll-view-simulation': '試算結果の閲覧',
  'payroll-export-formal': '正式な給与出力', 'payroll-retrieve-output': '出力済み給与の取得',
  recalculate: '再計算',
};
const name = z.string().trim().min(1).max(120);
const version = z.int().positive().nullable();
const authority = z.strictObject({
  review: z.uuid(), decision: z.uuid(), action: z.enum(Object.keys(actions) as (keyof typeof actions)[]),
  operation: z.string().regex(/^[a-z][a-z0-9-]{0,95}$/).nullable(),
  recipient: name, employer: name, office: name, subject: name.nullable(), relation: z.enum(['own', 'other']).nullable(),
  binding: z.int().positive(), groupId: z.uuid().nullable(), contract: version, payroll: version,
  scopeFrom: z.iso.date(), scopeUntil: z.iso.date(), validFrom: z.iso.date(), validUntil: z.iso.date(),
  basis: version, prior: version, ratifies: version, reason: z.string().min(1).max(500),
  expires: z.iso.datetime({ offset: true }), password: z.boolean(),
}).refine(v => v.scopeFrom < v.scopeUntil && v.validFrom < v.validUntil
  && ((v.operation === null && v.relation === null && v.subject === null)
    || (v.operation !== null && v.relation !== null && v.subject !== null)));
export function parseAuthorityReviews(data: unknown) {
  const parsed = authority.array().max(20).safeParse(data);
  if (!parsed.success || new Set(parsed.data.map(r => r.decision)).size !== parsed.data.length) return null;
  return parsed.data.map(card => ({
    ...card, operationLabel: card.operation ? operations[card.operation] ?? card.operation : '雇用主の指定責任者',
  }));
}

export async function readAuthorityReviews() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const active = await readSelfAttendanceActiveWorkspace();
  if (!active) return null;
  const pin = pinWorkspace(active);
  const db = await createSessionClient();
  const { data, error } = await db.rpc('list_attendance_v2_authority_reviews', { p_org: active.organizationId });
  if (error) throw sanitizeDbError(error, 'attendance.authority');
  const items = parseAuthorityReviews(data);
  const current = await readSelfAttendanceActiveWorkspace();
  if (!items || !current || pinWorkspace(current) !== pin || !isAttendanceV2RuntimePermitted()) return null;
  return { pin, items };
}

export async function applyAuthorityReview(pin: string, decision: string, review: string, form: FormData) {
  return withSafeError('applyAttendanceAuthorityReview', async () => {
    const fresh = await readAuthorityReviews();
    if (!fresh || fresh.pin !== pin || !fresh.items.some(c => c.password && c.review === review && c.decision === decision)) return false;
    const passwords = form.getAll('password');
    const password = z.string().min(1).max(1024).safeParse(passwords[0]);
    if (passwords.length !== 1 || !password.success || form.getAll('confirm').length !== 1 || form.get('confirm') !== 'yes') return false;
    const active = await readSelfAttendanceActiveWorkspace();
    if (!active || pinWorkspace(active) !== pin || !isAttendanceV2RuntimePermitted()) return false;
    const proof = await issueAttendanceV2PrivilegeDecisionReauth(password.data, {
      organizationId: active.organizationId, decisionId: decision, reviewId: review,
    });
    const now = await readSelfAttendanceActiveWorkspace();
    if (!now || pinWorkspace(now) !== pin || !isAttendanceV2RuntimePermitted()) return false;
    const client = await createSessionClient();
    const result = await client.rpc('apply_attendance_v2_authority_review', {
      p_org: active.organizationId, p_review: review, p_decision: decision, p_proof: proof.token,
    });
    if (result.error) throw sanitizeDbError(result.error, 'attendance.privilege');
    return result.data === 'applied';
  }).catch(() => false);
}
