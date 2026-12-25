import { afterEach, expect, it, vi } from 'vitest';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { isAttendanceV2SetupRuntimePermitted } from './runtimeSwitch';

afterEach(() => vi.unstubAllEnvs());

it('does not open setup from an enabled business flag or an unspecified setup switch', () => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', undefined);
  expect(isAttendanceV2SetupRuntimePermitted()).toBe(false);
});

it('admits the explicit setup application switch without opening business', () => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'true');
  expect(isAttendanceV2RuntimePermitted()).toBe(false);
  expect(isAttendanceV2SetupRuntimePermitted()).toBe(true);
});

it.each(['false', '1', 'TRUE', ' true', ''])('rejects an unapproved setup switch value %s', value => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', value);
  expect(isAttendanceV2SetupRuntimePermitted()).toBe(false);
});
