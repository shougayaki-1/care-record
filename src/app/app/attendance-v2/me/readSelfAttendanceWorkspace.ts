import 'server-only';

import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';

/**
 * Resolves only the authenticated actor's stored workspace preference. This is
 * a selector, not permission to view attendance and never a staff identity.
 */
export async function readSelfAttendanceWorkspace(): Promise<Readonly<{
  actorId: string;
  organizationId: string;
}> | null> {
  try {
    const actor = await getAuthedUser();
    const client = await createSessionClient();
    const { data, error } = await client.from('profiles')
      .select('last_organization_id').eq('id', actor.id).maybeSingle();
    const organizationId = data?.last_organization_id;
    return error || !organizationId ? null : { actorId: actor.id, organizationId };
  } catch {
    return null;
  }
}
