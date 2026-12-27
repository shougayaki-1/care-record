import 'server-only';

import { z } from 'zod';
import { type VisitDutyInterval, ownVisitDutyReply, visitDutySourceCovered } from '@/features/attendance-v2/visit-duty/visitDutyContract';
import { workOutsideVisitSpans } from '@/features/attendance-v2/visit-duty/visitDutyDifferences';
import { projectOwnVisitReference, type OwnVisitReference } from '@/features/attendance-v2/gap-review/ownVisitReference';
import { resolveSelfAttendanceMonth, type SelfAttendanceMonth } from '../me/selfAttendanceMonth';
import type { SelfVerifiedActualsPorts } from '../me/actuals/selfVerifiedActualsWeb';

export const monthSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).length(7).refine(value => value <= '9999-11');
const daySchema = z.iso.date();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const searchSchema = z.strictObject({ month: monthSchema.optional(), date: daySchema.optional() });
export const admissionSchema = z.strictObject({ month: monthSchema, modeVersion: version, grantVersion: version });

type Workspace = NonNullable<Awaited<ReturnType<SelfVerifiedActualsPorts['readWorkspace']>>>;

export type OwnVisitReferencePorts = Pick<SelfVerifiedActualsPorts, 'permitted' | 'readWorkspace' | 'readAdmission'>
  & Readonly<{
    readConfirmedDuty: (request: Readonly<{ p_organization_id: string; p_work_date: string }>) => Promise<unknown>;
    readDay: (request: Readonly<{
      p_organization_id: string; p_work_date: string; p_mode_version: number; p_grant_version: number;
    }>) => Promise<unknown>;
  }>;

type DeclarationAction = 'can-declare' | 'can-revise' | 'inspect-pending' | 'pending-readonly';
type ConfirmedGap = Readonly<{
  start: number; end: number; rows: readonly VisitDutyInterval[]; worked: number; rest: number;
}>;
type DutyComparison = Readonly<{ gaps: readonly ConfirmedGap[]; edges: readonly VisitDutyInterval[]; workSeconds: number; outsideVisitSeconds: number; canSubmit: boolean }>;
export type OwnVisitReferencePage = Readonly<{
  month: SelfAttendanceMonth; view: OwnVisitReference; comparison: DutyComparison | null; declarationAction: DeclarationAction | null;
}>;
export const ownVisitReferencePath = '/app/attendance-v2/visit-gap-comparison';

export const sameWorkspace = (before: Workspace, after: Workspace | null) => !!after
  && before.actorId === after.actorId && before.organizationId === after.organizationId && before.sessionId === after.sessionId;

// The month grant alone cannot authorize a duty read. The dedicated day RPC
// checks the worker, assignment and view-own grant on each read. Never use a
// previous approval when a new declaration or a changed source is pending.
async function compareDuty(
  view: Extract<OwnVisitReference, { state: 'observed' }>, workspace: Workspace,
  modeVersion: number, ports: OwnVisitReferencePorts,
): Promise<DutyComparison | DeclarationAction | 'scope-changed' | null> {
  const request = { p_organization_id: workspace.organizationId, p_work_date: view.workDate };
  try {
    if (!ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return 'scope-changed';
    const first = ownVisitDutyReply.safeParse(await ports.readConfirmedDuty(request));
    if (!first.success || first.data.workDate !== view.workDate || first.data.modeVersion !== modeVersion) return null;
    const { current, source } = first.data;
    if (current === null) {
      // An initial declaration requires its own day-specific submission grant.
      // A missing/failed read or a historical approval cannot establish absence.
      if (first.data.submitGrant === null || first.data.previousConfirmed !== null || source.status !== 'observed') return null;
    } else if (current.status === 'returned') {
      // A return can survive a source change. Never present an old declaration
      // as a correction of the visits observed here, or use it for totals.
      if (first.data.submitGrant === null || source.status !== 'observed' || current.sourcePin !== source.revisionPin
        || current.reviewReason === null || current.reviewReason === 'source-changed') return null;
    } else if ((current.status !== 'confirmed' && current.status !== 'pending')
      || (current.status === 'pending' && !current.eligibleForConfirmation)
      || current.kind !== 'work' || current.reviewReason !== null
      || current.sourcePin !== source.revisionPin || !visitDutySourceCovered(source, current)) return null;
    const spans = [...source.intervals].sort((a, b) => a.startSecond - b.startSecond || a.endSecond - b.endSecond);
    if (spans.length !== view.visits.length || spans.some(({ startSecond, endSecond }, i) =>
      startSecond !== view.visits[i][0] || endSecond !== view.visits[i][1])) return null;
    if (!ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return 'scope-changed';
    const latest = ownVisitDutyReply.safeParse(await ports.readConfirmedDuty(request));
    if (!latest.success || JSON.stringify(first.data) !== JSON.stringify(latest.data) || !ports.permitted()) return null;
    if (current === null) return 'can-declare';
    if (current.status === 'returned') return 'can-revise';
    // A pending revision supersedes any previous approval for this display.
    // Project its status only, never its intervals or a provisional difference.
    if (current.status === 'pending') return latest.data.submitGrant === null ? 'pending-readonly' : 'inspect-pending';
    const workSeconds = current.intervals.reduce((total, interval) =>
      interval.kind === 'work' ? total + interval.endSecond - interval.startSecond : total, 0);
    const outside = workOutsideVisitSpans(current.intervals, spans);
    const outsideVisitSeconds = outside.reduce((sum, row) => sum + row.endSecond - row.startSecond, 0);
    if (outsideVisitSeconds !== workSeconds - view.documentedSeconds) return null;
    // The confirmed declaration covers each visit and is contiguous. Split only
    // its explicit classifications, never deduce a break from a missing visit.
    const gaps = view.gaps.map(([start, end]) => {
      const rows = current.intervals.flatMap(row => {
        const startSecond = Math.max(start, row.startSecond);
        const endSecond = Math.min(end, row.endSecond);
        return startSecond < endSecond ? [{ ...row, startSecond, endSecond }] : [];
      });
      const seconds = (kind: VisitDutyInterval['kind']) => rows.reduce((sum, row) =>
        row.kind === kind ? sum + row.endSecond - row.startSecond : sum, 0);
      return { start, end, rows, worked: seconds('work'), rest: seconds('break') };
    });
    const firstStart = spans[0].startSecond;
    const lastEnd = Math.max(...spans.map(span => span.endSecond));
    const edges = outside.filter(row => row.endSecond <= firstStart || row.startSecond >= lastEnd);
    const edgeSeconds = edges.reduce((sum, row) => sum + row.endSecond - row.startSecond, 0);
    if (gaps.some(gap => gap.worked + gap.rest !== gap.end - gap.start)
      || gaps.reduce((sum, gap) => sum + gap.worked, edgeSeconds) !== outsideVisitSeconds) return null;
    return { workSeconds, gaps, edges, outsideVisitSeconds, canSubmit: latest.data.submitGrant !== null };
  } catch {
    // A failed optional comparison is never evidence of zero work.
    return null;
  }
}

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
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now);
    const comparison = view.state === 'observed' && !view.incomplete && view.visits.length > 0 && view.workDate < today
      ? await compareDuty(view, workspace, admitted.data.modeVersion, ports) : null;
    if (comparison === 'scope-changed' || !ports.permitted()) return null;
    const latest = admissionSchema.safeParse(await ports.readAdmission(workspace.organizationId, month.period.startDate));
    if (!latest.success || latest.data.month !== admitted.data.month
      || latest.data.modeVersion !== admitted.data.modeVersion || latest.data.grantVersion !== admitted.data.grantVersion
      || !ports.permitted() || !sameWorkspace(workspace, await ports.readWorkspace()) || !ports.permitted()) return null;
    return {
      month, view,
      comparison: typeof comparison === 'string' ? null : comparison,
      declarationAction: typeof comparison === 'string' ? comparison : null,
    };
  } catch {
    return null;
  }
}
