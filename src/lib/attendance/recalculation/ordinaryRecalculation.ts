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
export async function runOrdinaryRecalculation(
  ports: Ports, expected?: DispatchTarget & { modeVersion: number },
): Promise<Observation> {
  let retries = 0, lagMs = 0;
  const result = (status: Observation['status']): Observation => ({ status, retries, lagMs });
  try {
    const admission = await ports.authority('admit');
    if (!allowed(admission, 'admit')) return result('unavailable');
    if (expected && (admission?.modeVersion !== expected.modeVersion
      || admission.resultVersion !== expected.sealVersion)) return result('unavailable');
    const raw = await ports.claim();
    const claim = claimSchema.safeParse(raw);
    if (!claim.success) {
      return result(z.object({ status: z.enum(['candidate', 'running', 'failed', 'held']) }).safeParse(raw).success
        ? 'idle' : 'unavailable');
    }
    const job = Object.freeze(claim.data);
    if (expected && (job.caseId !== expected.caseId || job.effect !== expected.effect)) return result('stale');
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

const counter = z.number().int().nonnegative().safe();
const dispatchTarget = claimSchema.pick({ caseId: true, effect: true, sealVersion: true })
  .extend({ targetId: z.uuid() });
const pageSchema = z.strictObject({
  status: z.literal('scanned'), modeVersion: version, after: z.uuid().nullable(),
  count: counter.max(20), pending: counter, failed: counter, unavailable: counter, candidates: counter,
  maxLagMs: counter, due: z.array(dispatchTarget).max(40),
});
type DispatchTarget = Readonly<z.infer<typeof dispatchTarget>>;
type Batch = Readonly<{ modeVersion: number; after: string | null; size: number }>;
type Service = {
  // The adapter owns the organization scope. The page is private and
  // must commit before the first independent lease is requested.
  admission: () => Promise<ResolvedAttendanceAccess | null>;
  scan: (request: Batch) => Promise<unknown>;
  open: (target: DispatchTarget) => Promise<Ports>;
};

function validPage(page: z.infer<typeof pageSchema>, { modeVersion, after, size }: Batch) {
  if (page.modeVersion !== modeVersion || page.count > size
    || (page.after !== null) !== (page.count === size)
    || (after && page.after && page.after <= after)
    || page.candidates + page.unavailable + page.failed + page.pending !== 2 * page.count
    || page.due.length > page.pending + page.failed) return false;
  const ids = new Set<string>();
  const effects = new Set<string>();
  for (const { caseId, effect, targetId } of page.due) {
    const key = caseId + '/' + effect;
    if (ids.has(targetId) || effects.has(key) || (after && caseId <= after)
      || (page.after && caseId > page.after)) return false;
    ids.add(targetId);
    effects.add(key);
  }
  return true;
}

// One bounded, resumable page for the scheduled comparison with current
// sources. A sweep never attests that any target is safe for formal use.
export async function reconcileOrdinaryPage(service: Service, request: Batch) {
  const unavailable = { status: 'unavailable' } as const;
  const batch = Object.freeze({ ...request });
  if (!version.safeParse(batch.modeVersion).success || !z.uuid().nullable().safeParse(batch.after).success
    || !Number.isInteger(batch.size) || batch.size < 1 || batch.size > 20) return unavailable;
  try {
    const admission = await service.admission();
    if (!allowed(admission, 'admit') || admission?.modeVersion !== batch.modeVersion) return unavailable;
    const parsed = pageSchema.safeParse(await service.scan(batch));
    if (!parsed.success || !validPage(parsed.data, batch)) return unavailable;
    const { count, pending, failed, unavailable: incomplete, candidates, after, due, maxLagMs } = parsed.data;
    const results = { candidate: 0, stale: 0, unavailable: 0, held: 0, failed: 0, idle: 0 };
    let retries = 0, lagMs = maxLagMs;
    for (const item of due) {
      try {
        const ports = await service.open(Object.freeze(item));
        const outcome = await runOrdinaryRecalculation(ports, { ...item, modeVersion: batch.modeVersion });
        results[outcome.status]++;
        retries += outcome.retries;
        lagMs = Math.max(lagMs, outcome.lagMs);
      } catch {
        // An independent case can continue. A later scan rediscovers the
        // missed delivery, including a lease left behind on disconnect.
        results.unavailable++;
      }
    }
    return {
      status: 'scanned' as const, after, before: { count, candidates, incomplete, pending, failed },
      attempted: due.length, results, lagMs, retries,
    };
  } catch {
    return unavailable;
  }
}
