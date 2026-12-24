import 'server-only';

import { z } from 'zod';
import { isPrivilegeJstDate } from '@/features/attendance-v2/privileged-delegation/privilegeScope';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2OnboardingDecisionReauth } from '@/utils/supabase/reauth';

const uuid = z.uuid();
const day = z.string().refine(isPrivilegeJstDate);
const label = z.string().min(1).max(120).refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
const keys = z.strictObject({ organizationId: uuid, caseId: uuid });
const password = keys.extend({ reviewId: uuid, password: z.string().min(1).max(1024) });
const org = z.strictObject({ organizationId: uuid });
const intake = org.extend({ intakeId: uuid });
const intakePassword = intake.extend({ reviewId: uuid, password: z.string().min(1).max(1024) });
const denied = { status: 'denied' } as const;
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;
const denial = z.strictObject({ status: z.literal('denied') });
const hold = z.strictObject({ status: z.literal('held') });
const registered = z.strictObject({ status: z.literal('registered'), decisionId: uuid });
const ready = z.strictObject({
  status: z.literal('ready'), stage: z.enum(['review', 'register']),
  reviewId: uuid, caseId: uuid, action: z.enum(['initial', 'recover']),
  employerLabel: label, officeLabel: label, recipientLabel: label,
  validFrom: day, validUntil: day, expiresAt: z.iso.datetime({ offset: true }), canReauthenticateWithPassword: z.boolean(),
});
const intakeReady = ready.extend({ intakeId: uuid });
const prepareReady = z.strictObject({
  status: z.literal('ready'), stage: z.literal('prepare'), action: z.enum(['initial', 'recover']), intakeId: uuid,
  employerLabel: label, officeLabel: label, recipientLabel: label, validUntil: day, expiresAt: z.iso.datetime({ offset: true }),
});
const inboxReply = z.union([denial, hold, intakeReady, prepareReady]);
const readReply = z.discriminatedUnion('status', [denial, hold, registered, ready]);
const startReply = z.discriminatedUnion('status', [denial, hold, z.strictObject({ status: z.literal('prepared'), caseId: uuid })]);
const finishReply = z.discriminatedUnion('status', [denial, hold, registered, z.strictObject({ status: z.literal('confirmed') })]);
const proofToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

type DbReply = PromiseLike<{ data: unknown; error: unknown }>;
type RefArgs = { p_org_id: string; p_case_id: string };
type ProofArgs = RefArgs & { p_review_id: string; p_token: string };
type IntakeArgs = { p_org_id: string; p_intake_id: string };
type Rpc = {
  (name: 'attendance_v2_privilege_bootstrap_inbox' | 'attendance_v2_privilege_bootstrap_inbox_setup', args: { p_org_id: string }): DbReply;
  (name: 'attendance_v2_privilege_bootstrap_prepare_from_intake' | 'attendance_v2_privilege_bootstrap_prepare_from_intake_setup', args: IntakeArgs): DbReply;
  (name: 'attendance_v2_privilege_bootstrap_review_from_intake' | 'attendance_v2_privilege_bootstrap_review_from_intake_setup',
    args: IntakeArgs & { p_review_id: string; p_token: string }): DbReply;
  (name: 'read_attendance_v2_privilege_bootstrap' | 'read_attendance_v2_privilege_bootstrap_setup', args: RefArgs): DbReply;
  (name: 'register_attendance_v2_privilege_bootstrap' | 'register_attendance_v2_privilege_bootstrap_setup', args: ProofArgs): DbReply;
};
async function acquire() {
  const session = await createSessionClient();
  return session.rpc.bind(session) as unknown as Rpc;
}

// The server entry point supplies a fixed lane and its own deployment guard.
const rpcNames = {
  formal: {
    inbox: 'attendance_v2_privilege_bootstrap_inbox', prepare: 'attendance_v2_privilege_bootstrap_prepare_from_intake',
    review: 'attendance_v2_privilege_bootstrap_review_from_intake', read: 'read_attendance_v2_privilege_bootstrap',
    register: 'register_attendance_v2_privilege_bootstrap',
  },
  'setup-only': {
    inbox: 'attendance_v2_privilege_bootstrap_inbox_setup', prepare: 'attendance_v2_privilege_bootstrap_prepare_from_intake_setup',
    review: 'attendance_v2_privilege_bootstrap_review_from_intake_setup', read: 'read_attendance_v2_privilege_bootstrap_setup',
    register: 'register_attendance_v2_privilege_bootstrap_setup',
  },
} as const;

export function buildAttendanceV2PrivilegeBootstrapActions(lane: keyof typeof rpcNames, isPermitted: () => boolean) {
  const names = rpcNames[lane];
  const isSetup = lane === 'setup-only';
  async function readInbox(input: unknown) {
    try {
      const parsed = org.safeParse(input);
      if (!parsed.success || !isPermitted()) return denied;
      const rpc = await acquire();
      if (!isPermitted()) return denied;
      const response = await rpc(names.inbox, { p_org_id: parsed.data.organizationId });
      const result = inboxReply.safeParse(response.data);
      if (!isPermitted() || response.error || !result.success) return denied;
      if (result.data.status === 'ready' && isSetup && result.data.action !== 'initial') return denied;
      if (result.data.status === 'ready' && result.data.stage !== 'prepare'
        && result.data.validFrom >= result.data.validUntil) return denied;
      return result.data;
    } catch {
      return denied;
    }
  }

  async function prepareFromIntake(input: unknown) {
    let dispatched = false;
    try {
      const parsed = intake.safeParse(input);
      if (!parsed.success || !isPermitted()) return denied;
      const rpc = await acquire();
      if (!isPermitted()) return denied;
      dispatched = true;
      const response = await rpc(names.prepare, {
        p_org_id: parsed.data.organizationId, p_intake_id: parsed.data.intakeId,
      });
      const result = startReply.safeParse(response.data);
      return isPermitted() && !response.error && result.success ? result.data : unknown;
    } catch {
      return dispatched ? unknown : denied;
    }
  }

  async function readAttendanceV2PrivilegeBootstrap(input: unknown) {
    try {
      const parsed = keys.safeParse(input);
      if (!parsed.success || !isPermitted()) return denied;
      const rpc = await acquire();
      if (!isPermitted()) return denied;
      const response = await rpc(names.read, { p_org_id: parsed.data.organizationId, p_case_id: parsed.data.caseId });
      const result = readReply.safeParse(response.data);
      if (!isPermitted() || response.error || !result.success) return denied;
      if (result.data.status === 'ready' && (result.data.caseId !== parsed.data.caseId
        || (isSetup && result.data.action !== 'initial') || result.data.validFrom >= result.data.validUntil)) return denied;
      return result.data;
    } catch {
      return denied;
    }
  }

  async function confirmReviewFromIntake(input: unknown) {
    let dispatched = false;
    try {
      const parsed = intakePassword.safeParse(input);
      if (!parsed.success || !isPermitted()) return denied;
      const s = parsed.data;
      const prior = await readInbox({ organizationId: s.organizationId });
      if (!isPermitted() || prior.status !== 'ready' || prior.stage !== 'review'
        || prior.intakeId !== s.intakeId || prior.reviewId !== s.reviewId || !prior.canReauthenticateWithPassword) {
        return prior.status === 'denied' ? denied : held;
      }
      const proof = await issueAttendanceV2OnboardingDecisionReauth('attendance_v2_privilege_bootstrap_review', s.password, {
        organizationId: s.organizationId, decisionId: prior.caseId, reviewId: s.reviewId,
      });
      if (!isPermitted() || !proofToken.safeParse(proof.token).success) return held;
      const rpc = await acquire();
      if (!isPermitted()) return held;
      dispatched = true;
      const result = await rpc(names.review, {
        p_org_id: s.organizationId, p_intake_id: s.intakeId, p_review_id: s.reviewId, p_token: proof.token,
      });
      const reply = finishReply.safeParse(result.data);
      return isPermitted() && !result.error && reply.success && reply.data.status !== 'registered' ? reply.data : unknown;
    } catch {
      return dispatched ? unknown : held;
    }
  }

  async function register(input: unknown) {
    let dispatched = false;
    try {
      const parsed = password.safeParse(input);
      if (!parsed.success || !isPermitted()) return denied;
      const s = parsed.data;
      const prior = await readAttendanceV2PrivilegeBootstrap({ organizationId: s.organizationId, caseId: s.caseId });
      if (!isPermitted() || prior.status !== 'ready' || prior.stage !== 'register'
        || prior.reviewId !== s.reviewId || !prior.canReauthenticateWithPassword) return prior.status === 'denied' ? denied : held;
      const proof = await issueAttendanceV2OnboardingDecisionReauth('attendance_v2_privilege_bootstrap_register', s.password,
        { organizationId: s.organizationId, decisionId: s.caseId, reviewId: s.reviewId });
      if (!isPermitted() || !proofToken.safeParse(proof.token).success) return held;
      const rpc = await acquire();
      if (!isPermitted()) return held;
      dispatched = true;
      const result = await rpc(names.register, {
        p_org_id: s.organizationId, p_case_id: s.caseId, p_review_id: s.reviewId, p_token: proof.token,
      });
      const reply = finishReply.safeParse(result.data);
      return isPermitted() && !result.error && reply.success && reply.data.status !== 'confirmed' ? reply.data : unknown;
    } catch {
      return dispatched ? unknown : held;
    }
  }

  return {
    read: readAttendanceV2PrivilegeBootstrap, register, readInbox, prepareFromIntake, confirmReviewFromIntake,
  };
}
