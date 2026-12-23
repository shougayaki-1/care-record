import 'server-only';

import { getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { sameCanonicalIdentity, validateCanonicalIdentityReceipt, type CanonicalIdentityReceipt } from '../identity-canonical/model';
import { evaluateAttendancePrivilegeUse, type AttendancePrivilegeReceipt, type AttendancePrivilegeUseInput } from '../privileged-delegation/privilegeUse';
import { containsPrivilegePeriod, isPrivilegeScope, privilegeId, privilegeVersion, samePrivilegeScope, snapshotPrivilegeScope,
  type AttendancePrivilegeScope } from '../privileged-delegation/privilegeScope';
import { checkPayrollCsvParity } from './checkPayrollCsvParity';
import type { PayrollOutputRow } from './finalOutputRows';
import type { PayrollExportPreflight } from './loadPayrollExportPreflight';

type Worker = Extract<AttendancePrivilegeScope, { kind: 'worker' }>;
export type WorkerPayrollExportSelection = Readonly<{ scope: Worker; templateId: string; format: 'csv' | 'excel' }>;
type Session = Readonly<{ id: string; sessionId: string }>;
type CurrentUse = Omit<AttendancePrivilegeUseInput, 'runtimePermitted' | 'phase' | 'operation' | 'channel' | 'origin'
  | 'nowJstDate' | 'nowEpochSeconds'>;
type ComparisonPins = Readonly<{
  publishedWebVersion: number; rulesVersion: number; resultVersion: number; templateVersion: number;
  formalApprovalVersion: number; artifactVersion: number; templateRevision: string; subjectRowId: string;
}>;
type CurrentAuthority = Readonly<{
  session: Session; interactiveBrowser: true;
  selection: WorkerPayrollExportSelection;
  subjectActorId: string; subjectIdentity: unknown;
  use: CurrentUse;
  pins: ComparisonPins;
}>;
type WebRow = Readonly<{
  source: 'published-web'; scope: Worker; complete: true;
  publishedWebVersion: number; rulesVersion: number; resultVersion: number; rows: readonly PayrollOutputRow[];
}>;
type OutputRow = Readonly<{
  source: 'approved-output'; scope: Worker; complete: true; template: unknown; templateId: string; format: 'csv';
  rulesVersion: number; resultVersion: number; templateVersion: number; templateRevision: string;
  formalApprovalVersion: number; artifactVersion: number; rows: readonly PayrollOutputRow[];
}>;

/** Ports require exact scoped, read-only providers. No native adapter exists. */
export type WorkerPayrollExportReaders = Readonly<{
  /** Live session, full #509 window, #510 privilege and immutable artifact issuance, atomically observed. */
  readCurrentAuthority: (selection: WorkerPayrollExportSelection, session: Session) => Promise<CurrentAuthority | null>;
  /** Independent publisher: its row scope and versions must come from its own issuance, not this query. */
  readPublishedWorker: (selection: WorkerPayrollExportSelection, session: Session, pins: ComparisonPins) => Promise<WebRow | null>;
  /** Independent approved candidate already issued for this worker/period; no creation or retrieval of a file. */
  readApprovedWorkerCandidate: (selection: WorkerPayrollExportSelection, session: Session, pins: ComparisonPins) => Promise<OutputRow | null>;
}>;

type Observation = Readonly<{
  session: Session; pins: ComparisonPins; canonical: CanonicalIdentityReceipt; decision: AttendancePrivilegeReceipt;
}>;
const unavailable = { state: 'unavailable' } as const;
const stale = { state: 'held', reason: 'stale-or-incomplete' } as const;

const tokyo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', calendar: 'gregory',
  numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' });
function clock() {
  const now = new Date();
  const parts = tokyo.formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return { nowJstDate: `${part('year')}-${part('month')}-${part('day')}`, nowEpochSeconds: Math.floor(now.getTime() / 1_000) };
}
function key(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 && value === value.trim();
}
function sameSession(a: Session | undefined, b: Session) {
  return a?.id === b.id && a.sessionId === b.sessionId;
}
function validPins(pins: ComparisonPins | undefined): pins is ComparisonPins {
  return !!pins && key(pins.templateRevision) && key(pins.subjectRowId) && [pins.publishedWebVersion, pins.rulesVersion,
    pins.resultVersion, pins.templateVersion, pins.formalApprovalVersion, pins.artifactVersion].every(privilegeVersion);
}
function samePins(a: ComparisonPins, b: ComparisonPins) {
  return a.publishedWebVersion === b.publishedWebVersion && a.rulesVersion === b.rulesVersion && a.resultVersion === b.resultVersion
    && a.templateVersion === b.templateVersion && a.formalApprovalVersion === b.formalApprovalVersion && a.artifactVersion === b.artifactVersion
    && a.templateRevision === b.templateRevision && a.subjectRowId === b.subjectRowId;
}

async function observe(selection: WorkerPayrollExportSelection, readers: WorkerPayrollExportReaders, previous?: Observation)
  : Promise<Observation | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const auth = await getAuthedUser();
  if (!isAttendanceV2RuntimePermitted() || !privilegeId(auth.id) || !key(auth.sessionId)) return null;
  const session = Object.freeze({ id: auth.id, sessionId: auth.sessionId });
  if (previous && !sameSession(previous.session, session)) return null;
  const fetched = await readers.readCurrentAuthority(selection, session);
  if (!isAttendanceV2RuntimePermitted() || !fetched) return null;
  const facts = structuredClone(fetched);
  const { scope } = selection;
  const use = facts.use;
  if (facts.interactiveBrowser !== true || !sameSession(facts.session, session) || !privilegeId(facts.subjectActorId)
    || !facts.selection || !samePrivilegeScope(facts.selection.scope, scope) || facts.selection.templateId !== selection.templateId
    || facts.selection.format !== selection.format || !scope.payrollContractId || !use?.target || use.actor?.actorId !== session.id
    || use.mode !== 'formal' || !samePrivilegeScope(use.target.scope, scope)
    || !containsPrivilegePeriod(use.target.authoritativePeriod, scope.period)) return null;

  const now = clock();
  const identity = validateCanonicalIdentityReceipt(facts.subjectIdentity, {
    organizationId: scope.organizationId, employerId: scope.employerId, staffId: scope.staffId,
    employmentContractId: scope.employmentContractId, payrollContractId: scope.payrollContractId,
    assignmentId: scope.assignmentId, date: scope.period.from,
  }, facts.subjectActorId, now.nowJstDate);
  if (identity.status !== 'available' || identity.receipt.personId !== scope.personId
    || (previous && !sameCanonicalIdentity(previous.canonical, identity.receipt))) return null;
  const { receipt: identityReceipt } = identity;
  const { employer, staff, employment, payroll, assignment, account, incidentVersion } = identityReceipt;
  const stamps = [employer, staff, employment, payroll, assignment];
  if (stamps.some(stamp => stamp.from > scope.period.from || (stamp.until !== null && stamp.until < scope.period.until))
    || [...stamps, account].some(stamp => Date.parse(stamp.approvedAt) > now.nowEpochSeconds * 1_000 + 999)) return null;
  const target = use.target.canonical;
  if (!target || target.employer !== employer.version || target.staff !== staff.version || target.employment !== employment.version
    || target.payroll !== payroll.version || target.assignment !== assignment.version || target.incident !== incidentVersion) return null;

  const decision = evaluateAttendancePrivilegeUse({ ...use, ...now, runtimePermitted: true,
    operation: 'payroll-export-formal', channel: 'web', origin: 'direct-human', phase: previous ? 'execute' : 'admit',
  }, previous?.decision);
  if (decision.status !== 'allowed' || decision.receipt.relation !== 'other' || decision.receipt.boundary !== 'formal-preflight') return null;
  const pins = facts.pins;
  if (!validPins(pins) || pins.resultVersion !== decision.receipt.resultVersion || pins.templateVersion !== decision.receipt.templateVersion
    || pins.formalApprovalVersion !== decision.receipt.formalApprovalVersion || pins.artifactVersion !== decision.receipt.artifactVersion
    || (previous && !samePins(previous.pins, pins))) return null;

  return { session, canonical: identityReceipt, decision: decision.receipt, pins: Object.freeze({
    publishedWebVersion: pins.publishedWebVersion, rulesVersion: pins.rulesVersion, resultVersion: pins.resultVersion,
    templateVersion: pins.templateVersion, formalApprovalVersion: pins.formalApprovalVersion, artifactVersion: pins.artifactVersion,
    templateRevision: pins.templateRevision, subjectRowId: pins.subjectRowId,
  }) };
}

function exactRow(batch: WebRow | OutputRow | null, scope: Worker, pins: ComparisonPins): boolean {
  return !!batch && batch.complete === true && samePrivilegeScope(batch.scope, scope) && batch.rulesVersion === pins.rulesVersion
    && batch.resultVersion === pins.resultVersion && Array.isArray(batch.rows) && batch.rows.length === 1
    && batch.rows[0]?.id === pins.subjectRowId;
}

/** One worker, one exact period; never use one grant to authorize an entire office or retrieve an artifact. */
export async function loadWorkerPayrollExportPreflight(input: WorkerPayrollExportSelection, readers?: WorkerPayrollExportReaders)
  : Promise<PayrollExportPreflight> {
  if (!readers || !isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    if (!input || !isPrivilegeScope(input.scope) || input.scope.kind !== 'worker' || !key(input.templateId)
      || (input.format !== 'csv' && input.format !== 'excel')) return unavailable;
    const copy = snapshotPrivilegeScope(input.scope);
    if (copy.kind !== 'worker' || !copy.payrollContractId) return unavailable;
    const scope = Object.freeze({ ...copy, period: Object.freeze(copy.period) });
    const selection = Object.freeze({ scope, templateId: input.templateId, format: input.format });
    const before = await observe(selection, readers);
    if (!before || !isAttendanceV2RuntimePermitted()) return unavailable;
    if (selection.format !== 'csv') return { state: 'held', reason: 'unverified-format' };
    const { pins, session } = before;
    const fetchedWeb = await readers.readPublishedWorker(selection, session, pins);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const web = structuredClone(fetchedWeb);
    if (!await observe(selection, readers, before) || !isAttendanceV2RuntimePermitted()) return unavailable;
    if (web?.source !== 'published-web' || !exactRow(web, scope, pins) || web.publishedWebVersion !== pins.publishedWebVersion) return stale;
    const fetchedOutput = await readers.readApprovedWorkerCandidate(selection, session, pins);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const output = structuredClone(fetchedOutput);
    if (!await observe(selection, readers, before) || !isAttendanceV2RuntimePermitted()) return unavailable;

    if (output?.source !== 'approved-output' || !exactRow(output, scope, pins) || output.formalApprovalVersion !== pins.formalApprovalVersion
      || output.templateId !== selection.templateId || output.templateVersion !== pins.templateVersion || output.templateRevision !== pins.templateRevision
      || output.artifactVersion !== pins.artifactVersion || output.format !== selection.format
      || fetchedWeb?.rows === fetchedOutput?.rows || fetchedWeb?.rows[0] === fetchedOutput?.rows[0]) return stale;
    return checkPayrollCsvParity(web.rows, output.rows, output.template, { id: selection.templateId, revision: pins.templateRevision });
  } catch {
    return unavailable;
  }
}
