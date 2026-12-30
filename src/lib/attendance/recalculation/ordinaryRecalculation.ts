import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '@/features/attendance-v2/access/accessPolicy';
import { calculateOrdinaryCandidate, ordinaryCalculationFrameSchema } from '@/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate';
import { calculateOrdinaryPayrollCandidate } from '@/features/attendance-v2/ordinary-payroll-candidate/calculateOrdinaryPayrollCandidate';
import { readyPayrollCandidateSchema } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateReader';

// Only a service-job adapter with independently authorized reads may supply
// these ports. No browser, web action, service-role or previous user session.
const version = z.number().int().positive().safe();
const claimSchema = z.strictObject({
  status: z.literal('claimed'), lease: z.uuid(), caseId: z.uuid(), effect: z.enum(['time', 'payroll']),
  basis: z.string().regex(/^[a-f0-9]{64}$/u).length(64), modeVersion: version, sealVersion: version,
  attempt: version, lagMs: z.number().int().nonnegative().safe(), formalRecalculation: z.literal('not-attested'),
});
const readyTime = z.strictObject({
  status: z.literal('ready'), expiresAt: z.iso.datetime({ offset: true }), frame: ordinaryCalculationFrameSchema,
});
type Claim = z.infer<typeof claimSchema>;
type Phase = 'admit' | 'execute' | 'commit';
type Disposition = { status: 'held' | 'failed' } | { status: 'candidate'; digest: string };
type Ports = {
  // Every method is bound to the same target. Finish must perform the
  // authorization check and lease/basis CAS in its write transaction.
  authority: (phase: Phase) => Promise<ResolvedAttendanceAccess | null>;
  claim: () => Promise<unknown>;
  read: (claim: Readonly<Claim>) => Promise<unknown>;
  finish: (claim: Readonly<Claim>, disposition: Disposition) => Promise<unknown>;
};
type Observation = {
  status: 'unavailable' | 'idle' | 'held' | 'failed' | 'stale' | 'candidate';
  retries: number;
  lagMs: number;
};

function allowed(facts: ResolvedAttendanceAccess | null, phase: Phase, lease?: Claim) {
  return facts !== null && facts.channel === 'job' && facts.capability === 'recalculate'
    && facts.stage.phase === phase && facts.mode === 'formal'
    && (!lease || (facts.modeVersion === lease.modeVersion && facts.resultVersion === lease.sealVersion))
    && evaluateAttendanceAccess(facts).sharedGate === 'passes';
}

async function check(ports: Ports, job: Claim): Promise<Disposition> {
  async function read() {
    const raw = await ports.read(job);
    if (job.effect === 'time') {
      const parsed = readyTime.safeParse(raw);
      return parsed.success ? { effect: 'time' as const, ...parsed.data } : null;
    }
    const parsed = readyPayrollCandidateSchema.safeParse(raw);
    return parsed.success ? { effect: 'payroll' as const, ...parsed.data } : null;
  }
  const input = await read();
  if (!input || input.frame.caseId !== job.caseId || input.frame.sealVersion !== job.sealVersion
    || Date.parse(input.expiresAt) <= Date.now()) return { status: 'held' };
  const calculation = input.effect === 'payroll'
    ? calculateOrdinaryPayrollCandidate(input.frame, input.money)
    : calculateOrdinaryCandidate(input.frame);
  if (calculation.status !== 'candidate') return { status: 'held' };
  const second = await read();
  if (!second || JSON.stringify(input) !== JSON.stringify(second)
    || Date.parse(input.expiresAt) <= Date.now()) return { status: 'held' };
  // Digest includes the full interval result, not only equivalent totals.
  // Amounts, source details and frames are neither logged nor sent to the ledger.
  const digest = createHash('sha256').update(JSON.stringify([
    'ordinary-v1', job.effect, job.basis, input.frame.framePin,
    input.effect === 'payroll' ? input.valuePin : null, calculation,
  ])).digest('hex');
  return { status: 'candidate', digest };
}

// One asynchronous unit per affected closed month, using the complete
// adjacent-week and premium-month window. No incremental overtime arithmetic.
export async function runOrdinaryRecalculation(ports: Ports): Promise<Observation> {
  let retries = 0, lagMs = 0;
  const result = (status: Observation['status']): Observation => ({ status, retries, lagMs });
  try {
    const admission = await ports.authority('admit');
    if (!allowed(admission, 'admit')) return result('unavailable');
    const raw = await ports.claim();
    const claim = claimSchema.safeParse(raw);
    if (!claim.success) {
      return result(z.object({ status: z.enum(['candidate', 'running', 'failed', 'held']) }).safeParse(raw).success
        ? 'idle' : 'unavailable');
    }
    const job = Object.freeze(claim.data);
    retries = job.attempt - 1;
    lagMs = job.lagMs;
    if (!allowed(admission, 'admit', job) || !allowed(await ports.authority('execute'), 'execute', job)) {
      return result('unavailable');
    }
    let outcome: Disposition;
    try {
      outcome = await check(ports, job);
    } catch {
      outcome = { status: 'failed' };
    }
    if (!allowed(await ports.authority('commit'), 'commit', job)) return result('unavailable');
    const reply = z.object({ status: z.string() }).safeParse(await ports.finish(job, outcome));
    if (!reply.success || reply.data.status !== outcome.status) return result('stale');
    return result(outcome.status);
  } catch {
    // An ambiguous delivery or commit is recovered by lease expiry/sweep.
    // Never turn an unknown commit into a duplicate write.
    return result('unavailable');
  }
}
