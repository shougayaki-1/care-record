import 'server-only';
import { ExpectedActionError, sanitizeDbError, sanitizeExternalError } from '@/utils/errors';

import { createHash, randomBytes } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from './auth';
import { serviceRoleForServerSessions } from './serviceRole';
import { REAUTH_GRANT_TTL_MINUTES } from '@/utils/authConstants';
import type { Database } from '@/types/database.generated';
import { isAttendanceV2BoundReauthPurpose, isAttendanceV2OnboardingReauthPurpose, REAUTH_PURPOSES, type AttendanceV2OnboardingReauthPurpose, type ReauthPurpose } from '@/utils/reauthTypes';
export { REAUTH_PURPOSES, type ReauthPurpose } from '@/utils/reauthTypes';
import { isLoginRateLimited, recordLoginAttempt } from './loginAttempts';

const supabaseAdmin = serviceRoleForServerSessions();

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

type DecisionScope = Readonly<{ organizationId: string; decisionId: string }>;
type IdentityDecisionScope = DecisionScope & Readonly<{ modeVersion: number }>;
type PrivilegeDecisionScope = DecisionScope & Readonly<{ reviewId: string }>;
type ModeReviewDecisionScope = IdentityDecisionScope & PrivilegeDecisionScope;
type BoundScope =
  | Readonly<{ purpose: 'attendance_v2_identity_setup_decision'; scope: IdentityDecisionScope }>
  | Readonly<{ purpose: 'attendance_v2_privilege_decision' | AttendanceV2OnboardingReauthPurpose | 'attendance_v2_setup_mode_decision'
    | 'attendance_v2_office_settings_grant_review' | 'attendance_v2_office_source_selection_decision'; scope: PrivilegeDecisionScope }>
  | Readonly<{ purpose: 'attendance_v2_formal_mode_decision' | 'attendance_v2_ordinary_payroll_setup_decision'; scope: ModeReviewDecisionScope }>;

function scopeId(input: unknown): boolean {
  return typeof input === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(input);
}

function scopedColumns(binding: BoundScope) {
  const { scope } = binding;
  if (!scope || !scopeId(scope.organizationId) || !scopeId(scope.decisionId)) return null;
  const shared = { attendance_v2_organization_id: scope.organizationId, attendance_v2_decision_id: scope.decisionId };
  if (binding.purpose === 'attendance_v2_identity_setup_decision') {
    const version = binding.scope.modeVersion;
    if (!Number.isSafeInteger(version) || version <= 0) return null;
    return { ...shared, attendance_v2_mode_version: version, attendance_v2_review_id: null };
  }
  if (binding.purpose === 'attendance_v2_formal_mode_decision' || binding.purpose === 'attendance_v2_ordinary_payroll_setup_decision') {
    const { modeVersion, reviewId } = binding.scope;
    if (!Number.isSafeInteger(modeVersion) || modeVersion <= 0 || !scopeId(reviewId)) return null;
    return { ...shared, attendance_v2_mode_version: modeVersion, attendance_v2_review_id: reviewId };
  }
  if (!scopeId(binding.scope.reviewId)) return null;
  return { ...shared, attendance_v2_mode_version: null, attendance_v2_review_id: binding.scope.reviewId };
}

/**
 * 再認証グラントのトークンを実際に発行する共通部分。
 * パスワードでの本人確認(issueReauthGrant)とOAuth step-up確認(stepupReauth.ts)の
 * どちらから呼ばれても、発行されるトークンの形と consumeReauthGrant 側の検証は同一。
 */
export async function issueGrantToken(
  purpose: ReauthPurpose,
  userId: string,
  authSessionId: string,
): Promise<{ token: string; expiresAt: string }> {
  if (!REAUTH_PURPOSES.includes(purpose) || isAttendanceV2BoundReauthPurpose(purpose)) {
    throw new ExpectedActionError('VALIDATION_ERROR', '再認証情報が不正です');
  }
  return writeGrantToken(purpose, userId, authSessionId);
}

async function writeGrantToken(
  purpose: ReauthPurpose,
  userId: string,
  authSessionId: string,
  scope?: NonNullable<ReturnType<typeof scopedColumns>>,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + REAUTH_GRANT_TTL_MINUTES * 60 * 1000).toISOString();
  const { error: insertError } = await supabaseAdmin.from('reauth_grants').insert({
    token_hash: hashToken(token),
    user_id: userId,
    auth_session_id: authSessionId,
    purpose,
    expires_at: expiresAt,
    ...scope,
  });
  if (insertError) throw sanitizeDbError(insertError, 'reauth.issueGrant');
  return { token, expiresAt };
}

export async function issueReauthGrant(
  purpose: ReauthPurpose,
  password: string,
): Promise<{ token: string; expiresAt: string }> {
  if (!REAUTH_PURPOSES.includes(purpose) || purpose === 'account_password_reset'
      || isAttendanceV2BoundReauthPurpose(purpose) || !password) {
    throw new ExpectedActionError('VALIDATION_ERROR', '再認証情報が不正です');
  }
  const user = await verifyCurrentPassword(password);
  return issueGrantToken(purpose, user.id, user.sessionId);
}

/** Internal only. Its caller must freshly authorize the same fixed DB decision. */
async function issueAttendanceV2BoundPasswordProof(password: string, binding: BoundScope) {
  const scope = scopedColumns(binding);
  if (!scope || !password || password.length > 1024) {
    throw new ExpectedActionError('VALIDATION_ERROR', '再認証情報が不正です');
  }
  const user = await verifyCurrentPassword(password);
  return writeGrantToken(binding.purpose, user.id, user.sessionId, scope);
}

export async function issueAttendanceV2IdentitySetupDecisionReauth(password: string, scope: IdentityDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_identity_setup_decision', scope });
}

export async function issueAttendanceV2PrivilegeDecisionReauth(password: string, scope: PrivilegeDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_privilege_decision', scope });
}

/** Internal for independently authorized, one-case onboarding stages only. */
export async function issueAttendanceV2OnboardingDecisionReauth(
  purpose: AttendanceV2OnboardingReauthPurpose, password: string, scope: PrivilegeDecisionScope,
) {
  if (!isAttendanceV2OnboardingReauthPurpose(purpose)) throw new ExpectedActionError('VALIDATION_ERROR', '再認証情報が不正です');
  return issueAttendanceV2BoundPasswordProof(password, { purpose, scope });
}

/** Internal for an independently reviewed off/setup-only transition only. */
export async function issueAttendanceV2SetupModeDecisionReauth(password: string, scope: PrivilegeDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_setup_mode_decision', scope });
}

/** Internal: a different lawful human reviews the exact office grant decision. */
export async function issueAttendanceV2OfficeSettingsGrantReviewReauth(password: string, scope: PrivilegeDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_office_settings_grant_review', scope });
}

/** Internal: only for a separate reviewed non-personal office source revision. */
export async function issueAttendanceV2OfficeSourceSelectionDecisionReauth(password: string, scope: PrivilegeDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_office_source_selection_decision', scope });
}

/** Internal: only a freshly authorized, exact formal transition stage. */
export async function issueAttendanceV2FormalModeDecisionReauth(password: string, scope: ModeReviewDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_formal_mode_decision', scope });
}

/** Internal: independently authorized exact ordinary payroll setting stage. */
export async function issueAttendanceV2OrdinaryPayrollSetupDecisionReauth(password: string, scope: ModeReviewDecisionScope) {
  return issueAttendanceV2BoundPasswordProof(password, { purpose: 'attendance_v2_ordinary_payroll_setup_decision', scope });
}

async function verifyCurrentPassword(password: string) {
  const user = await getAuthedUser();
  if (!user.email) throw new ExpectedActionError('REAUTH_REQUIRED', 'メールアドレスを確認できません');
  if (await isLoginRateLimited(user.email)) throw new ExpectedActionError('RATE_LIMITED', '再認証の試行回数を超えました。約15分後にお試しください');

  // Cookieを書き換えない一時クライアントで現在のpasswordを検証する。
  const verifier = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } },
  );
  const { data, error } = await verifier.auth.signInWithPassword({ email: user.email, password });
  // This temporary session must not globally revoke the real browser session.
  if (data.session) await verifier.auth.signOut({ scope: 'local' }).catch(() => undefined);
  if (error && error.code !== 'invalid_credentials') throw sanitizeExternalError(error, 'reauth.verifyPassword');
  if (error || data.user?.id !== user.id) {
    await recordLoginAttempt(user.email, 'failure');
    throw new ExpectedActionError('VALIDATION_ERROR', '再認証に失敗しました');
  }

  return user;
}

export async function consumeReauthGrant(purpose: ReauthPurpose, token: string): Promise<{ userId: string }> {
  if (!token || isAttendanceV2BoundReauthPurpose(purpose)) throw new ExpectedActionError('REAUTH_REQUIRED', 'この操作には再認証が必要です');
  const user = await getAuthedUser();
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('reauth_grants')
    .update({ used_at: now })
    .eq('token_hash', hashToken(token))
    .eq('user_id', user.id)
    .eq('auth_session_id', user.sessionId)
    .eq('purpose', purpose)
    .is('used_at', null)
    .gt('expires_at', now)
    .select('user_id')
    .maybeSingle();
  if (error) throw sanitizeDbError(error, 'reauth.consumeGrant');
  if (!data) throw new ExpectedActionError('REAUTH_REQUIRED', '再認証証明が無効または使用済みです');
  return { userId: data.user_id as string };
}
