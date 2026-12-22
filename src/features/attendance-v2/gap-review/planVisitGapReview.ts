import type { applySyntheticException } from '../synthetic/exceptionReview';

type Span = Readonly<{ startSecond: number; endSecond: number }>;
type Scope = Readonly<{ tenantId: string; organizationId: string; employerId: string; staffId: string }>;
type VisitPin = Readonly<{ id: string; revision: string }>;
type Visit = VisitPin & Span & Readonly<{
  scope: Scope;
  source: 'confirmed_visit_interval' | 'estimate' | 'unknown';
}>;

type TemplateCategory = 'travel' | 'standby' | 'break' | 'other';
type Template = Readonly<{
  id: string;
  revision: string;
  category: TemplateCategory;
  active: boolean;
}>;
type Templates = Readonly<{
  scope: Scope;
  revision: string;
  categories: readonly Template[];
  shortGapPolicy: Readonly<{ maxSeconds: number; travelTemplateId: string }> | null;
}>;

type Current = Readonly<{
  scope: Scope;
  // Opaque internal key for the exact office/staff exception inventory.
  exceptionScopeKey: string;
  readRevision: string;
  templateRevision: string;
  previous: VisitPin;
  next: VisitPin;
  observationRevision: string;
  observationGeneration: number;
  dueSecond: number | null;
  priority: 'routine' | 'urgent';
}>;
type Observed = Readonly<{
  scope: Scope;
  readRevision: string;
  previous: Visit;
  next: Visit;
  gapEvidence: 'complete_unconfirmed' | 'incomplete' | 'already_classified';
}>;

export type VisitGapReviewInput = Readonly<{
  enabled?: boolean;
  // Only an already-authorized adapter may supply these independent current
  // facts and the same-read adjacency/completeness evidence.
  expected: Current;
  observed: Observed | null;
  templates: Templates | null;
  manualProposal?: Readonly<{
    observationRevision: string;
    templateRevision: string;
    segments: readonly (Span & Readonly<{ templateId: string; templateRevision: string }>)[];
  }>;
}>;

type ProposalSegment = Span & Readonly<{ templateId: string; templateRevision: string; category: TemplateCategory }>;
type ReviewObservation = Extract<Parameters<typeof applySyntheticException>[1], { action: 'observe' }>['observation'];
type HoldReason = 'current-unproved' | 'source-unproved' | 'scope-mismatch' | 'templates-unproved' | 'proposal-invalid';
type Result =
  | Readonly<{ status: 'disabled' | 'not-an-unconfirmed-gap' }>
  | Readonly<{ status: 'held'; reason: HoldReason }>
  | Readonly<{
    status: 'review-required';
    gap: Span;
    proposal:
      | Readonly<{ kind: 'unclassified'; reason: 'no-candidate-policy' | 'outside-candidate-policy' }>
      | Readonly<{ kind: 'travel-candidate' | 'manual-candidate'; segments: readonly ProposalSegment[] }>;
    exception: ReviewObservation;
  }>;

const fields = ['tenantId', 'organizationId', 'employerId', 'staffId'] as const;
const categories: readonly TemplateCategory[] = ['travel', 'standby', 'break', 'other'];
const DAY_SECONDS = 86_400;
const JST_SECONDS = 9 * 3_600;
const hasKey = (key: unknown): key is string => typeof key === 'string' && key.length > 0 && key === key.trim();
const held = (reason: HoldReason): Result => ({ status: 'held', reason });

function validScope(scope: Scope | undefined): boolean {
  return !!scope && fields.every(key => hasKey(scope[key]));
}
function sameScope(a: Scope, b: Scope | undefined): boolean {
  return validScope(a) && !!b && fields.every(key => a[key] === b[key]);
}
function sameVisit(expected: VisitPin, observed: Visit | undefined): observed is Visit {
  return !!observed && expected.id === observed.id && expected.revision === observed.revision
    && Number.isSafeInteger(observed.startSecond) && Number.isSafeInteger(observed.endSecond)
    && observed.startSecond < observed.endSecond && observed.source === 'confirmed_visit_interval';
}
function isCurrent(value: Current): boolean {
  return !!value && validScope(value.scope) && hasKey(value.exceptionScopeKey)
    && hasKey(value.readRevision) && hasKey(value.templateRevision) && hasKey(value.observationRevision)
    && hasKey(value.previous?.id) && hasKey(value.next?.id) && value.previous.id !== value.next.id
    && hasKey(value.previous?.revision) && hasKey(value.next?.revision)
    && Number.isSafeInteger(value.observationGeneration) && value.observationGeneration >= 1
    && (value.dueSecond === null || Number.isSafeInteger(value.dueSecond))
    && (value.priority === 'routine' || value.priority === 'urgent');
}
function getTemplates(expected: Current, observed: Templates | null): Map<string, Template> | null {
  if (!observed || !sameScope(expected.scope, observed.scope) || observed.revision !== expected.templateRevision
    || !Array.isArray(observed.categories)) return null;
  const result = new Map<string, Template>();
  for (const entry of observed.categories) {
    if (!hasKey(entry?.id) || !hasKey(entry?.revision) || result.has(entry.id)
      || !categories.includes(entry.category) || typeof entry.active !== 'boolean') return null;
    result.set(entry.id, entry);
  }
  if (observed.shortGapPolicy !== null) {
    if (!observed.shortGapPolicy) return null;
    const { travelTemplateId, maxSeconds } = observed.shortGapPolicy;
    const travel = result.get(travelTemplateId);
    if (!travel?.active || travel.category !== 'travel' || !Number.isSafeInteger(maxSeconds) || maxSeconds < 1) return null;
  }
  return result;
}
function manualSegments(manual: NonNullable<VisitGapReviewInput['manualProposal']>, gap: Span,
  templates: ReadonlyMap<string, Template>, expected: Current): ProposalSegment[] | null {
  if (manual.observationRevision !== expected.observationRevision || manual.templateRevision !== expected.templateRevision
    || !Array.isArray(manual.segments) || !manual.segments.length) return null;
  const output: ProposalSegment[] = [];
  let cursor = gap.startSecond;
  for (const segment of manual.segments) {
    if (!segment) return null;
    const template = templates.get(segment.templateId);
    if (!template?.active || segment.templateRevision !== template.revision ||
      segment.startSecond !== cursor || !Number.isSafeInteger(segment.endSecond)
      || segment.endSecond <= cursor || segment.endSecond > gap.endSecond) return null;
    output.push({ startSecond: cursor, endSecond: segment.endSecond, templateId: template.id,
      templateRevision: template.revision, category: template.category });
    cursor = segment.endSecond;
  }
  return cursor === gap.endSecond ? output : null;
}

/**
 * A candidate and a deduplication observation, not work, a confirmed break,
 * a schedule change, or a notification. Adjacency and the exact visit facts
 * belong to the authoritative adapter; never construct them from a form body.
 */
export function planVisitGapReview(input: VisitGapReviewInput): Result {
  if (input.enabled !== true) return { status: 'disabled' };
  const { expected, observed } = input;
  if (!isCurrent(expected)) return held('current-unproved');
  if (!observed || observed.readRevision !== expected.readRevision
    || (observed.gapEvidence !== 'complete_unconfirmed' && observed.gapEvidence !== 'already_classified')) {
    return held('source-unproved');
  }
  if (!sameScope(expected.scope, observed.scope) || !sameScope(expected.scope, observed.previous?.scope)
    || !sameScope(expected.scope, observed.next?.scope)) return held('scope-mismatch');
  if (!sameVisit(expected.previous, observed.previous) || !sameVisit(expected.next, observed.next)
    || observed.previous.endSecond > observed.next.startSecond) return held('source-unproved');
  if (observed.gapEvidence === 'already_classified' || observed.previous.endSecond === observed.next.startSecond) {
    return { status: 'not-an-unconfirmed-gap' };
  }
  const gap: Span = { startSecond: observed.previous.endSecond, endSecond: observed.next.startSecond };
  const length = gap.endSecond - gap.startSecond;
  if (![length, gap.startSecond + JST_SECONDS, gap.endSecond + JST_SECONDS].every(Number.isSafeInteger)) {
    return held('source-unproved');
  }
  const templates = getTemplates(expected, input.templates);
  if (!templates || !input.templates) return held('templates-unproved');

  const exception: ReviewObservation = {
    scope: expected.exceptionScopeKey,
    // Dedup by ordered immutable visit IDs; subsequent facts change the
    // observation generation instead of creating a separate cause.
    cause: JSON.stringify(['unconfirmed-visit-gap', expected.previous.id, expected.next.id]),
    revision: expected.observationRevision, observationGeneration: expected.observationGeneration,
    kind: 'unconfirmed_interval', owner: 'reviewer', priority: expected.priority, dueSecond: expected.dueSecond,
  };
  if (input.manualProposal) {
    const segments = manualSegments(input.manualProposal, gap, templates, expected);
    if (!segments) return held('proposal-invalid');
    return { status: 'review-required', gap, proposal: { kind: 'manual-candidate', segments }, exception };
  }
  const policy = input.templates.shortGapPolicy;
  const sameJstDate = Math.floor((gap.startSecond + JST_SECONDS) / DAY_SECONDS)
    === Math.floor((gap.endSecond - 1 + JST_SECONDS) / DAY_SECONDS);
  if (!policy || !sameJstDate || length > policy.maxSeconds) {
    return { status: 'review-required', gap, exception, proposal: {
      kind: 'unclassified', reason: policy ? 'outside-candidate-policy' : 'no-candidate-policy',
    } };
  }
  const travel = templates.get(policy.travelTemplateId)!; // validated with the approved template snapshot
  return { status: 'review-required', gap, exception, proposal: { kind: 'travel-candidate',
    segments: [{ ...gap, templateId: travel.id, templateRevision: travel.revision, category: travel.category }] } };
}
