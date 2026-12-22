import 'server-only';

/** Supplemental process kill switch. True does not enable any office or grant. */
export function isAttendanceV2RuntimePermitted(): boolean {
  return process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED === 'true';
}
