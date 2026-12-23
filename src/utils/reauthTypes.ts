export const ATTENDANCE_V2_ONBOARDING_REAUTH_PURPOSES = [
  'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
  'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register',
] as const;
export type AttendanceV2OnboardingReauthPurpose = (typeof ATTENDANCE_V2_ONBOARDING_REAUTH_PURPOSES)[number];

export function isAttendanceV2OnboardingReauthPurpose(purpose: unknown): purpose is AttendanceV2OnboardingReauthPurpose {
  return typeof purpose === 'string' && (ATTENDANCE_V2_ONBOARDING_REAUTH_PURPOSES as readonly string[]).includes(purpose);
}

export const REAUTH_PURPOSES = [
  'owner_transfer', 'owner_add', 'organization_delete', 'external_secret_change',
  'account_password_change', 'account_email_change', 'account_delete', 'account_password_reset',
  'mcp_connection', 'attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision', ...ATTENDANCE_V2_ONBOARDING_REAUTH_PURPOSES,
  'attendance_v2_setup_mode_decision',
  'attendance_v2_office_settings_grant_review', 'attendance_v2_office_source_selection_decision',
  'attendance_v2_formal_mode_decision', 'attendance_v2_ordinary_payroll_setup_decision',
] as const;
export type ReauthPurpose = (typeof REAUTH_PURPOSES)[number];
export function isAttendanceV2BoundReauthPurpose(purpose: unknown): purpose is
  'attendance_v2_identity_setup_decision' | 'attendance_v2_privilege_decision' | AttendanceV2OnboardingReauthPurpose | 'attendance_v2_setup_mode_decision'
  | 'attendance_v2_office_settings_grant_review' | 'attendance_v2_office_source_selection_decision' | 'attendance_v2_formal_mode_decision'
  | 'attendance_v2_ordinary_payroll_setup_decision' {
  return purpose === 'attendance_v2_identity_setup_decision' || purpose === 'attendance_v2_privilege_decision'
    || isAttendanceV2OnboardingReauthPurpose(purpose) || purpose === 'attendance_v2_setup_mode_decision'
    || purpose === 'attendance_v2_office_settings_grant_review' || purpose === 'attendance_v2_office_source_selection_decision'
    || purpose === 'attendance_v2_formal_mode_decision' || purpose === 'attendance_v2_ordinary_payroll_setup_decision';
}

export type SsoProvider = 'google' | 'azure';
export type ReauthMethod = 'password' | SsoProvider;

export function safeReauthNext(value: string): string {
  // Only these pages can resume sensitive operations. Backslashes and arbitrary
  // origins/paths never reach NextResponse.redirect.
  try {
    const url = new URL(value, 'https://care-record.invalid');
    if (url.origin !== 'https://care-record.invalid' || value.includes('\\')) return '/app/settings';
    if (url.pathname === '/oauth/consent') {
      const id = url.searchParams.get('authorization_id');
      if (!id || !/^[a-zA-Z0-9_-]{1,512}$/.test(id)) return '/app/settings';
      return `/oauth/consent?authorization_id=${encodeURIComponent(id)}&stepup=1`;
    }
    if (!['/app/settings', '/app/profile', '/app/accounts'].includes(url.pathname)) return '/app/settings';
    return url.pathname + url.search;
  } catch { return '/app/settings'; }
}
