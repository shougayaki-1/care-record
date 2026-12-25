import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import type { AttendanceV2SelfContext } from '../access/selfReadContext';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const civilDay = z.iso.date().refine(date => date >= '0001-01-01' && date <= '9999-12-30');
const context = z.object({
  organizationId: uuid, actorId: uuid, staffId: uuid,
  mode: z.literal('formal'), projection: z.literal('current'), modeVersion: version, grantVersion: version,
});
const reason = z.enum([
  'identity-unavailable', 'source-selection-unavailable', 'source-not-connected',
  'source-observation-uncertain', 'attendance-approvals-unattested',
]);
const identityVersions = z.strictObject({
  employer: version, staff: version, employment: version, assignment: version,
  account: version, authority: version, authorizationDate: civilDay, incident: version.nullable(), dayIncident: version.nullable(),
});
const selection = z.strictObject({
  status: z.literal('configured'), sourceSelection: z.enum(['clock', 'care_records', 'manual']),
  selectionRevision: version, headVersion: version, from: civilDay,
  until: z.iso.date().refine(date => date >= '0001-01-01' && date <= '9999-12-31'),
});
const visit = z.strictObject({
  reportId: uuid, sourceRevisionId: uuid, approvalBearingRevisionId: uuid,
  startSecond: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  endSecond: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
});
const careEvidence = z.strictObject({
  visits: z.array(visit).max(64), holdsVisitEvidence: z.boolean(), unversionedInternalCanNotBeVerified: z.literal(true),
});
const response = z.strictObject({
  status: z.literal('held'), reason,
  organizationId: uuid, actorId: uuid, staffId: uuid, workDate: civilDay, modeVersion: version, grantVersion: version,
  identityVersions: identityVersions.optional(), officeBindingVersion: version.nullable().optional(),
  selection: selection.nullable().optional(), v1CareEvidence: careEvidence.nullable().optional(),
});

type Reason = z.infer<typeof reason>;
type DayFact = z.infer<typeof response>;
type Binding = z.infer<typeof context>;
type Unavailable = Readonly<{ status: 'unavailable' }>;

export type AttendanceV2ActualSourceDayResult = Unavailable | Readonly<{
  status: 'held';
  reason: Reason;
  /** Comparison/source trace only. Not a V2 approval nor a measured zero. */
  comparisonOnly?: Readonly<{
    kind: 'v1-care-visits';
    visits: readonly Readonly<z.infer<typeof visit>>[];
    holdsVisitEvidence: boolean;
    completeAttendanceCoverage: false;
  }>;
}>;

const unavailable = { status: 'unavailable' } as const;

function matchesRead(facts: DayFact, own: Binding, day: string): boolean {
  if (facts.organizationId !== own.organizationId || facts.actorId !== own.actorId || facts.staffId !== own.staffId ||
    facts.modeVersion !== own.modeVersion || facts.grantVersion !== own.grantVersion || facts.workDate !== day) return false;

  if (facts.reason === 'identity-unavailable') return !facts.identityVersions && !facts.selection && !facts.v1CareEvidence;
  if (!facts.identityVersions || facts.identityVersions.authorizationDate < day) return false;
  if (facts.reason === 'source-selection-unavailable') return !facts.selection && !facts.v1CareEvidence;

  const configured = facts.selection;
  if (!facts.officeBindingVersion || !configured || configured.from > day || configured.until <= day ||
    configured.selectionRevision > configured.headVersion) return false;
  if (facts.reason === 'source-not-connected') return configured.sourceSelection !== 'care_records' && !facts.v1CareEvidence;
  if (configured.sourceSelection !== 'care_records') return false;
  if (facts.reason === 'source-observation-uncertain') return !facts.v1CareEvidence;
  if (!facts.v1CareEvidence) return false;

  const first = Date.parse(`${day}T00:00:00+09:00`) / 1_000;
  if (!Number.isSafeInteger(first)) return false;
  const seen = new Set<string>();
  return facts.v1CareEvidence.visits.every(v => {
    if (seen.has(v.reportId) || v.startSecond >= v.endSecond || v.startSecond >= first + 86_400 || v.endSecond <= first) return false;
    seen.add(v.reportId);
    return true;
  });
}

/**
 * This server read intentionally never returns approved/provisional totals,
 * a closing result, client/different worker identifiers, or the DB pins.
 * It makes two independent scoped calls; changed mode, identity, settings,
 * evidence and even an unverifiable next response are not shown from cache.
 */
export async function readAttendanceV2SelfActualSourceDay(
  current: AttendanceV2SelfContext, requestedDay: string,
): Promise<AttendanceV2ActualSourceDayResult> {
  if (!isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    const own = context.safeParse(current);
    const day = civilDay.safeParse(requestedDay);
    if (!own.success || !day.success) return unavailable;
    const authenticated = await getAuthedUser();
    if (!isAttendanceV2RuntimePermitted() || authenticated.id !== own.data.actorId) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;

    async function fetchDay() {
      if (!own.success || !day.success || !isAttendanceV2RuntimePermitted()) return null;
      const { data, error } = await db.rpc('read_attendance_v2_self_actual_source_day', {
        p_organization_id: own.data.organizationId, p_work_date: day.data,
        p_mode_version: own.data.modeVersion, p_grant_version: own.data.grantVersion,
      });
      if (error || !isAttendanceV2RuntimePermitted()) return null;
      const parsed = response.safeParse(data);
      return parsed.success && matchesRead(parsed.data, own.data, day.data) ? parsed.data : null;
    }

    const first = await fetchDay();
    if (!first || !isAttendanceV2RuntimePermitted()) return unavailable;
    const latest = await fetchDay();
    if (!latest || !isAttendanceV2RuntimePermitted() || JSON.stringify(first) !== JSON.stringify(latest)) return unavailable;
    return {
      status: 'held', reason: latest.reason,
      ...(latest.v1CareEvidence ? { comparisonOnly: {
        kind: 'v1-care-visits', visits: latest.v1CareEvidence.visits,
        holdsVisitEvidence: latest.v1CareEvidence.holdsVisitEvidence, completeAttendanceCoverage: false,
      } } : {}),
    };
  } catch {
    return unavailable;
  }
}
