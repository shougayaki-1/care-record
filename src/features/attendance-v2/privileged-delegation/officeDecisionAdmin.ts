import 'server-only';

import { z } from 'zod';
import { isPrivilegeJstDate } from './privilegeScope';

const uuid = z.uuid();
const ref = z.strictObject({ organizationId: uuid, decisionId: uuid });
const proofRef = ref.extend({ reviewId: uuid });
const issueInput = proofRef.extend({ password: z.string().min(1).max(1024) });
const applyInput = proofRef.extend({ reauthToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) });
const actions = ['initial', 'replace', 'recover', 'end-responsible', 'delegate', 'revoke-delegation', 'issue', 'revoke-grant'] as const;
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const day = z.string().refine(isPrivilegeJstDate);
const summary = z.strictObject({
  decisionId: uuid,
  reviewId: uuid,
  action: z.enum(actions),
  permission: z.literal('read-office-settings').nullable(),
  employerLabel: label,
  officeLabel: label,
  recipientLabel: label,
  scopeFrom: day,
  scopeUntil: day,
  validFrom: day,
  validUntil: day,
  reviewExpiresAt: z.iso.datetime({ offset: true }),
  canReauthenticateWithPassword: z.boolean(),
}).refine(r => r.scopeFrom < r.scopeUntil && r.validFrom < r.validUntil
  && ((r.action === 'issue' || r.action === 'revoke-grant' || r.action === 'delegate' || r.action === 'revoke-delegation')
    === (r.permission === 'read-office-settings')));

const denied = { status: 'denied' } as const;
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;
const readReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('denied') }),
  z.strictObject({ status: z.literal('held') }),
  z.strictObject({ status: z.literal('ready'), review: summary }),
]);
const applyReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('denied') }),
  z.strictObject({ status: z.literal('held') }),
  z.strictObject({ status: z.literal('applied'), reviewId: uuid }),
]);

export type AttendanceV2OfficeDecisionReview = z.output<typeof summary>;
export type AttendanceV2OfficeDecisionRead = z.output<typeof readReply>;
export type AttendanceV2OfficeDecisionReauth = typeof denied | typeof held | Readonly<{ status: 'ready'; token: string }>;
export type AttendanceV2OfficeDecisionApply = typeof denied | typeof held | typeof unknown | Readonly<{ status: 'applied' }>;

type Port = Readonly<{
  // Both calls carry the current cookie session into the real database gate.
  // No identity, permission, office, use scope or version is supplied by the UI.
  read: (selector: z.output<typeof ref>) => Promise<unknown>;
  apply: (request: z.output<typeof applyInput>) => Promise<unknown>;
}>;

type Dependencies = Readonly<{
  enabled: () => boolean;
  connect: () => Promise<Port>;
  checkPassword: (password: string, scope: z.output<typeof proofRef>) => Promise<Readonly<{ token: string }>>;
}>;

/** #510 Web human-control plane. No method here is an MCP or payroll permission. */
export function attendanceV2OfficeDecisionAdmin(dependencies: Dependencies) {
  async function read(input: unknown): Promise<AttendanceV2OfficeDecisionRead> {
    try {
      const parsed = ref.safeParse(input);
      if (!dependencies.enabled() || !parsed.success) return denied;
      const port = await dependencies.connect();
      if (!dependencies.enabled()) return denied;
      const response = await port.read(parsed.data);
      if (!dependencies.enabled()) return denied;
      const result = readReply.safeParse(response);
      if (!result.success || (result.data.status === 'ready' && result.data.review.decisionId !== parsed.data.decisionId)) return denied;
      return result.data;
    } catch {
      // Failed/malformed lookup, unknown actor and an unknown decision are non-disclosing.
      return denied;
    }
  }

  async function reauthenticate(input: unknown): Promise<AttendanceV2OfficeDecisionReauth> {
    try {
      const parsed = issueInput.safeParse(input);
      if (!dependencies.enabled() || !parsed.success) return denied;
      const { organizationId, decisionId, reviewId, password } = parsed.data;
      const selection = { organizationId, decisionId };
      const prior = await read(selection);
      if (!dependencies.enabled() || prior.status !== 'ready' || prior.review.reviewId !== reviewId || !prior.review.canReauthenticateWithPassword) {
        return prior.status === 'held' ? held : denied;
      }
      const proof = await dependencies.checkPassword(password, { organizationId, decisionId, reviewId });
      if (!dependencies.enabled()) return denied;
      // The bound grant cannot be used after the gate changes. Do not disclose a
      // token when a fresh authoritative read was already able to detect that.
      const current = await read(selection);
      if (!dependencies.enabled() || current.status !== 'ready'
          || current.review.reviewId !== reviewId || !current.review.canReauthenticateWithPassword) return current.status === 'held' ? held : denied;
      if (!applyInput.shape.reauthToken.safeParse(proof.token).success) return held;
      return { status: 'ready', token: proof.token };
    } catch {
      // The request contains a password; do not log it or an upstream error.
      return held;
    }
  }

  async function apply(input: unknown): Promise<AttendanceV2OfficeDecisionApply> {
    let dispatched = false;
    try {
      const parsed = applyInput.safeParse(input);
      if (!dependencies.enabled() || !parsed.success) return denied;
      const port = await dependencies.connect();
      if (!dependencies.enabled()) return denied;
      dispatched = true;
      const response = await port.apply(parsed.data);
      // A reply lost after dispatch could be a successful write. Never advise
      // replay, even if OFF was set while awaiting that response.
      if (!dependencies.enabled()) return unknown;
      const result = applyReply.safeParse(response);
      if (!result.success) return unknown;
      if (result.data.status !== 'applied') return result.data;
      return result.data.reviewId === parsed.data.reviewId ? { status: 'applied' } : unknown;
    } catch {
      return dispatched ? unknown : denied;
    }
  }

  async function confirm(input: unknown): Promise<AttendanceV2OfficeDecisionApply> {
    const parsed = issueInput.safeParse(input);
    if (!parsed.success) return denied;
    const proof = await reauthenticate(parsed.data);
    if (proof.status !== 'ready') return proof;
    const { organizationId, decisionId, reviewId } = parsed.data;
    return apply({ organizationId, decisionId, reviewId, reauthToken: proof.token });
  }

  return { read, confirm };

}
