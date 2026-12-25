import 'server-only';

import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';

/**
 * Resolves only the authenticated actor's stored workspace preference. This is
 * a selector, not permission to view attendance and never a staff identity.
 */
async function readWorkspace(requireSession: boolean): Promise<Readonly<{
  actorId: string;
  organizationId: string;
  sessionId: string;
}> | null> {
  try {
    const actor = await getAuthedUser();
    if (requireSession && !actor.sessionId) return null;
    const client = await createSessionClient();
    const { data, error } = await client.from('profiles')
      .select('last_organization_id').eq('id', actor.id).maybeSingle();
    const organizationId = data?.last_organization_id;
    return error || !organizationId ? null : { actorId: actor.id, organizationId, sessionId: actor.sessionId };
  } catch {
    return null;
  }
}

/** The monthly self source page requires the same authenticated session
 * before and after its explicitly selected single-day read. */
export async function readSelfAttendanceActiveWorkspace() {
  return readWorkspace(true);
}

/** Preserve the existing actor/workspace-only projection for other routes. */
export async function readSelfAttendanceWorkspace(): Promise<Readonly<{
  actorId: string;
  organizationId: string;
}> | null> {
  const selected = await readWorkspace(false);
  return selected ? { actorId: selected.actorId, organizationId: selected.organizationId } : null;
}
