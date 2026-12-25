import { beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  allow: vi.fn(), createClient: vi.fn(), rpc: vi.fn(), reviewProof: vi.fn(), applyProof: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: fake.allow }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: fake.createClient }));
vi.mock('@/utils/supabase/reauth', () => ({
  issueAttendanceV2OfficeSettingsGrantReviewReauth: fake.reviewProof,
  issueAttendanceV2PrivilegeDecisionReauth: fake.applyProof,
}));
import { applyAttendanceV2OfficeSettingsGrant, checkAttendanceV2OfficeSettingsAuthority, confirmAttendanceV2OfficeSettingsGrantReview,
  prepareAttendanceV2OfficeSettingsGrant } from '@/app/actions/attendanceV2OfficeSettingsAuthority';

const id = (n: number) => `21000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = { organizationId: id(1), officeId: id(2) };
const confirmation = { organizationId: id(1), caseId: id(3), reviewId: id(4), password: 'synthetic-only' };
const dateRange = { validFrom: '2026-12-23', validUntil: '2026-12-29' };
const ready = (stage: 'review' | 'apply') => ({
  status: 'ready', caseId: id(3), reviewId: id(4), stage, officeId: id(2),
  action: 'issue', permission: 'configure-office-settings', recipientLabel: '合成職員',
  scopeFrom: dateRange.validFrom, scopeUntil: dateRange.validUntil,
  ...dateRange, expiresAt: '2026-12-23T12:00:00Z', canReauthenticateWithPassword: true,
});
const response = (data: unknown) => ({ data, error: null });
beforeEach(() => {
  vi.resetAllMocks();
  fake.allow.mockReturnValue(true);
  fake.createClient.mockResolvedValue({ rpc: fake.rpc });
  fake.reviewProof.mockResolvedValue({ token: 'r'.repeat(43) });
  fake.applyProof.mockResolvedValue({ token: 'a'.repeat(43) });
});

it('starts no provider before formal Web runtime is enabled', async () => {
  fake.allow.mockReturnValue(false);
  await expect(confirmAttendanceV2OfficeSettingsGrantReview(confirmation)).resolves.toEqual({ status: 'denied' });
  await expect(checkAttendanceV2OfficeSettingsAuthority({ ...base, permission: 'read-office-settings' })).resolves.toBe(false);
  expect(fake.createClient).not.toHaveBeenCalled();
  expect(fake.reviewProof).not.toHaveBeenCalled();
});

it('submits one exact office scope and configure operation without any authority input', async () => {
  fake.rpc.mockResolvedValue(response({ status: 'prepared', caseId: id(3) }));
  const request = { ...base, action: 'issue', permission: 'configure-office-settings', ...dateRange,
    targetActorId: id(5), targetStaffId: id(6), reason: '合成レビュー' };
  await expect(prepareAttendanceV2OfficeSettingsGrant(request)).resolves.toEqual({ status: 'prepared', caseId: id(3) });
  expect(fake.rpc).toHaveBeenCalledWith('prepare_attendance_v2_office_settings_grant', expect.objectContaining({
    p_org_id: id(1), p_office_id: id(2), p_permission: 'configure-office-settings', p_replace_version: null,
  }));
  await expect(prepareAttendanceV2OfficeSettingsGrant({ ...request, reviewerId: id(9) })).resolves.toEqual({ status: 'denied' });
  expect(fake.rpc).toHaveBeenCalledTimes(1);
});

it('separates independent reviewer password proof from applying an authorized grant', async () => {
  fake.rpc.mockResolvedValueOnce(response(ready('review'))).mockResolvedValueOnce(response({ status: 'confirmed' }));
  await expect(confirmAttendanceV2OfficeSettingsGrantReview(confirmation)).resolves.toEqual({ status: 'confirmed' });
  expect(fake.reviewProof).toHaveBeenCalledWith('synthetic-only', { organizationId: id(1), decisionId: id(3), reviewId: id(4) });
  expect(fake.applyProof).not.toHaveBeenCalled();

  fake.rpc.mockResolvedValueOnce(response(ready('apply'))).mockRejectedValueOnce(new Error('lost response'));
  await expect(applyAttendanceV2OfficeSettingsGrant(confirmation)).resolves.toEqual({ status: 'unknown' });
  expect(fake.applyProof).toHaveBeenCalledTimes(1);
  expect(fake.rpc.mock.calls.filter(([name]) => name === 'apply_attendance_v2_office_settings_grant')).toHaveLength(1);
});

it('never dispatches an application when only a review or another case is authorized', async () => {
  fake.rpc.mockResolvedValueOnce(response(ready('review'))).mockResolvedValueOnce(response({ ...ready('apply'), caseId: id(9) }));
  await expect(applyAttendanceV2OfficeSettingsGrant(confirmation)).resolves.toEqual({ status: 'held' });
  await expect(applyAttendanceV2OfficeSettingsGrant(confirmation)).resolves.toEqual({ status: 'denied' });
  expect(fake.applyProof).not.toHaveBeenCalled();
});

it('keeps the explicit read check distinct from configure without fallback', async () => {
  fake.rpc.mockResolvedValueOnce(response(false)).mockResolvedValueOnce(response(true));
  await expect(checkAttendanceV2OfficeSettingsAuthority({ ...base, permission: 'configure-office-settings' })).resolves.toBe(false);
  await expect(checkAttendanceV2OfficeSettingsAuthority({ ...base, permission: 'read-office-settings' })).resolves.toBe(true);
  expect(fake.rpc.mock.calls.map(([, args]) => args.p_permission)).toEqual(['configure-office-settings', 'read-office-settings']);
});
