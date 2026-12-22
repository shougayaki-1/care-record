import 'server-only';

import { z } from 'zod';
import { jstCivilDate } from './formerAccess';

const inputSchema = z.strictObject({
  organizationId: z.uuid(), employerId: z.uuid(), staffId: z.uuid(),
  releaseId: z.uuid(), resultVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type FormerPublicationSelection = z.infer<typeof inputSchema>;
const epoch = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sqlEntitlementSchema = z.strictObject({
  grantVersion: epoch, releaseVersion: epoch, basisVersion: epoch,
  accountVersion: epoch, actorAuthorityVersion: epoch, authorizationDate: z.iso.date(),
  incidentVersion: epoch.nullable(), untilExclusive: z.iso.date(),
});
type Entitlement = z.infer<typeof sqlEntitlementSchema>;
type Session = Readonly<{ actorId: string; sessionVersion: number }>;
type Mode = Readonly<{
  organizationId: string;
  name: 'off' | 'comparison' | 'formal' | 'normal-stop' | 'emergency-stop';
  version: number;
}>;
type Dependencies = Readonly<{
  isEnabled(): boolean;
  now(): Date;
  readLiveWebSession(): Promise<Session | null>;
  readScopedMode(organizationId: string, session: Session): Promise<Mode | null>;
  // Must use a private, scope-authorized receipt from the DB. A normal
  // organization membership or caller-supplied person ID cannot back it.
  readEntitlement(scope: FormerPublicationSelection, session: Session): Promise<unknown>;
}>;
export type FormerPublicationView = Readonly<
  { status: 'available'; viewUntilExclusive: string } | { status: 'unavailable' }
>;
const unavailable = { status: 'unavailable' } as const;

function validMode(mode: Mode | null, organizationId: string): mode is Mode {
  return mode !== null && mode.organizationId === organizationId &&
    (mode.name === 'formal' || mode.name === 'normal-stop') && epoch.safeParse(mode.version).success;
}
function sameEntitlement(a: Entitlement, b: Entitlement): boolean {
  return a.grantVersion === b.grantVersion && a.releaseVersion === b.releaseVersion &&
    a.basisVersion === b.basisVersion && a.accountVersion === b.accountVersion &&
    a.actorAuthorityVersion === b.actorAuthorityVersion && a.authorizationDate === b.authorizationDate &&
    a.incidentVersion === b.incidentVersion && a.untilExclusive === b.untilExclusive;
}

/** Safe receipt-only server projection. Does not fetch an amount, artifact, or correction. */
export async function readFormerAttendancePublication(
  value: unknown,
  deps: Dependencies,
): Promise<FormerPublicationView> {
  try {
    if (deps.isEnabled() !== true) return unavailable;
    const parsed = inputSchema.safeParse(value);
    if (!parsed.success) return unavailable;
    const scope = Object.freeze({ ...parsed.data });
    const live = await deps.readLiveWebSession();
    if (deps.isEnabled() !== true || live === null || !z.uuid().safeParse(live.actorId).success ||
      !epoch.safeParse(live.sessionVersion).success) return unavailable;
    const session = Object.freeze({ ...live });
    const mode = await deps.readScopedMode(scope.organizationId, session);
    if (deps.isEnabled() !== true || !validMode(mode, scope.organizationId)) return unavailable;
    const firstMode = Object.freeze({ ...mode });
    const first = sqlEntitlementSchema.safeParse(await deps.readEntitlement(scope, session));
    if (deps.isEnabled() !== true || !first.success) return unavailable;
    const freshSession = await deps.readLiveWebSession();
    if (deps.isEnabled() !== true || freshSession?.actorId !== session.actorId ||
      freshSession.sessionVersion !== session.sessionVersion) return unavailable;
    const last = sqlEntitlementSchema.safeParse(await deps.readEntitlement(scope, session));
    if (deps.isEnabled() !== true || !last.success || !sameEntitlement(first.data, last.data)) return unavailable;
    const lastMode = await deps.readScopedMode(scope.organizationId, session);
    if (deps.isEnabled() !== true || !validMode(lastMode, scope.organizationId) ||
      lastMode.name !== firstMode.name || lastMode.version !== firstMode.version) return unavailable;
    const finalSession = await deps.readLiveWebSession();
    const today = jstCivilDate(deps.now());
    if (deps.isEnabled() !== true || finalSession?.actorId !== session.actorId ||
      finalSession.sessionVersion !== session.sessionVersion || today === null || today !== last.data.authorizationDate ||
      today >= last.data.untilExclusive) return unavailable;
    // Never serialize any account, employer, grant, release, or basis ID.
    return { status: 'available', viewUntilExclusive: last.data.untilExclusive };
  } catch {
    return unavailable;
  }
}
