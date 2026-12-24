import 'server-only';

import { z } from 'zod';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const selector = z.strictObject({ organizationId: uuid, decisionId: uuid });
const reviewed = selector.extend({ reviewId: uuid });
const confirmation = reviewed.extend({ password: z.string().min(1).max(1024) });
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const reviewSchema = z.strictObject({
  decisionId: uuid, reviewId: uuid, action: z.enum(['start', 'finish']),
  // This is only the organization display label, never a source of authority.
  organizationLabel: z.string().trim().min(1).max(300).refine(s => !/[\p{Cc}\p{Cf}]/u.test(s)),
  expectedModeVersion: version, reviewExpiresAt: z.iso.datetime({ offset: true }),
  canReauthenticateWithPassword: z.boolean(),
});
const ready = z.strictObject({ status: z.literal('ready'), review: reviewSchema });
const deniedResult = z.strictObject({ status: z.literal('denied') });
const heldResult = z.strictObject({ status: z.literal('held') });
const reviewedResponse = z.discriminatedUnion('status', [ready, deniedResult, heldResult]);
const appliedResponse = z.discriminatedUnion('status', [deniedResult, heldResult,
  z.strictObject({ status: z.literal('applied'), reviewId: uuid, modeVersion: version }),
]);
const denied = { status: 'denied' } as const;
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;

export type AttendanceV2SetupModeDecisionRead = z.output<typeof reviewedResponse>;
export type AttendanceV2SetupModeDecisionResult = typeof denied | typeof held | typeof unknown
  | Readonly<{ status: 'applied'; modeVersion: number }>;

type Reference = z.output<typeof selector>;
type ReviewedReference = z.output<typeof reviewed>;
type Ports = Readonly<{
  enabled(): boolean;
  read(input: Reference): Promise<unknown>;
  checkPassword(password: string, input: ReviewedReference): Promise<Readonly<{ token: string }>>;
  apply(input: Readonly<ReviewedReference & { reauthToken: string }>): Promise<unknown>;
}>;

/** No method can author a mode decision or select a new mode. */
export function attendanceV2SetupModeAdmin(ports: Ports) {
  async function read(input: unknown): Promise<AttendanceV2SetupModeDecisionRead> {
    try {
      if (ports.enabled() !== true) return denied;
      const requested = selector.safeParse(input);
      if (!requested.success) return denied;
      const response = await ports.read(requested.data);
      if (ports.enabled() !== true) return denied;
      const result = reviewedResponse.safeParse(response);
      if (!result.success || (result.data.status === 'ready' && result.data.review.decisionId !== requested.data.decisionId)) return denied;
      return result.data;
    } catch {
      return denied;
    }
  }

  async function confirm(input: unknown): Promise<AttendanceV2SetupModeDecisionResult> {
    let dispatched = false;
    try {
      if (ports.enabled() !== true) return denied;
      const parsed = confirmation.safeParse(input);
      if (!parsed.success) return denied;
      const { organizationId, decisionId, reviewId, password } = parsed.data;
      const reference = Object.freeze({ organizationId, decisionId });
      const current = await read(reference);
      if (ports.enabled() !== true) return denied;
      if (current.status !== 'ready') return current;
      if (current.review.reviewId !== reviewId || current.review.canReauthenticateWithPassword !== true) return denied;
      const { action, expectedModeVersion } = current.review;
      const proofReference = Object.freeze({ ...reference, reviewId });
      const proof = await ports.checkPassword(password, proofReference);
      if (ports.enabled() !== true) return denied;
      if (!token.safeParse(proof.token).success) return held;
      const fresh = await read(reference);
      if (ports.enabled() !== true) return denied;
      if (fresh.status !== 'ready') return fresh;
      if (fresh.review.reviewId !== reviewId || fresh.review.expectedModeVersion !== expectedModeVersion
          || fresh.review.action !== action || fresh.review.canReauthenticateWithPassword !== true) return held;
      dispatched = true;
      const response = await ports.apply({ ...proofReference, reauthToken: proof.token });
      if (ports.enabled() !== true) return unknown;
      const result = appliedResponse.safeParse(response);
      if (!result.success) return unknown;
      if (result.data.status !== 'applied') return result.data;
      if (result.data.reviewId !== reviewId || result.data.modeVersion === expectedModeVersion) return unknown;
      return { status: 'applied', modeVersion: result.data.modeVersion };
    } catch {
      // Never surface a password, proof, or database error, and never replay.
      return dispatched ? unknown : held;
    }
  }

  return { read, confirm };
}
