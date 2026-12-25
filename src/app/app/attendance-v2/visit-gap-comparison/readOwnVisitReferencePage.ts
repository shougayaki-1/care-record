import 'server-only';

import { z } from 'zod';
import { projectOwnVisitReference, type OwnVisitReference } from '@/features/attendance-v2/gap-review/ownVisitReference';
import { resolveSelfAttendanceMonth, type SelfAttendanceMonth } from '../me/selfAttendanceMonth';
import type { SelfVerifiedActualsPorts } from '../me/actuals/selfVerifiedActualsWeb';

const monthSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).length(7).refine(value => value <= '9999-11');
const daySchema = z.iso.date();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const searchSchema = z.strictObject({ month: monthSchema.optional(), date: daySchema.optional() });
const admissionSchema = z.strictObject({ month: monthSchema, modeVersion: version, grantVersion: version });

type Workspace = NonNullable<Awaited<ReturnType<SelfVerifiedActualsPorts['readWorkspace']>>>;

export type OwnVisitReferencePorts = Pick<SelfVerifiedActualsPorts, 'permitted' | 'readWorkspace' | 'readAdmission'>
  & Readonly<{
    readDay: (request: Readonly<{
      p_organization_id: string; p_work_date: string; p_mode_version: number; p_grant_version: number;
    }>) => Promise<unknown>;
  }>;

export type OwnVisitReferencePage = Readonly<{ month: SelfAttendanceMonth; view: OwnVisitReference }>;
export const ownVisitReferencePath = '/app/attendance-v2/visit-gap-comparison';

const sameWorkspace = (before: Workspace, after: Workspace | null) => !!after
  && before.actorId === after.actorId && before.organizationId === after.organizationId && before.sessionId === after.sessionId;

/** Date only. Admission is the same dedicated current-month worker contract
 * as the My Attendance actuals page, not V1 roles or a comparison-only grant. */
export async function readOwnVisitReferencePage(
  raw: unknown, now: Date, ports: OwnVisitReferencePorts,
): Promise<OwnVisitReferencePage | null> {
  if (!ports.permitted()) return null;
  const search = searchSchema.safeParse(raw);
  if (!search.success) return null;
  const { month: queryMonth, date } = search.data;
  const requested = queryMonth ? resolveSelfAttendanceMonth(queryMonth, now) : null;
  if (date && (!requested || date < requested.period.startDate || date > requested.period.endDate)) return null;

  try {
    const bound = await ports.readWorkspace();
    if (!bound?.sessionId || !ports.permitted()) return null;
    const workspace = { ...bound };
    const admitted = admissionSchema.safeParse(await ports.readAdmission(workspace.organizationId, requested?.period.startDate));
    if (!admitted.success || (requested && admitted.data.month !== requested.month)) return null;
    const month = requested ?? resolveSelfAttendanceMonth(admitted.data.month, now);
    if (!month || !ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;

    let view: OwnVisitReference = { state: 'choose' };
    if (date) {
      let rawDay: unknown;
      try {
        rawDay = await ports.readDay({
          p_organization_id: workspace.organizationId, p_work_date: date,
          p_mode_version: admitted.data.modeVersion, p_grant_version: admitted.data.grantVersion,
        });
      } catch {
        // A transient/unavailable read is not evidence of an empty day.
      }
      view = projectOwnVisitReference(rawDay, date);
    }

    if (!ports.permitted()) return null;
    const latest = admissionSchema.safeParse(await ports.readAdmission(workspace.organizationId, month.period.startDate));
    if (!latest.success || latest.data.month !== admitted.data.month
      || latest.data.modeVersion !== admitted.data.modeVersion || latest.data.grantVersion !== admitted.data.grantVersion
      || !ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return { month, view };
  } catch {
    return null;
  }
}
