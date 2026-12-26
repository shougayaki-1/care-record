import 'server-only';

import { reviewPolicyDiff, type PolicyReviewSnapshot, type ReviewedPolicyProposal } from '@/lib/attendance/policy-review/reviewPolicyDiff';
import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { matchesCatalogBinding, matchesReviewedPolicyCatalog, type CatalogBinding, type ReviewedPolicyCatalog, type ReviewPins } from './reviewedPolicyCatalog';

export type PayrollPolicySelection = Readonly<{
  /** Server-only authenticated actor; never accepted from a browser payload. */
  actorKey: string;
  workspaceId: string;
  officeId: string;
  effectiveOn: string;
}>;

type DisplayedRevision = Readonly<{ version: string; label: string }>;
type DisplayedScope = Readonly<{ officeId: string; label: string }>;
type ComparisonLabels = Readonly<{ office: string; settings: string; document: string }>;
type ConfigurationAccess = Pick<ResolvedAttendanceAccess, 'mode' | 'modeVersion' | 'resultVersion' | 'actor' | 'target'>
  & Readonly<{ selection: PayrollPolicySelection; grantVersion: number; pins: ReviewPins }>;

export type PayrollPolicyReviewAdapters = Readonly<{
  resolveCurrentConfigurationAccess: (selection: PayrollPolicySelection) => Promise<ConfigurationAccess | null>;
  /** Read independently of both settings and the candidate. Never construct this from either payload. */
  readApprovedPolicyCatalog: (binding: CatalogBinding) => Promise<ReviewedPolicyCatalog | null>;
  /** Scoped server-side/RLS read of already interpreted, human-reviewed clause candidates. */
  readVersionedPolicyCandidate: (selection: PayrollPolicySelection, pins: ReviewPins) => Promise<Readonly<{
    current: PolicyReviewSnapshot;
    proposal: ReviewedPolicyProposal;
    proposalRevision: string;
    fieldLabels: readonly Readonly<{ key: string; label: string }>[];
    display: Readonly<{ office: DisplayedScope; settings: DisplayedRevision; document: DisplayedRevision }>;
  }> | null>;
}>;

type Review = Exclude<ReturnType<typeof reviewPolicyDiff>, { kind: 'held' }>;
type Row = Review['rows'][number];
type IssueReason = Review['issues'][number]['reason'];
type ComparisonRow = Pick<Row, 'current' | 'difference' | 'clauses' | 'valueKind' | 'canonicalUnit'> & Readonly<{ label: string }>;

export type PayrollPolicyReviewView =
  | Readonly<{ state: 'unavailable' | 'held' }>
  | Readonly<{
      state: 'review';
      effectiveOn: string;
      scopeLabels: ComparisonLabels;
      rows: readonly ComparisonRow[];
      questions: readonly Readonly<{ label?: string; reason: IssueReason }>[];
    }>;

const unavailable = { state: 'unavailable' } as const;
const held = { state: 'held' } as const;
const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);

export function isPayrollPolicyReviewDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function sameSelection(a: PayrollPolicySelection | undefined, b: PayrollPolicySelection) {
  return a?.actorKey === b.actorKey && a.workspaceId === b.workspaceId && a.officeId === b.officeId && a.effectiveOn === b.effectiveOn;
}

function validPins(p: ReviewPins | undefined): p is ReviewPins {
  return !!p && [p.settings, p.proposal, p.document, p.documentRevision, p.catalog].every(id);
}

function samePins(a: ReviewPins, b: ReviewPins) {
  return a.settings === b.settings && a.proposal === b.proposal && a.document === b.document && a.documentRevision === b.documentRevision && a.catalog === b.catalog;
}

function officeScope(s: PolicyReviewSnapshot['scope'] | undefined, target: PayrollPolicySelection) {
  return !!s && s.workspaceId === target.workspaceId && s.level === 'office' && s.scopeId === target.officeId;
}

function safeLabel(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.trim() === value &&
    value.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(value);
}

function referenceHidden(value: string, internalReferences: readonly string[]): boolean {
  const normalized = value.normalize('NFC').toLowerCase();
  return internalReferences.every(reference => !normalized.includes(reference.toLowerCase()));
}

function safeScopeLabels(
  display: NonNullable<Awaited<ReturnType<PayrollPolicyReviewAdapters['readVersionedPolicyCandidate']>>>['display'] | undefined,
  request: PayrollPolicySelection,
  pins: ReviewPins,
  internalReferences: readonly string[],
): ComparisonLabels | null {
  if (!display || display.office?.officeId !== request.officeId ||
      display.settings?.version !== pins.settings || display.document?.version !== pins.documentRevision) return null;
  const labels = { office: display.office.label, settings: display.settings.label, document: display.document.label };
  // Human labels are separate from the internal identifiers used to verify scope/revisions.
  return Object.values(labels).every(value => safeLabel(value) && referenceHidden(value, internalReferences)) ? labels : null;
}

function validLabels(labels: readonly Readonly<{ key: string; label: string }>[], internalReferences: readonly string[]) {
  if (!Array.isArray(labels)) return null;
  const out = new Map<string, string>();
  for (const field of labels) {
    if (!field || !id(field.key) || !safeLabel(field.label) ||
        !referenceHidden(field.label, internalReferences) || out.has(field.key)) return null;
    out.set(field.key, field.label);
  }
  return out;
}

function hidesInternalReferences(row: Row, internalReferences: readonly string[]): boolean {
  const values = [
    ...row.clauses, row.canonicalUnit,
    row.current.kind === 'set' ? row.current.value : undefined,
    'candidate' in row.difference ? row.difference.candidate : undefined,
  ];
  return values.every(value => typeof value !== 'string' || referenceHidden(value, internalReferences));
}

/** Current office-scoped dry-run only: no parsing, approval, apply, storage or official calculation. */
export async function loadPayrollPolicyReview(
  selection: PayrollPolicySelection,
  adapters?: PayrollPolicyReviewAdapters,
): Promise<PayrollPolicyReviewView> {
  if (!isAttendanceV2RuntimePermitted() || !adapters) return unavailable;
  try {
    const { actorKey, workspaceId, officeId, effectiveOn } = selection;
    if (![actorKey, workspaceId, officeId].every(id) || !isPayrollPolicyReviewDate(effectiveOn)) return unavailable;
    const request = Object.freeze({ actorKey, workspaceId, officeId, effectiveOn });
    const access = await adapters.resolveCurrentConfigurationAccess(request);
    if (!isAttendanceV2RuntimePermitted() || !access || !sameSelection(access.selection, request) || !validPins(access.pins) ||
        !Number.isSafeInteger(access.grantVersion) || access.grantVersion <= 0) return unavailable;
    const entry = evaluateAttendanceAccess({ ...access, capability: 'configure', channel: 'web', stage: { phase: 'admit' } });
    if (entry.sharedGate !== 'passes' || entry.projection !== 'existing-scope') return unavailable;

    const { mode, modeVersion, resultVersion, grantVersion } = access;
    const pins = Object.freeze({ settings: access.pins.settings, proposal: access.pins.proposal,
      document: access.pins.document, documentRevision: access.pins.documentRevision, catalog: access.pins.catalog });
    const stillAuthorized = (latest: ConfigurationAccess | null) => {
      if (!isAttendanceV2RuntimePermitted() || !latest || !sameSelection(latest.selection, request) ||
          latest.mode !== mode || latest.grantVersion !== grantVersion ||
          !validPins(latest.pins) || !samePins(latest.pins, pins)) return false;
      const gate = evaluateAttendanceAccess({ ...latest, capability: 'configure', channel: 'web',
        stage: { phase: 'execute', expectedModeVersion: modeVersion, expectedResultVersion: resultVersion } });
      return gate.sharedGate === 'passes' && gate.projection === 'existing-scope';
    };
    const binding = Object.freeze({ ...request, ...pins, modeVersion, resultVersion, grantVersion });
    const catalog = structuredClone(await adapters.readApprovedPolicyCatalog(binding));
    if (!isAttendanceV2RuntimePermitted() || !stillAuthorized(await adapters.resolveCurrentConfigurationAccess(request))) return unavailable;
    if (!matchesCatalogBinding(catalog, binding)) return held;
    const input = structuredClone(await adapters.readVersionedPolicyCandidate(request, pins));
    if (!isAttendanceV2RuntimePermitted() || !stillAuthorized(await adapters.resolveCurrentConfigurationAccess(request))) return unavailable;

    if (!input || !officeScope(input.current?.scope, request) || !officeScope(input.proposal?.scope, request) ||
        input.current.effectiveOn !== effectiveOn || input.proposal.effectiveOn !== effectiveOn ||
        input.proposalRevision !== pins.proposal || input.current.settingsVersion !== pins.settings ||
        input.proposal.expectedSettingsVersion !== pins.settings ||
        input.proposal.documentId !== pins.document || input.proposal.documentVersion !== pins.documentRevision) return held;
    const result = reviewPolicyDiff(input.current, input.proposal);
    if (result.kind === 'held') return held;

    const internalReferences = [request.actorKey, request.workspaceId, request.officeId, pins.settings, pins.proposal,
      pins.document, pins.documentRevision, pins.catalog];
    const labels = validLabels(input.fieldLabels, internalReferences);
    const scopeLabels = safeScopeLabels(input.display, request, pins, internalReferences);
    if (!labels || !scopeLabels || !matchesReviewedPolicyCatalog(catalog, input.current, input.proposal, labels, scopeLabels, id)
        || result.rows.some(row => !labels.has(row.key) || !hidesInternalReferences(row, internalReferences))) return held;
    // Keep the clarification, but do not show values or other clause references for an unsubstantiated item.
    const missing = new Set(result.issues.filter(issue => issue.reason === 'missing-clause').map(issue => issue.key));
    const visible = result.rows.filter(row => !missing.has(row.key));
    return { state: 'review', effectiveOn, scopeLabels, rows: visible.map((row) => ({
      label: labels.get(row.key)!,
      current: row.current, difference: row.difference, clauses: row.clauses,
      valueKind: row.valueKind, ...(row.canonicalUnit === undefined ? {} : { canonicalUnit: row.canonicalUnit }),
    })), questions: result.issues.map(({ key, reason }) => {
      const label = key !== null && reason !== 'unknown-setting' ? labels.get(key) : undefined;
      return { reason, ...(label ? { label } : {}) };
    }) };
  } catch {
    return unavailable;
  }
}
