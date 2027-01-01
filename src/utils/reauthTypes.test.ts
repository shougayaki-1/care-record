import { describe, expect, it } from 'vitest';
import { REAUTH_PURPOSES, safeReauthNext } from './reauthTypes';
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

it('keeps browser and OAuth verification purposes separate from retired approval workflows', () => {
  expect(REAUTH_PURPOSES).toContain('owner_add');
  expect(REAUTH_PURPOSES).toContain('mcp_connection');
  expect(REAUTH_PURPOSES.some(purpose => purpose.startsWith('attendance_v2_'))).toBe(false);
});
