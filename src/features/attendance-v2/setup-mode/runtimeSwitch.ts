import 'server-only';

/** Setup control is separately enabled; do not fall back to the business V2 switch. */
export function isAttendanceV2SetupRuntimePermitted(): boolean {
  return process.env.CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED === 'true';
}
