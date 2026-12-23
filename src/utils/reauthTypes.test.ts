import { describe, expect, it } from 'vitest';
import { isAttendanceV2BoundReauthPurpose, safeReauthNext } from './reauthTypes';
describe('step-up return paths', () => {
  it.each(['//evil.example/app/profile', '/\\evil.example/app/settings', 'https://evil.example/app/profile', '/other', 'javascript:alert(1)'])('rejects %s', input => {
    expect(safeReauthNext(input)).toBe('/app/settings');
  });
  it('preserves only allowed same-origin pages and their resume parameters', () => {
    expect(safeReauthNext('/app/profile?stepup=1')).toBe('/app/profile?stepup=1');
    expect(safeReauthNext('/app/accounts?stepup=1&action=owner_add')).toBe('/app/accounts?stepup=1&action=owner_add');
    expect(safeReauthNext('/app/accounts/other')).toBe('/app/settings');
    expect(safeReauthNext('//evil.example/app/accounts')).toBe('/app/settings');
  });
  it('binds the MCP return path to one authorization and strips arbitrary parameters', () => {
    expect(safeReauthNext('/oauth/consent?authorization_id=request-123&next=https://evil.example'))
      .toBe('/oauth/consent?authorization_id=request-123&stepup=1');
    expect(safeReauthNext('/oauth/consent')).toBe('/app/settings');
    expect(safeReauthNext('/oauth/consent?authorization_id=bad%2Fid')).toBe('/app/settings');
  });
});

it('recognizes only attendance v2 scoped proof purposes', () => {
  expect(isAttendanceV2BoundReauthPurpose('attendance_v2_identity_setup_decision')).toBe(true);
  expect(isAttendanceV2BoundReauthPurpose('attendance_v2_privilege_decision')).toBe(true);
  expect(isAttendanceV2BoundReauthPurpose('attendance_v2_privilege_bootstrap_register')).toBe(true);
  expect(isAttendanceV2BoundReauthPurpose('attendance_v2_setup_mode_decision')).toBe(true);
  expect(isAttendanceV2BoundReauthPurpose('attendance_v2_office_settings_grant_review')).toBe(true);
  expect(isAttendanceV2BoundReauthPurpose('attendance_v2_office_source_selection_decision')).toBe(true);
  expect(isAttendanceV2BoundReauthPurpose('owner_add')).toBe(false);
  expect(isAttendanceV2BoundReauthPurpose('mcp_connection')).toBe(false);
});
