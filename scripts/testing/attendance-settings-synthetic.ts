// Keep the original synthetic entry point using the same domain implementation.
export {
  resolveAttendanceSetting as resolveSyntheticAttendanceSetting,
  type AttendanceSettingRequest as SyntheticSettingRequest,
  type AttendanceSettingResult as SyntheticSettingResult,
} from '../../src/features/attendance-v2/settings-resolution/resolveAttendanceSetting';
