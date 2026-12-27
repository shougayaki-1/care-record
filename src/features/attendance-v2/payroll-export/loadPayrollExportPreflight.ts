import 'server-only';

import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { checkPayrollCsvParity } from './checkPayrollCsvParity';
import { isSafePayrollCsvCell } from './csvTemplatePreview';
import { hasCanonicalFinalPayrollRows, type PayrollOutputRow } from './finalOutputRows';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';

type Scope = Readonly<{ workspaceId: string; officeId: string; periodKey: string }>;
export type PayrollExportSelection = Readonly<{
  // Resolved from the authenticated request by the server adapter.
  actorKey: string;
  scope: Scope;
  format: 'csv' | 'excel';
  templateId: string;
}>;

type RevisionPins = Readonly<{
  finalized: string;
  rules: string;
  template: string;
  formalApproval: string;
}>;

type FormalAccess = Pick<
  ResolvedAttendanceAccess,
  'mode' | 'modeVersion' | 'resultVersion' | 'actor' | 'target' |
  'separationPermits' | 'finalResultCurrent' | 'formalPayrollUseApproved'
> & Readonly<{ selection: PayrollExportSelection; grantVersion: number; pins: RevisionPins }>;

type RowBatchVersion = Pick<RevisionPins, 'finalized' | 'rules' | 'template'> & Readonly<{ scope: Scope }>;
type RowBatch<Source extends 'published-web' | 'approved-output'> = Readonly<{
  source: Source; complete: boolean; version: RowBatchVersion; rows: readonly PayrollOutputRow[];
}>;
type ApprovedOutputBatch = RowBatch<'approved-output'> & Readonly<{
  // From the output candidate's own issuance record, not copied from the request.
  approvalRevision: string;
}>;

export type PayrollExportPreflightAdapters = Readonly<{
  resolveCurrentFormalAccess: (selection: PayrollExportSelection) => Promise<FormalAccess | null>;
  // Each method must independently revalidate authority and the requested
  // versions as part of its source-specific authorized read. The checks here
  // are additional guards; they cannot make separate reads atomic.
  readFinalizedWebRows: (selection: PayrollExportSelection, pins: RevisionPins) => Promise<RowBatch<'published-web'> | null>;
  readApprovedOutputCandidate: (selection: PayrollExportSelection, pins: RevisionPins) => Promise<Readonly<{
    template: unknown;
    batch: ApprovedOutputBatch;
  }> | null>;
}>;

export type PayrollExportPreflight =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'held'; reason: 'unverified-format' | 'stale-or-incomplete' | 'unmatched-rows' | 'unsupported-template' | 'formatting' }>
  | Readonly<{ state: 'checked'; kind: 'canonical_csv_preflight'; rowCount: number; encoding: 'utf-8' | 'utf-8-bom' }>;

const unavailable = { state: 'unavailable' } as const;

function key(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function sameScope(left: Scope | undefined, right: Scope): boolean {
  return !!left && left.workspaceId === right.workspaceId && left.officeId === right.officeId && left.periodKey === right.periodKey;
}

function sameSelection(left: PayrollExportSelection | undefined, right: PayrollExportSelection): boolean {
  return !!left && left.actorKey === right.actorKey && sameScope(left.scope, right.scope) &&
    left.format === right.format && left.templateId === right.templateId;
}

function validPins(pins: RevisionPins | undefined): pins is RevisionPins {
  return !!pins && [pins.finalized, pins.rules, pins.template, pins.formalApproval].every(key);
}

function samePins(current: RevisionPins, prior: RevisionPins): boolean {
  return current.finalized === prior.finalized && current.rules === prior.rules && current.template === prior.template &&
    current.formalApproval === prior.formalApproval;
}

function currentBatch<Source extends 'published-web' | 'approved-output'>(
  batch: RowBatch<Source> | null | undefined, source: Source, scope: Scope, pins: RevisionPins,
): batch is RowBatch<Source> {
  return batch?.source === source && batch.complete === true && sameScope(batch.version?.scope, scope) && batch.version.finalized === pins.finalized &&
    batch.version.rules === pins.rules && batch.version.template === pins.template;
}

/** Runs the comparison and output-conversion checks only. No download, write or send capability. */
export async function loadPayrollExportPreflight(
  selection: PayrollExportSelection,
  adapters?: PayrollExportPreflightAdapters,
): Promise<PayrollExportPreflight> {
  if (!isAttendanceV2RuntimePermitted() || !adapters) return unavailable;
  try {
    const { actorKey, scope, format, templateId } = selection;
    if (!scope || ![actorKey, scope.workspaceId, scope.officeId, scope.periodKey, templateId].every(key) ||
        (format !== 'csv' && format !== 'excel')) return unavailable;
    const requested = Object.freeze({ actorKey, format, templateId, scope: Object.freeze({
      workspaceId: scope.workspaceId, officeId: scope.officeId, periodKey: scope.periodKey,
    }) });

    const access = await adapters.resolveCurrentFormalAccess(requested);
    if (!isAttendanceV2RuntimePermitted() || !access || !sameSelection(access.selection, requested) || !validPins(access.pins) ||
        !Number.isSafeInteger(access.grantVersion) || access.grantVersion <= 0) return unavailable;
    const admission = evaluateAttendanceAccess({ ...access, capability: 'export-formal', channel: 'web', stage: { phase: 'admit' } });
    if (admission.sharedGate !== 'passes' || admission.projection !== 'existing-scope') return unavailable;
    // No Excel renderer, target-product claim, converter or fallback into CSV.
    if (format !== 'csv') return { state: 'held', reason: 'unverified-format' };

    const pins = Object.freeze({ finalized: access.pins.finalized, rules: access.pins.rules,
      template: access.pins.template, formalApproval: access.pins.formalApproval });
    const { modeVersion, resultVersion, grantVersion } = access;
    const stillAllowed = async (): Promise<boolean> => {
      if (!isAttendanceV2RuntimePermitted()) return false;
      const current = await adapters.resolveCurrentFormalAccess(requested);
      if (!isAttendanceV2RuntimePermitted() || !current || !sameSelection(current.selection, requested) || current.grantVersion !== grantVersion ||
          !validPins(current.pins) || !samePins(current.pins, pins)) return false;
      const execution = evaluateAttendanceAccess({ ...current, capability: 'export-formal', channel: 'web',
        stage: { phase: 'execute', expectedModeVersion: modeVersion, expectedResultVersion: resultVersion } });
      return execution.sharedGate === 'passes' && execution.projection === 'existing-scope';
    };

    const fetchedWeb = await adapters.readFinalizedWebRows(requested, pins);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const webRowsReference = fetchedWeb?.rows;
    const webFinal = structuredClone(fetchedWeb);
    // Check permission before distinguishing invalid evidence. Never request
    // the other source after observed loss of authority or invalid Web proof.
    if (!await stillAllowed() || !isAttendanceV2RuntimePermitted()) return unavailable;
    if (!currentBatch(webFinal, 'published-web', requested.scope, pins)) return { state: 'held', reason: 'stale-or-incomplete' };
    if (!hasCanonicalFinalPayrollRows(webFinal.rows)) return { state: 'held', reason: 'unmatched-rows' };
    // Every supported CSV layout requires the original record ID unmodified.
    // Precision and other layout-dependent checks still need the candidate.
    if (!webFinal.rows.every(row => isSafePayrollCsvCell(row.id))) return { state: 'held', reason: 'formatting' };

    const fetchedCandidate = await adapters.readApprovedOutputCandidate(requested, pins);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const candidateRowsReference = fetchedCandidate?.batch?.rows;
    const candidate = structuredClone(fetchedCandidate);
    if (!await stillAllowed() || !isAttendanceV2RuntimePermitted()) return unavailable;

    const output = candidate?.batch;
    if (!currentBatch(output, 'approved-output', requested.scope, pins) ||
        output.approvalRevision !== pins.formalApproval || webRowsReference === candidateRowsReference) {
      return { state: 'held', reason: 'stale-or-incomplete' };
    }
    return checkPayrollCsvParity(webFinal.rows, output.rows, candidate?.template, { id: templateId, revision: pins.template });
  } catch {
    return unavailable;
  }
}
