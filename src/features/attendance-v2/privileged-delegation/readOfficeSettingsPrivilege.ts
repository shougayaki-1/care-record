import 'server-only';

import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { privilegeId } from './privilegeScope';

// A preflight only. A future settings reader must authorize and fetch its
// allowlisted values atomically under its own exact binding; this boolean is
// not a setting receipt or a substitute for #286's separate MCP consent.
export async function readAttendanceV2OfficeSettingsPrivilege(organizationId: unknown): Promise<boolean> {
  if (!isAttendanceV2RuntimePermitted() || !privilegeId(organizationId)) return false;
  try {
    const session = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return false;
    const rpc = session.rpc.bind(session) as unknown as (
      fn: 'check_attendance_v2_office_settings_privilege', args: { p_org_id: string },
    ) => PromiseLike<{ data: unknown; error: unknown }>;
    const result = await rpc('check_attendance_v2_office_settings_privilege', { p_org_id: organizationId });
    return isAttendanceV2RuntimePermitted() && !result.error && result.data === true;
  } catch {
    return false;
  }
}
