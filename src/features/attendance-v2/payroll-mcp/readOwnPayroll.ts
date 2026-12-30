import 'server-only';
import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { evaluateAttendanceMcpConsent, type AttendanceMcpConsentInput } from './attendanceMcpConsent';

type Selection = AttendanceMcpConsentInput['requestedBinding'] & Readonly<{
  workspace: string; worker: string; publication: string;
}>;
type Evidence = Pick<ResolvedAttendanceAccess, 'actor' | 'target' | 'mode' | 'modeVersion' | 'resultVersion'>
  & Pick<AttendanceMcpConsentInput, 'consent' | 'capabilityEnabled'> & Readonly<{
    selection: Selection; ownWorker: string; selfPayrollEnabled: boolean;
    grantVersion: number; consentVersion: number; publicationCurrent: boolean;
  }>;
type Decision = Readonly<{ field: 'gross-yen'; allowed: boolean; grantVersion: number | null }>;

// The authority must lock session, grant, consent and publication until audit
// commits. No transport registration or fallback to the general settings grant.
export type PayrollTransaction = (selection: Selection, decide: (current: Evidence | null) => Decision) =>
  Promise<Readonly<{ receipt: Decision; grossYen?: number }> | null>;

export async function readOwnPayroll(context: Selection, transaction?: PayrollTransaction) {
  const unavailable = { state: 'unavailable' } as const;
  if (!transaction || !isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    const { actor, office, generation, connector, workspace, worker, publication } = context;
    if (![actor, office, connector, workspace, worker, publication].every(x => typeof x === 'string' && x && x.trim() === x)
      || !Number.isSafeInteger(generation) || generation < 1) return unavailable;
    const selection = Object.freeze({ actor, office, generation, connector, workspace, worker, publication });
    const decisions: Decision[] = [];
    const result = await transaction(selection, current => {
      const allowed = !!current && isAttendanceV2RuntimePermitted() && current.mode === 'formal'
        && current.selfPayrollEnabled === true && current.publicationCurrent === true && current.ownWorker === worker
        && [current.grantVersion, current.consentVersion, current.resultVersion, current.modeVersion]
          .every(v => Number.isSafeInteger(v) && v > 0)
        && (Object.keys(selection) as (keyof Selection)[]).every(k => selection[k] === current.selection[k])
        && evaluateAttendanceAccess({ ...current, channel: 'mcp', capability: 'view-own', projection: 'current',
          stage: { phase: 'admit' } }).sharedGate === 'passes'
        && evaluateAttendanceMcpConsent({ requestedBinding: selection, sharedGate: 'passes',
          operation: 'read', disclosure: 'payroll', capabilityEnabled: current.capabilityEnabled,
          consent: current.consent }).permittedByMcpConsent;
      const decision = Object.freeze({ field: 'gross-yen', allowed, grantVersion: current?.grantVersion ?? null } as const);
      decisions.push(decision);
      return decision;
    });
    if (!isAttendanceV2RuntimePermitted() || decisions.length !== 1 || !decisions[0].allowed
      || result?.receipt !== decisions[0] || typeof result.grossYen !== 'number'
      || !Number.isSafeInteger(result.grossYen) || result.grossYen < 0) return unavailable;
    return { state: 'available', grossYen: result.grossYen } as const;
  } catch { return unavailable; }
}
