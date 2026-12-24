import 'server-only';

import { z } from 'zod';

const uuid = z.uuid();
const sessionActor = z.object({ id: uuid, sessionId: uuid });
const preference = z.strictObject({ last_organization_id: uuid });
const scope = z.strictObject({ actorId: uuid, organizationId: uuid, sessionId: uuid });

export type SetupBrowserScope = Readonly<z.infer<typeof scope>>;

export function parseSetupBrowserScope(value: unknown): SetupBrowserScope | null {
  const parsed = scope.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function sameSetupBrowserScope(a: SetupBrowserScope, b: SetupBrowserScope | null): boolean {
  return b !== null && a.actorId === b.actorId && a.organizationId === b.organizationId && a.sessionId === b.sessionId;
}

/** Browser cookie authentication and that actor's selected workspace. This is
 * not a setup grant, role membership, mode admission or evidence about a case.
 */
export async function readSetupBrowserScope(permitted: () => boolean): Promise<SetupBrowserScope | null> {
  if (!permitted()) return null;
  try {
    const { getAuthedUser, createSessionClient } = await import('@/utils/supabase/auth');
    if (!permitted()) return null;
    const actor = sessionActor.safeParse(await getAuthedUser());
    if (!actor.success || !permitted()) return null;
    const client = await createSessionClient();
    if (!permitted()) return null;
    const { data, error } = await client.from('profiles').select('last_organization_id').eq('id', actor.data.id).maybeSingle();
    if (error || !permitted()) return null;
    const selected = preference.safeParse(data);
    if (!selected.success) return null;
    return { actorId: actor.data.id, sessionId: actor.data.sessionId, organizationId: selected.data.last_organization_id };
  } catch {
    return null;
  }
}
