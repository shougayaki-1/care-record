import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';

const jstMonth = z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/);
const request = z.strictObject({ office: z.uuid(), staff: z.uuid(), month: jstMonth });
const pickerRequest = z.strictObject({ target: z.string().length(73), month: jstMonth });
const pickerTarget = z.strictObject({
  organizationId: z.uuid(), staffId: z.uuid(),
  organizationLabel: z.string().trim().min(1).max(300),
  staffLabel: z.string().trim().min(1).max(300),
});
const pickerReceipt = z.strictObject({ actorId: z.uuid(), targets: z.array(pickerTarget).max(200) });

export type PayrollTrialTargetOption = Readonly<{ key: string; label: string }>;

function parseSelection(search: unknown) {
  const direct = request.safeParse(search);
  if (direct.success) return direct;
  const picker = pickerRequest.safeParse(search);
  if (!picker.success) return direct;
  const [office, staff, extra] = picker.data.target.split('.');
  return extra === undefined ? request.safeParse({ office, staff, month: picker.data.month }) : direct;
}
type RouteContext = Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'admitted'; selectedInputMonth: string }>;
const unavailable = { state: 'unavailable' } as const;

/**
 * Browser-only admission to the hypothetical workspace. Month is a validated
 * UI input, not a data selector. Only echo it after admission, never as
 * evidence of a finalized-data lookup or a current source version.
 */
export async function readPayrollTrialRouteContext(search: unknown): Promise<RouteContext> {
  if (!isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    const parsed = parseSelection(search);
    if (!parsed.success) return unavailable;
    await getAuthedUser();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const result = await db.rpc('can_attendance_v2_payroll_trial', {
      p_organization_id: parsed.data.office, p_staff_id: parsed.data.staff,
    });
    return !result.error && result.data === true && isAttendanceV2RuntimePermitted()
      ? { state: 'admitted', selectedInputMonth: parsed.data.month } : unavailable;
  } catch {
    return unavailable;
  }
}

/** Labels for the current browser actor's explicit trial grants only; nothing is cached. */
export async function readPayrollTrialTargets(): Promise<readonly PayrollTrialTargetOption[] | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  try {
    const actor = await getAuthedUser();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await db.rpc('list_attendance_v2_payroll_trial_targets');
    if (result.error || !isAttendanceV2RuntimePermitted()) return null;
    const parsed = pickerReceipt.safeParse(result.data);
    if (!parsed.success || parsed.data.actorId !== actor.id) return null;

    // Detect duplicate records and resolve same-name choices only within the
    // already authorized response. Names may collide across selected offices.
    const keys = new Set<string>();
    const labels = new Map<string, number>();
    const options = parsed.data.targets.map((row) => {
      const key = `${row.organizationId}.${row.staffId}`;
      const label = `${row.staffLabel}（${row.organizationLabel}）`;
      keys.add(key);
      labels.set(label, (labels.get(label) ?? 0) + 1);
      return { key, label, staffId: row.staffId };
    });
    if (keys.size !== options.length) return null;

    return options.map(({ key, label, staffId }) => ({
      key,
      label: (labels.get(label) ?? 0) > 1 ? `${label} ／ ID: ${staffId}` : label,
    }));
  } catch {
    return null;
  }
}
