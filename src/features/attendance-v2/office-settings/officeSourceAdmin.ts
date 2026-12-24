import 'server-only';

import { z } from 'zod';
import { isAttendanceCivilDate } from '../settings-resolution/resolveAttendanceSetting';

const uuid = z.uuid();
const civilDate = z.string().refine(isAttendanceCivilDate);
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const label = z.string().trim().min(1).max(120).refine(s => !/[\p{Cc}\p{Cf}]/u.test(s));
const selection = z.enum(['clock', 'care_records', 'manual']);
const scope = z.strictObject({ organizationId: uuid, officeId: uuid, onDate: civilDate });
const request = z.strictObject({ organizationId: uuid, decisionId: uuid });
const reviewed = request.extend({ reviewId: uuid });
const stage = z.enum(['approve', 'apply']);
const confirmation = reviewed.extend({ stage, password: z.string().min(1).max(1024) });
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const instant = z.iso.datetime({ offset: true });
const period = { from: civilDate, until: civilDate };
const historyItem = z.strictObject({ ...period, revision: version, sourceSelection: selection,
  recordedAt: instant, approvedAt: instant, ruleRevisionId: uuid });
const history = z.array(historyItem).max(25);
const deniedSchema = z.strictObject({ status: z.literal('denied') });
const heldSchema = z.strictObject({ status: z.literal('held') });
const lookup = z.discriminatedUnion('status', [deniedSchema, heldSchema,
  scope.extend({ status: z.literal('unconfigured'), history: z.tuple([]) }),
  scope.extend({ ...period, status: z.literal('configured'), officeLabel: label, history, sourceSelection: selection,
    selectionRevision: version, headVersion: version }),
]);
const review = request.extend({ ...period, stage, officeId: uuid, officeLabel: label, reviewId: uuid, expectedHeadVersion: version.nullable(),
  supersedesRevision: version.nullable(), previousSource: selection.nullable(), sourceSelection: selection,
  ruleRevisionId: uuid, approvalBasisId: uuid, approvedAt: instant.nullable(), reviewExpiresAt: instant, canReauthenticateWithPassword: z.boolean(),
}).refine(r => r.from < r.until && ((r.stage === 'approve') === (r.approvedAt === null)) &&
  ((r.supersedesRevision === null) === (r.previousSource === null)) &&
  (r.supersedesRevision === null || (r.expectedHeadVersion !== null && r.supersedesRevision <= r.expectedHeadVersion)));
const reviewResponse = z.discriminatedUnion('status', [deniedSchema, heldSchema,
  z.strictObject({ status: z.literal('ready'), review })]);
const confirmResponse = z.discriminatedUnion('status', [deniedSchema, heldSchema,
  z.strictObject({ status: z.literal('confirmed'), reviewId: uuid }),
  z.strictObject({ status: z.literal('applied'), reviewId: uuid, selectionRevision: version })]);

const denied = { status: 'denied' } as const;
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;
export type AttendanceV2OfficeSourceLookup = z.output<typeof lookup>;
export type AttendanceV2OfficeSourceReview = z.output<typeof reviewResponse>;
export type AttendanceV2OfficeSourceConfirm = typeof denied | typeof held | typeof unknown | Readonly<{ status: 'confirmed' }>
  | Readonly<{ status: 'applied'; selectionRevision: number }>;

type ReviewRef = z.output<typeof request>;
type ReviewedRef = z.output<typeof reviewed>;
type Ports = Readonly<{
  enabled(): boolean;
  lookup(input: Readonly<z.output<typeof scope>>): Promise<unknown>;
  review(input: Readonly<ReviewRef>): Promise<unknown>;
  issuePasswordProof(password: string, input: Readonly<ReviewedRef>): Promise<Readonly<{ token: string }>>;
  confirm(input: Readonly<ReviewedRef & { stage: z.output<typeof stage>; reauthToken: string }>): Promise<unknown>;
}>;

function sameReview(before: z.output<typeof review>, after: z.output<typeof review>) {
  // zod builds a fixed key order for the strict receipt. Compare all fields,
  // including policy revision, exact date window and the previous version.
  return (Object.keys(before) as (keyof typeof before)[]).every(key => before[key] === after[key]);
}

function validHistory(value: Extract<AttendanceV2OfficeSourceLookup, { status: 'configured' }>) {
  const { history: rows, onDate } = value;
  const first = rows[0];
  return value.from <= onDate && onDate < value.until && !!first && first.revision === value.selectionRevision &&
    first.revision <= value.headVersion && first.sourceSelection === value.sourceSelection &&
    first.from === value.from && first.until === value.until && rows.every((r, i) =>
      r.from <= onDate && onDate < r.until && Date.parse(r.approvedAt) <= Date.parse(r.recordedAt) &&
      (i === 0 || rows[i - 1].revision > r.revision));
}

/** The datastore authorizes the nonpersonal scope and atomically applies the
 * fixed receipt. These checks reject malformed/mixed responses, not replace it. */
export function attendanceV2OfficeSourceAdmin(ports: Ports) {
  async function lookupSource(input: unknown): Promise<AttendanceV2OfficeSourceLookup> {
    try {
      if (ports.enabled() !== true) return denied;
      const parsed = scope.safeParse(input);
      if (!parsed.success) return denied;
      const selectionRequest = Object.freeze(parsed.data);
      const result = lookup.safeParse(await ports.lookup(selectionRequest));
      if (ports.enabled() !== true) return denied;
      if (!result.success) return held;
      const value = result.data;
      if (value.status === 'held' || value.status === 'denied') return value;
      if (value.organizationId !== selectionRequest.organizationId || value.officeId !== selectionRequest.officeId ||
          value.onDate !== selectionRequest.onDate || (value.status === 'configured' && !validHistory(value))) return held;
      return value;
    } catch {
      return held;
    }
  }

  async function reviewSource(input: unknown): Promise<AttendanceV2OfficeSourceReview> {
    try {
      if (ports.enabled() !== true) return denied;
      const parsed = request.safeParse(input);
      if (!parsed.success) return denied;
      const result = reviewResponse.safeParse(await ports.review(Object.freeze(parsed.data)));
      if (ports.enabled() !== true) return denied;
      if (!result.success) return held;
      if (result.data.status === 'ready' && (result.data.review.organizationId !== parsed.data.organizationId ||
          result.data.review.decisionId !== parsed.data.decisionId)) return held;
      return result.data;
    } catch {
      return held;
    }
  }

  async function confirmSource(input: unknown): Promise<AttendanceV2OfficeSourceConfirm> {
    let dispatched = false;
    try {
      if (ports.enabled() !== true) return denied;
      const parsed = confirmation.safeParse(input);
      if (!parsed.success) return denied;
      const { organizationId, decisionId, reviewId, stage: requestedStage, password } = parsed.data;
      const selectionRequest = Object.freeze({ organizationId, decisionId });
      const initial = await reviewSource(selectionRequest);
      if (ports.enabled() !== true) return denied;
      if (initial.status !== 'ready') return initial;
      if (initial.review.reviewId !== reviewId || initial.review.stage !== requestedStage || !initial.review.canReauthenticateWithPassword) return denied;
      const proofScope = Object.freeze({ ...selectionRequest, reviewId });
      const proof = await ports.issuePasswordProof(password, proofScope);
      if (ports.enabled() !== true) return denied;
      if (!token.safeParse(proof.token).success) return held;
      const current = await reviewSource(selectionRequest);
      if (ports.enabled() !== true) return denied;
      if (current.status !== 'ready') return current;
      if (!sameReview(initial.review, current.review)) return held;
      dispatched = true;
      const response = await ports.confirm(Object.freeze({ ...proofScope, stage: requestedStage, reauthToken: proof.token }));
      if (ports.enabled() !== true) return unknown;
      const result = confirmResponse.safeParse(response);
      if (!result.success) return unknown;
      if (result.data.status === 'held' || result.data.status === 'denied') return result.data;
      if (result.data.reviewId !== reviewId) return unknown;
      if (result.data.status === 'confirmed') return requestedStage === 'approve' ? { status: 'confirmed' } : unknown;
      const { expectedHeadVersion } = initial.review;
      if (requestedStage !== 'apply' ||
          (expectedHeadVersion !== null && result.data.selectionRevision <= expectedHeadVersion)) return unknown;
      return { status: 'applied', selectionRevision: result.data.selectionRevision };
    } catch {
      return dispatched ? unknown : held;
    }
  }
  return { lookupSource, reviewSource, confirmSource };
}
