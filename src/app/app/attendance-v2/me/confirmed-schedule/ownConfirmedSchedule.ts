import 'server-only';

import { z } from 'zod';
import { schedulePlan } from '@/features/attendance-v2/schedule/versionedScheduleContract';

export const OWN_CONFIRMED_SCHEDULE_PATH = '/app/attendance-v2/me/confirmed-schedule';

const id = z.uuid();
const monthSchema = z.string().length(7).regex(/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/u).refine(m => m <= '9999-11');
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const admission = z.strictObject({ month: monthSchema, modeVersion: revision, grantVersion: revision });
const version = z.strictObject({ version: revision, plan: schedulePlan, proposedAt: z.iso.datetime({ offset: true }),
  confirmedAt: z.iso.datetime({ offset: true }) }).refine(x => Date.parse(x.proposedAt) <= Date.parse(x.confirmedAt));
const projectedDay = z.strictObject({ day: z.iso.date(), latest: version, original: version.nullable() }).refine(x =>
  !x.original || (x.original.version < x.latest.version && Date.parse(x.original.confirmedAt) <= Date.parse(x.latest.confirmedAt)));
const output = z.strictObject({ month: monthSchema, dates: z.array(projectedDay).max(31) }).refine(v =>
  v.dates.every((d, i) => d.day.startsWith(v.month + '-') && (i === 0 || v.dates[i - 1]!.day < d.day)));
const scope = z.strictObject({ organizationId: id, actorId: id, sessionId: id });
type Active = z.output<typeof scope>;
export type ConfirmedScheduleMonth = z.output<typeof output>;
type Admission = z.output<typeof admission>;
type Reference = Readonly<Admission & { organizationId: string }>;

export type OwnConfirmedSchedulePorts = Readonly<{
  enabled: () => boolean;
  workspace: () => Promise<unknown>;
  admission: (organizationId: string, month?: string) => Promise<unknown>;
  read: (reference: Reference) => Promise<unknown>;
}>;

const sameWorkspace = (a: Active, b: Active) =>
  (a.organizationId === b.organizationId && a.actorId === b.actorId && a.sessionId === b.sessionId);

export async function readOwnConfirmedSchedule(ports: OwnConfirmedSchedulePorts, month?: unknown,
  expected?: Readonly<{ workspace: Active; admission: Admission }>) {
  if (!ports.enabled()) return null;
  const selected = monthSchema.optional().safeParse(month);
  if (!selected.success) return null;
  try {
    const settledScope = scope.safeParse(await ports.workspace());
    if (!ports.enabled() || !settledScope.success) return null;
    const w = settledScope.data;
    if (expected && !sameWorkspace(expected.workspace, w)) return null;
    const current = admission.safeParse(await ports.admission(w.organizationId, selected.data));
    if (!ports.enabled() || !current.success || (selected.data && current.data.month !== selected.data)) return null;
    if (expected && (current.data.month !== expected.admission.month ||
      current.data.modeVersion !== expected.admission.modeVersion ||
      current.data.grantVersion !== expected.admission.grantVersion)) return null;
    const exact = { ...current.data, organizationId: w.organizationId };
    const first = output.safeParse(await ports.read(exact));
    if (!ports.enabled() || !first.success || first.data.month !== exact.month) return null;
    const between = scope.safeParse(await ports.workspace());
    if (!ports.enabled() || !between.success || !sameWorkspace(w, between.data)) return null;
    const fresh = admission.safeParse(await ports.admission(w.organizationId, exact.month));
    if (!ports.enabled() || !fresh.success || fresh.data.month !== exact.month
      || fresh.data.modeVersion !== exact.modeVersion || fresh.data.grantVersion !== exact.grantVersion) return null;
    const last = output.safeParse(await ports.read(exact));
    const after = scope.safeParse(await ports.workspace());
    if (!ports.enabled() || !last.success || last.data.month !== exact.month
      || JSON.stringify(first.data) !== JSON.stringify(last.data) || !after.success || !sameWorkspace(w, after.data)) return null;
    return last.data;
  } catch { return null; }
}
