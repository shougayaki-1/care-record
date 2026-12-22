import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { evaluateAttendanceAccess, type AttendanceReadProjection } from './accessPolicy';
import { isAttendanceV2RuntimePermitted } from './runtimeSwitch';

const projection = z.enum(['historical', 'comparison', 'current']);
const safeVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const request = z.strictObject({ organizationId: z.uuid(), projection });
const context = z.strictObject({
  organizationId: z.uuid(),
  actorId: z.uuid(),
  staffId: z.uuid(),
  projection,
  mode: z.enum(['comparison', 'formal', 'normal-stop']),
  modeVersion: safeVersion,
  grantVersion: safeVersion,
});

export type AttendanceV2SelfContext = Readonly<z.infer<typeof context>>;
export type AttendanceV2SelfContextResult =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'available-context' } & AttendanceV2SelfContext>;

/**
 * Admit a prospective self read using the browser session. This is not an
 * authorization receipt for any business payload. The eventual data RPC must
 * check scope, session, grants and versions again as part of its own read.
 * Neither actor nor staff can be supplied by its caller.
 */
export async function readAttendanceV2SelfContext(input: Readonly<{
  organizationId: string;
  projection: AttendanceReadProjection;
}>): Promise<AttendanceV2SelfContextResult> {
  if (!isAttendanceV2RuntimePermitted()) return { status: 'unavailable' };

  try {
    const parsed = request.safeParse(input);
    if (!parsed.success) return { status: 'unavailable' };
    const selection = parsed.data; // Own the inputs before the async browser/DB reads.
    const verified = await getAuthedUser();
    const db = await createSessionClient();
    const { data, error } = await db.rpc('read_attendance_v2_self_context', {
      p_organization_id: selection.organizationId,
      p_projection: selection.projection,
    });
    if (error) return { status: 'unavailable' };

    const facts = context.safeParse(data);
    if (!facts.success) return { status: 'unavailable' };
    const current = facts.data;
    if (current.organizationId !== selection.organizationId || current.actorId !== verified.id ||
        current.projection !== selection.projection) return { status: 'unavailable' };

    const decision = evaluateAttendanceAccess({
      channel: 'web', capability: 'view-own', mode: current.mode,
      projection: current.projection, modeVersion: current.modeVersion,
      // Admission reads no business result. Future data reads must supply and
      // independently recheck a real result version; this placeholder never leaves here.
      resultVersion: 0, stage: { phase: 'admit' },
      // The authenticated RPC returns a row only for these affirmative facts.
      actor: { active: true, officeMembership: true, grants: ['view-own'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: true },
    });
    return decision.sharedGate === 'passes'
      ? { status: 'available-context', ...current }
      : { status: 'unavailable' };
  } catch {
    // Missing deployment/schema/session, failed transport and denied read are
    // intentionally indistinguishable. No payload, log or fallback escapes.
    return { status: 'unavailable' };
  }
}
