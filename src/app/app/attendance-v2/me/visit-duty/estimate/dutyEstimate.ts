import 'server-only';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withSafeError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { resolveActualSourceEvidence } from '@/features/attendance-v2/actual-source/resolveActualSourceEvidence';
import { visitDutyEnabled as enabled } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import {
  parseVisitDutyClock, visitDutyDate, visitDutyPin, visitDutySpan, visitDutyVersion,
} from '@/features/attendance-v2/visit-duty/visitDutyContract';
import { readSelfAttendanceActiveWorkspace as workspace } from '../../readSelfAttendanceWorkspace';

const result = z.strictObject({
  employerRef: visitDutyPin, workerRef: visitDutyPin, selection: visitDutyVersion,
  day: visitDutyDate, sourcePin: visitDutyPin, declaration: z.uuid(), revision: visitDutyVersion,
  periods: z.array(visitDutySpan).min(1).max(32), mode: visitDutyVersion, viewGrant: visitDutyVersion,
  submitGrant: visitDutyVersion.nullable(), pin: visitDutyPin,
  version: visitDutyVersion.nullable(), startSecond: z.int().min(0).lt(86400).nullable(),
  endSecond: z.int().positive().max(86400).nullable(),
}).refine(r => r.startSecond === null ? r.endSecond === null :
  r.endSecond !== null && r.version !== null && r.startSecond < r.endSecond);

type Actor = NonNullable<Awaited<ReturnType<typeof workspace>>>;
type Estimate = z.infer<typeof result>;
type Selection = { actor: Actor; record: Estimate };
export type EstimateOutcome = 'idle' | 'saved' | 'invalid' | 'changed' | 'unknown';

function project({ actor, record: row }: Selection) {
  const scope = { organization: actor.organizationId, employer: row.employerRef,
    worker: row.workerRef, work: row.declaration };
  const rule = { scope, selectedSource: 'care_records' as const, ruleRevision: String(row.selection),
    resolutionContextRevision: row.pin, evidenceSnapshotRevision: row.sourcePin };
  const extra = row.startSecond === null || row.endSecond === null ? [] : [{
    state: 'estimated' as const, basis: 'recorded_gap_candidate' as const,
    startSecond: row.startSecond, endSecond: row.endSecond,
  }];
  const outcome = resolveActualSourceEvidence(true, { ...rule, candidateRevision: [row.revision, row.version].join('/') }, {
    // The worker explicitly attests one outstanding range. The inventory
    // is then complete, while the duty itself is still unconfirmed.
    ...rule, state: 'observed', coverage: extra.length ? 'complete' : 'partial',
    facts: [{ scope, kind: 'service', id: row.declaration, revision: row.sourcePin,
      evidence: [...row.periods.map(v => ({ ...v, state: 'confirmed' as const })), ...extra] }],
  });
  if (outcome.state !== 'review_candidate') return null;
  const { state, confirmedSeconds, estimatedSeconds, predictedSeconds, reasons } = outcome.candidate;
  if (state !== 'incomplete' || !confirmedSeconds || (extra.length > 0 && (estimatedSeconds === null || predictedSeconds === null)) ||
    reasons.some(reason => reason !== 'contains_estimate' && reason !== 'coverage_not_confirmed')) return null;
  return { day: row.day, confirmedSeconds, estimatedSeconds, predictedSeconds,
    startSecond: row.startSecond, endSecond: row.endSecond, canSubmit: row.submitGrant !== null };
}

async function current(a: Actor) {
  if (!enabled()) return false;
  const b = await workspace();
  return enabled() && b?.organizationId === a.organizationId && b.actorId === a.actorId && b.sessionId === a.sessionId;
}

export async function readDutyEstimate(date: unknown) {
  if (!enabled()) return null;
  const actor = await workspace();
  const day = visitDutyDate.safeParse(date);
  if (!actor || !day.success) return null;
  const db = await createSessionClient();
  if (!enabled()) return null;
  const { data, error } = await db.rpc('review_attendance_v2_duty_estimate', {
    p_org: actor.organizationId, p_day: day.data, p_action: 'read',
  });
  const parsed = result.safeParse(data);
  if (error || !parsed.success || parsed.data.day !== day.data || !await current(actor)) return null;
  const record = parsed.data;
  const view = project({ actor, record });
  if (!view) return null;
  return { view, selection: { actor, pin: record.pin, day: record.day, periods: record.periods } };
}

type EstimateSelection = NonNullable<Awaited<ReturnType<typeof readDutyEstimate>>>['selection'];

export async function saveDutyEstimate(selected: EstimateSelection, form: FormData): Promise<EstimateOutcome> {
  return withSafeError('saveDutyEstimate', async (): Promise<EstimateOutcome> => {
    if (!await current(selected.actor)) return 'changed';
    const action = form.get('intent');
    if (action !== 'record' && action !== 'withdraw') return 'invalid';
    const fields: { p_begin?: number; p_finish?: number } = {};
    if (action === 'record') {
      const start = parseVisitDutyClock(String(form.get('start')), false);
      const end = parseVisitDutyClock(String(form.get('end')), true);
      if (form.get('onlyGap') !== 'yes' || start === null || end === null || start >= end ||
        selected.periods.some(r => start < r.endSecond && end > r.startSecond)) return 'invalid';
      fields.p_begin = start;
      fields.p_finish = end;
    }
    const db = await createSessionClient();
    if (!enabled()) return 'changed';
    const { data, error } = await db.rpc('review_attendance_v2_duty_estimate', {
      p_org: selected.actor.organizationId, p_day: selected.day, p_action: action, p_request: randomUUID(),
      p_expected: selected.pin, p_only_gap: action === 'record', ...fields,
    });
    if (error || !await current(selected.actor)) return 'unknown';
    if (data === null) return 'changed';
    const reply = result.safeParse(data);
    if (!reply.success || reply.data.day !== selected.day || reply.data.pin === selected.pin ||
      reply.data.startSecond !== (fields.p_begin ?? null) || reply.data.endSecond !== (fields.p_finish ?? null) ||
      !project({ actor: selected.actor, record: reply.data })) return 'unknown';
    return 'saved';
  });
}
