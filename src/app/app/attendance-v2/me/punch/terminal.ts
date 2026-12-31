import 'server-only';

import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { queueSharedTerminalPunch } from '@/features/attendance-v2/punch-sync/queueSharedTerminalPunch';
import { createPunchSyncLedger } from '@/features/attendance-v2/punch-sync/offlinePunchReconciliation';
import { punchAdmission } from './punchWeb';

type Admission = NonNullable<Awaited<ReturnType<typeof punchAdmission>>>;
const route = z.strictObject({ state: z.enum(['shared', 'personal']) });
const kind = z.enum(['clock_in', 'clock_out']);
const challenge = z.strictObject({
  state: z.literal('prepared'), eventId: z.uuid(), stepId: z.uuid(), reviewId: z.uuid(),
  terminal: z.uuid(), generation: z.uuid(), sequence: z.int().positive(),
  revision: z.int().positive(), occurredAtMs: z.int().nonnegative(), kind,
});
const done = z.strictObject({ state: z.literal('confirmed') });

export async function terminalRoute(admission: Admission) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('review_attendance_v2_terminal_punch', {
    ...admission.args, p_action: 'state',
  });
  const state = route.safeParse(data);
  if (error || !state.success || (await punchAdmission())?.scope !== admission.scope) return null;
  return state.data.state;
}

// Use server-derived assignment and time only. The pure handoff is a
// candidate. The database independently consumes the one-use proof and
// reserves this position, including when two actors race on a terminal.
export function terminalCandidate(value: unknown, expected: Readonly<{
  organization: string; decision: string; event: string; kind: 'clock_in' | 'clock_out';
}>) {
  const parsed = challenge.safeParse(value);
  if (!parsed.success || parsed.data.eventId !== expected.event || parsed.data.kind !== expected.kind) return null;
  const row = parsed.data;
  const scope = { workspaceRef: expected.organization, terminalRef: row.terminal };
  const generation = { scope, terminalGeneration: row.generation };
  const assignment = { workerRef: expected.decision, assignmentRef: row.terminal,
    assignmentRevision: String(row.revision), state: 'active' as const };
  const request = { ...generation, actionRef: row.eventId, sequence: row.sequence,
    kind: row.kind, occurredAtMs: row.occurredAtMs };
  const accepted = queueSharedTerminalPunch({
    terminal: { ...generation, lastSequence: row.sequence - 1, used: [] },
    ledger: createPunchSyncLedger({ workspaceId: expected.organization, workerId: expected.decision }),
  }, request, { ...generation, state: 'enabled', assignment },
  { status: 'verified_manual_confirmation', confirmedAction: request, assignment });
  return accepted.status === 'queued' ? accepted.state.ledger.entries[0]?.punch ?? null : null;
}

export async function confirmTerminal(scope: string, event: string, form: FormData) {
  const admission = await punchAdmission();
  if (!admission || admission.scope !== scope || (await terminalRoute(admission)) !== 'shared') return false;
  const operation = kind.safeParse(form.get('kind'));
  const password = form.get('password');
  if (!operation.success || form.get('attest') !== 'yes' || !z.uuid().safeParse(event).success
    || typeof password !== 'string' || !password || password.length > 1024) return false;
  const db = await createSessionClient();
  const args = { ...admission.args, p_event: event, p_kind: operation.data };
  const prepared = await db.rpc('review_attendance_v2_terminal_punch', { ...args, p_action: 'prepare' });
  const step = challenge.safeParse(prepared.data);
  if (prepared.error || !step.success || step.data.kind !== operation.data || step.data.eventId !== event
    || (await punchAdmission())?.scope !== scope) return false;
  const proof = await issueAttendanceV2PrivilegeDecisionReauth(password, {
    organizationId: args.p_org, decisionId: step.data.stepId, reviewId: step.data.reviewId,
  });
  if (!proof.token || (await punchAdmission())?.scope !== scope) return false;
  const candidate = terminalCandidate(step.data, {
    organization: args.p_org, decision: args.p_decision, event, kind: operation.data,
  });
  if (!candidate || !isAttendanceV2RuntimePermitted()) return false;
  const result = await db.rpc('review_attendance_v2_terminal_punch', {
    ...args, p_action: 'confirm', p_token: proof.token,
  });
  return !result.error && done.safeParse(result.data).success && (await punchAdmission())?.scope === scope;
}
