import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { evaluateAttendanceAccess } from '../access/accessPolicy';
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
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const receipt = z.strictObject({
  organizationId: z.uuid(), staffId: z.uuid(), actorId: z.uuid(),
  periodStart: z.string(), mode: z.enum(['comparison', 'formal']),
  modeVersion: version, grantVersion: version,
  sealed: z.strictObject({ headVersion: version, resultVersion: version }).nullable(),
});

type RouteContext =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'admitted'; sealed: 'absent' | 'present' }>;

const unavailable = { state: 'unavailable' } as const;

/**
 * Actual browser-session entry to the dedicated simulation admission RPC.
 * A context is not a data grant. No seconds, rates or raw receipts cross the
 * unit boundary; independent result/source and rate adapters are still required.
 */
export async function readPayrollTrialRouteContext(search: unknown): Promise<RouteContext> {
  if (!isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    const parsed = parseSelection(search);
    if (!parsed.success) return unavailable;
    const { office, staff, month } = parsed.data;
    const periodStart = `${month}-01`;
    const actor = await getAuthedUser();
    const db = await createSessionClient();
    const result = await db.rpc('read_attendance_v2_payroll_trial_context', {
      p_organization_id: office, p_staff_id: staff, p_period_start: periodStart,
    });
    if (result.error) return unavailable;
    const facts = receipt.safeParse(result.data);
    if (!facts.success) return unavailable;
    const r = facts.data;
    if (r.actorId !== actor.id || r.organizationId !== office || r.staffId !== staff || r.periodStart !== periodStart ||
        (r.mode === 'comparison' && r.sealed !== null)) return unavailable;

    const allowed = evaluateAttendanceAccess({
      channel: 'web', capability: 'simulate', stage: { phase: 'admit' },
      mode: r.mode, modeVersion: r.modeVersion,
      // This path is metadata-only. Version zero cannot be reused for a business-data read.
      resultVersion: r.sealed?.resultVersion ?? 0,
      actor: { active: true, officeMembership: true, grants: ['simulate'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: false },
    });
    return allowed.sharedGate === 'passes' && allowed.projection === 'existing-scope'
      ? { state: 'admitted', sealed: r.sealed ? 'present' : 'absent' }
      : unavailable;
  } catch {
    return unavailable;
  }
}

/** Labels for the current browser actor's explicit trial grants only; nothing is cached. */
export async function readPayrollTrialTargets(): Promise<readonly PayrollTrialTargetOption[] | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  try {
    const actor = await getAuthedUser();
    const db = await createSessionClient();
    const result = await db.rpc('list_attendance_v2_payroll_trial_targets');
    if (result.error) return null;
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
