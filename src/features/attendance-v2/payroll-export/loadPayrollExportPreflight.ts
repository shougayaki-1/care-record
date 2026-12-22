import 'server-only';

import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { formatCanonicalPayrollCsvPreview, inspectCanonicalPayrollCsvTemplate } from './csvTemplatePreview';
import { compareFinalPayrollRows, type PayrollOutputRow } from './finalOutputRows';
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
  // Each method independently applies source-specific RLS/provenance and never
  // substitutes a browser proposal or caches the other method's rows.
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
    const webFinal = await adapters.readFinalizedWebRows(requested, pins);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const candidate = await adapters.readApprovedOutputCandidate(requested, pins);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const current = await adapters.resolveCurrentFormalAccess(requested);
    if (!isAttendanceV2RuntimePermitted() || !current || !sameSelection(current.selection, requested) || current.grantVersion !== grantVersion ||
        !validPins(current.pins) || !samePins(current.pins, pins)) return unavailable;
    const execution = evaluateAttendanceAccess({ ...current, capability: 'export-formal', channel: 'web',
      stage: { phase: 'execute', expectedModeVersion: modeVersion, expectedResultVersion: resultVersion } });
    if (execution.sharedGate !== 'passes' || execution.projection !== 'existing-scope') return unavailable;

    const output = candidate?.batch;
    if (!currentBatch(webFinal, 'published-web', requested.scope, pins) ||
        !currentBatch(output, 'approved-output', requested.scope, pins) ||
        output.approvalRevision !== pins.formalApproval || webFinal.rows === output.rows) {
      return { state: 'held', reason: 'stale-or-incomplete' };
    }
    const rows = compareFinalPayrollRows(webFinal.rows, output.rows);
    if (!rows) return { state: 'held', reason: 'unmatched-rows' };

    const layout = inspectCanonicalPayrollCsvTemplate(candidate?.template);
    if (layout.status !== 'layout_checked' || layout.template.templateId !== templateId || layout.template.revision !== pins.template) {
      return { state: 'held', reason: 'unsupported-template' };
    }
    for (const row of rows) {
      if (formatCanonicalPayrollCsvPreview(layout.template, row).status !== 'preview_only') {
        return { state: 'held', reason: 'formatting' };
      }
    }
    // No rows, amounts, IDs, versions, file content or raw failures leave the service.
    return { state: 'checked', kind: 'canonical_csv_preflight', rowCount: rows.length, encoding: layout.template.encoding };
  } catch {
    return unavailable;
  }
}
