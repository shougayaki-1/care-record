import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import { isManualWorkDate } from './manualIntervalInput';
import { readManualOwnEntry } from './manualOwnEntryWeb';
import { readSelfVerifiedMonthEntry } from '../actuals/selfVerifiedActualsWeb';
import { selfVerifiedActualsPorts } from '../actuals/selfVerifiedActualsPorts';

const scope = z.strictObject({ actorId: z.uuid(), organizationId: z.uuid(), sessionId: z.uuid() });
type Scope = z.infer<typeof scope>;

export function ownManualWorkspacePin(value: unknown) {
  const parsed = scope.safeParse(value);
  if (!parsed.success) return null;
  return createHash('sha256').update(JSON.stringify([parsed.data.actorId, parsed.data.organizationId, parsed.data.sessionId])).digest('hex');
}

// Retain the *first* admitted workspace, not the last callback. A denied
// initial lane must not authorize an independent fallback in another session.
export async function readManualDayWithReturnPin(workDate: string, ports: Parameters<typeof readManualOwnEntry>[1],
  expectedPin?: string) {
  let sourcePin: string | null = null;
  let scopeChanged = false;
  const page = await readManualOwnEntry(workDate, { ...ports, readWorkspace: async () => {
    const workspace = await ports.readWorkspace().catch(() => null);
    const next = ownManualWorkspacePin(workspace);
    if (!next || (sourcePin !== null && next !== sourcePin) || (expectedPin !== undefined && next !== expectedPin)) {
      scopeChanged = true;
      return null;
    }
    sourcePin = next;
    return workspace;
  } });
  return { page, sourcePin, scopeChanged };
}

const defaultPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  context: readAttendanceV2SelfContext,
};
type Ports = Pick<typeof defaultPorts, 'permitted' | 'context'> & { workspace: () => Promise<unknown> };
type ReturnEntry = Readonly<{ state: 'unavailable' | 'scope-changed' }> | Readonly<{ state: 'available'; href: string }>;
const unavailable = { state: 'unavailable' } as const;
const scopeChanged = { state: 'scope-changed' } as const;

// The manual-submit and correction lanes do not imply #240 view-own.
// Ask only for month admission here; the selected day is re-read at destination.
export async function readOwnActualsDayReturn(workDate: string, sourcePin: string,
  ports: Parameters<typeof readSelfVerifiedMonthEntry>[1] = selfVerifiedActualsPorts): Promise<ReturnEntry> {
  if (!isManualWorkDate(workDate) || !sourcePin) return unavailable;
  let lost = false;
  const month = workDate.slice(0, 7);
  const admitted = await readSelfVerifiedMonthEntry(month, { ...ports, readWorkspace: async () => {
    const w = await ports.readWorkspace().catch(() => null);
    if (!w || ownManualWorkspacePin(w) !== sourcePin) {
      lost = true;
      return null;
    }
    return w;
  } });
  if (lost || !ports.permitted()) return scopeChanged;
  return admitted ? {
    state: 'available', href: '/app/attendance-v2/me/actuals?month=' + month + '&date=' + workDate + '#verified-actuals-selected-title',
  } : unavailable;
}

/** Navigation is separately admitted, on the exact workspace that admitted
 * the manual/correction case. This reads no month or day business payload.
 * The destination rechecks its current authenticated scope and both reads. */
export async function readOwnManualDayReturn(workDate: string, sourcePin: string | null | undefined,
  ports: Ports = defaultPorts): Promise<ReturnEntry> {
  if (!ports.permitted()) return scopeChanged;
  if (!isManualWorkDate(workDate)) return unavailable;
  const access = await readOwnDashboardAccess(sourcePin, undefined, ports);
  return access.state === 'available' ? { state: 'available', href: '/app/attendance-v2/me?' +
    new URLSearchParams({ month: workDate.slice(0, 7), sourceDate: workDate }).toString() } : access;
}

export async function readOwnDashboardAccess(sourcePin: string | null | undefined, expectedModeVersion?: number,
  ports: Ports = defaultPorts) {
  if (!ports.permitted()) return scopeChanged;
  if (!sourcePin || !/^[a-f0-9]{64}$/u.test(sourcePin)) return unavailable;
  async function same(): Promise<Scope | null> {
    if (!ports.permitted()) return null;
    const w = scope.safeParse(await ports.workspace().catch(() => null));
    return w.success && ownManualWorkspacePin(w.data) === sourcePin && ports.permitted() ? w.data : null;
  }
  try {
    const w = await same();
    if (!w) return scopeChanged;
    const input = { organizationId: w.organizationId, projection: 'current' } as const;
    const a = await ports.context(input).catch(() => ({ status: 'unavailable' } as const));
    if (!await same()) return scopeChanged;
    if (a.status !== 'available-context' || a.organizationId !== w.organizationId || a.actorId !== w.actorId ||
        a.mode !== 'formal' || a.projection !== 'current' ||
        (expectedModeVersion !== undefined && a.modeVersion !== expectedModeVersion)) return unavailable;
    const b = await ports.context(input).catch(() => ({ status: 'unavailable' } as const));
    if (!await same()) return scopeChanged;
    if (b.status !== 'available-context' || b.organizationId !== a.organizationId || b.actorId !== a.actorId ||
        b.staffId !== a.staffId || b.mode !== a.mode || b.projection !== a.projection ||
        b.modeVersion !== a.modeVersion || b.grantVersion !== a.grantVersion) return unavailable;
    return { state: 'available' } as const;
  } catch {
    return scopeChanged;
  }
}
