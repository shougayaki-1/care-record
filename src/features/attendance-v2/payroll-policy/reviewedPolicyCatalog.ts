import 'server-only';

import type { PolicyReviewSnapshot, ReviewedPolicyProposal } from '@/lib/attendance/policy-review/reviewPolicyDiff';
import type { PayrollPolicySelection } from './loadPayrollPolicyReview';

export type ReviewPins = Readonly<{
  settings: string; proposal: string; document: string; documentRevision: string; catalog: string;
}>;

export type CatalogBinding = PayrollPolicySelection & ReviewPins & Readonly<{
  modeVersion: number; resultVersion: number; grantVersion: number;
}>;

type FieldType = PolicyReviewSnapshot['fields'][number]['type'];
type CatalogField = Readonly<{ key: string; label: string; type: FieldType; clauses: readonly string[] }>;
type ScopeLabels = Readonly<{ office: string; settings: string; document: string }>;

/** Independent server-side publication. Contains neither current nor proposed values. */
export type ReviewedPolicyCatalog = Readonly<{
  status: 'approved-non-sensitive';
  binding: CatalogBinding;
  scopeLabels: ScopeLabels;
  fields: readonly CatalogField[];
}>;

export function matchesCatalogBinding(catalog: ReviewedPolicyCatalog | null, expected: CatalogBinding):
  catalog is ReviewedPolicyCatalog {
  return catalog?.status === 'approved-non-sensitive' && !!catalog.binding
    && (Object.keys(expected) as (keyof CatalogBinding)[]).every(key => catalog.binding[key] === expected[key]);
}

function sameType(expected: FieldType, observed: FieldType) {
  switch (expected.kind) {
    case 'boolean': return observed.kind === 'boolean';
    case 'number': return observed.kind === 'number' && expected.canonicalUnit === observed.canonicalUnit;
    case 'choice': return observed.kind === 'choice' && Array.isArray(expected.choices)
      && expected.choices.length === observed.choices.length
      && observed.choices.every((choice, index) => choice === expected.choices[index]);
    default: return false;
  }
}

/** Run after reviewPolicyDiff has validated the complete snapshot and its scalar values. */
export function matchesReviewedPolicyCatalog(
  catalog: ReviewedPolicyCatalog, current: PolicyReviewSnapshot, proposal: ReviewedPolicyProposal,
  labels: ReadonlyMap<string, string>, scope: ScopeLabels, validReference: (value: unknown) => boolean,
): boolean {
  const approved = catalog.scopeLabels;
  if (!approved || approved.office !== scope.office || approved.settings !== scope.settings
      || approved.document !== scope.document || !Array.isArray(catalog.fields)
      || catalog.fields.length !== current.fields.length || labels.size !== current.fields.length) return false;

  const fields = new Map<string, CatalogField>();
  const names = new Set<string>();
  for (const field of catalog.fields) {
    if (!field || !field.type || !labels.has(field.key) || labels.get(field.key) !== field.label
        || fields.has(field.key) || !Array.isArray(field.clauses)
        || !field.clauses.every(validReference) || new Set(field.clauses).size !== field.clauses.length) return false;
    const name = field.label.normalize('NFKC').replace(/\s+/g, '');
    if (!name || names.has(name)) return false;
    names.add(name);
    fields.set(field.key, field);
  }
  for (const field of current.fields) {
    const trusted = fields.get(field.key);
    if (!trusted || !sameType(trusted.type, field.type)) return false;
  }
  for (const entry of proposal.entries) {
    const trusted = fields.get(entry.key);
    // Unknown proposals only produce an anonymous question, never a display row.
    if (!trusted) continue;
    if (entry.clause == null || (typeof entry.clause === 'string' && !entry.clause.trim())) continue;
    if (!trusted.clauses.includes(entry.clause)) return false;
    if (trusted.type.kind === 'choice' && entry.kind === 'reviewed'
        && (typeof entry.candidate !== 'string' || !trusted.type.choices.includes(entry.candidate))) return false;
  }
  return true;
}
