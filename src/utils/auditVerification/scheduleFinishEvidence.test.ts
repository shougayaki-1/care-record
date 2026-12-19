import { describe, expect, it, vi } from 'vitest';
import { encode, sha256, type Store } from '@/utils/auditArchive/contracts';
import { inspectScheduledFinish, reconcileScheduledFinish } from './scheduleFinishEvidence';

const cutoverId = '15200000-0000-4000-8000-000000000004';
const scope = {
  repository: 'shougayaki-1/care-record', workflowPath: '.github/workflows/audit-verification-manual.yml',
  event: 'schedule', branch: 'main', jobName: 'Audit verification (staging)', stepName: 'Verify audit preservation',
};
const schedule = {
  schema: 'audit-scheduled-evidence-window:1', environment: 'staging', scope, cutoverId,
  opensAt: '2026-12-18T00:00:00Z', latestStartAt: '2026-12-18T00:45:00Z', closesAt: '2026-12-18T01:00:00Z',
};
const now = Date.parse('2026-12-18T01:08:00Z');
function pinned(input: unknown) {
  const bytes = encode(input);
  return { bytes, independentPinSha256: sha256(bytes) };
}
const plan = pinned(schedule);
const emptyHistory = {
  schema: 'audit-scheduled-evidence-history:1', environment: 'staging', scope, windowDigest: plan.independentPinSha256,
  coversFrom: '2026-12-17T23:50:00Z', coversThrough: '2026-12-18T01:01:00Z',
  allRunPagesCovered: true, allAttemptJobsAndStepsCovered: true, latestRelevantAttempt: null as unknown,
};
const attempt = {
  environment: 'staging', scope,
  runId: '560', attempt: '2', runLatestAttempt: '2', runCreatedAt: '2026-12-18T00:01:00Z',
  attemptStartedAt: '2026-12-18T00:03:00Z', stepStartedAt: '2026-12-18T00:10:00Z',
  terminal: { finishedAt: '2026-12-18T00:31:00Z', conclusion: 'failure' } as unknown,
  resultReadback: null as unknown,
};
const failure = {
  schema: 'audit-verification-result:1', environment: 'staging', runId: '560', attempt: '2',
  runUrl: 'https://github.com/shougayaki-1/care-record/actions/runs/560',
  verifierVersion: 'audit-verifier:1', createdAt: '2026-12-18T00:03:00Z', status: 'incomplete',
};
function readback(value: unknown = failure, checkedAt = '2026-12-18T00:40:00Z') {
  const bytes = encode(value);
  return {
    ref: { name: 'verification/staging/runs/560/2.json', generation: '90071992547409931234',
      size: String(bytes.length), digest: sha256(bytes) },
    bytes, checkedAt,
  };
}
function historyWithReadback(rb: ReturnType<typeof readback>, patch = {}) {
  return { ...emptyHistory, latestRelevantAttempt: {
    ...attempt, resultReadback: { ref: rb.ref, checkedAt: rb.checkedAt }, ...patch,
  } };
}
function check(history = emptyHistory, rb: unknown = null, asOf = now) {
  return inspectScheduledFinish(plan, pinned(history), rb, 'staging', asOf);
}

describe('independent offline scheduled completion evidence', () => {
  it('distinguishes pending, absent, stale, and unresolved evidence', () => {
    expect(check()).toEqual({ status: 'absent' });
    expect(check({ ...emptyHistory, coversThrough: '2026-12-18T00:29:00Z' }, null,
      Date.parse('2026-12-18T00:30:00Z'))).toEqual({ status: 'pending' });
    expect(check({ ...emptyHistory, allRunPagesCovered: false })).toEqual({ status: 'unresolved' });
    expect(check({ ...emptyHistory, allAttemptJobsAndStepsCovered: false })).toEqual({ status: 'unresolved' });
    expect(check({ ...emptyHistory, coversThrough: '2026-12-18T00:59:59Z' })).toEqual({ status: 'unresolved' });
    expect(check({ ...emptyHistory, coversFrom: '2026-12-18T00:00:01Z' })).toEqual({ status: 'unresolved' });
    expect(check({ ...emptyHistory, latestRelevantAttempt: {
      ...attempt, runCreatedAt: '2026-12-17T23:40:00Z', attemptStartedAt: '2026-12-17T23:50:00Z',
      stepStartedAt: '2026-12-17T23:51:00Z',
    } })).toEqual({ status: 'stale' });
  });

  it('does not treat recent start, a late finish, or completion without a receipt as verification', () => {
    expect(check({ ...emptyHistory, latestRelevantAttempt: attempt })).toEqual({ status: 'finish_unresolved' });
    expect(check({ ...emptyHistory, latestRelevantAttempt: { ...attempt, runCreatedAt: '2026-12-17T23:55:00Z' } }))
      .toEqual({ status: 'stale' });
    expect(check({ ...emptyHistory, latestRelevantAttempt: { ...attempt, terminal: {
      finishedAt: '2026-12-18T01:00:01Z', conclusion: 'failure',
    } } })).toEqual({ status: 'outside_window' });
    expect(check({ ...emptyHistory, latestRelevantAttempt: { ...attempt, terminal: null } })).toEqual({ status: 'unresolved' });
    expect(check({ ...emptyHistory, coversThrough: '2026-12-18T00:39:59Z',
      latestRelevantAttempt: { ...attempt, terminal: null } }, null, Date.parse('2026-12-18T00:40:00Z')))
      .toEqual({ status: 'pending' });
  });

  it('only reports recorded non-success when the exact receipt of this attempt is read back', () => {
    for (const category of ['mismatch', 'incomplete', 'unavailable']) {
      const rb = readback({ ...failure, status: category });
      expect(check(historyWithReadback(rb), rb)).toEqual({ status: 'finish_non_success_recorded', category });
    }
    const rb = readback();
    expect(check(historyWithReadback(rb))).toEqual({ status: 'finish_unresolved' });
    expect(() => check(historyWithReadback(rb), { ...rb, ref: { ...rb.ref, generation: '90071992547409931235' } }))
      .toThrow('mismatch');
    expect(() => check(historyWithReadback(rb), { ...rb, checkedAt: '2026-12-18T00:41:00Z' }))
      .toThrow('mismatch');
    const stale = readback(failure, '2026-12-18T00:30:00Z');
    expect(() => check(historyWithReadback(stale), stale)).toThrow('mismatch');
  });

  it('does not admit success, candidate receipts, phase changes, or other attempts as non-success proof', () => {
    const correct = readback();
    for (const receipt of [
      { ...failure, status: 'success' }, { ...failure, schema: 'audit-verification-candidate:1', status: 'evidence_only' },
      { ...failure, attempt: '1' }, { ...failure, environment: 'production' }, { ...failure, createdAt: '2026-12-18T00:10:00Z' },
      { ...failure, target: {
        cutoverId: '15200000-0000-4000-8000-000000000005', ordinal: '1',
        ref: { ...correct.ref, name: 'archive/staging/substituted/manifests/1.json' },
      } },
    ]) {
      const rb = readback(receipt);
      expect(() => check(historyWithReadback(rb), rb)).toThrow('mismatch');
    }
    expect(() => check(historyWithReadback(correct, { terminal: {
      finishedAt: '2026-12-18T00:31:00Z', conclusion: 'success',
    } }), correct)).toThrow('mismatch');
  });

  it('requires the correct workflow, job, and step in the plan, source coverage, and selected attempt', () => {
    for (const changes of [
      { repository: 'example/other' }, { workflowPath: '.github/workflows/ci.yml' },
      { event: 'workflow_dispatch' }, { branch: 'feature' },
      { jobName: 'Audit verification (production)' }, { stepName: 'Require explicit enablement' },
    ]) {
      const wrongScope = { ...scope, ...changes };
      const wrongPlan = pinned({ ...schedule, scope: wrongScope });
      expect(() => inspectScheduledFinish(wrongPlan,
        pinned({ ...emptyHistory, windowDigest: wrongPlan.independentPinSha256 }), null, 'staging', now))
        .toThrow('mismatch');
      expect(() => check({ ...emptyHistory, scope: wrongScope })).toThrow('mismatch');
      const rb = readback();
      expect(() => check(historyWithReadback(rb, { scope: wrongScope }), rb)).toThrow('mismatch');
    }
  });

  it('requires complete attempt evidence and allows a covered earlier attempt when a rerun omitted the step', () => {
    const rb = readback();
    const history = historyWithReadback(rb, { runLatestAttempt: '3' });
    expect(check(history, rb)).toEqual({ status: 'finish_non_success_recorded', category: 'incomplete' });
    expect(check({ ...history, allAttemptJobsAndStepsCovered: false }, rb)).toEqual({ status: 'unresolved' });
    expect(() => check(historyWithReadback(rb, { runLatestAttempt: '1' }), rb)).toThrow('mismatch');
    expect(() => check(historyWithReadback(rb, { runLatestAttempt: undefined }), rb)).toThrow('mismatch');
  });

  it('rejects self-inconsistent pinned history and impossible timing', () => {
    for (const changes of [
      { environment: 'production' },
      { terminal: { finishedAt: '2026-12-18T01:03:00Z', conclusion: 'failure' } },
      { terminal: { finishedAt: '2026-12-18T00:09:59Z', conclusion: 'failure' } },
      { runCreatedAt: '2026-11-31T00:00:00Z' },
    ]) expect(() => check({ ...emptyHistory, latestRelevantAttempt: { ...attempt, ...changes } })).toThrow('mismatch');
    expect(() => check({ ...emptyHistory, windowDigest: 'f'.repeat(64) })).toThrow('mismatch');
    expect(() => inspectScheduledFinish(plan, { ...pinned(emptyHistory), independentPinSha256: 'f'.repeat(64) },
      null, 'staging', now)).toThrow('mismatch');
  });
});


describe('read-only scheduled completion recheck', () => {
  it('point-reads the independently observed generation and preserves a fixed non-success classification', async () => {
    const { ref, bytes } = readback();
    const read = vi.fn<Store['read']>().mockResolvedValue({ ref, bytes });
    await expect(reconcileScheduledFinish(plan, pinned(historyWithReadback(readback())), { read }, 'staging', now))
      .resolves.toEqual({ status: 'finish_non_success_recorded', category: 'incomplete' });
    expect(read).toHaveBeenCalledExactlyOnceWith(ref.name, ref.generation, expect.any(AbortSignal));
  });

  it('does not query storage without a complete history and a receipt observation', async () => {
    const read = vi.fn<Store['read']>();
    await expect(reconcileScheduledFinish(plan, pinned(emptyHistory), { read }, 'staging', now))
      .resolves.toEqual({ status: 'absent' });
    await expect(reconcileScheduledFinish(plan, pinned({ ...emptyHistory, latestRelevantAttempt: attempt }), { read }, 'staging', now))
      .resolves.toEqual({ status: 'finish_unresolved' });
    await expect(reconcileScheduledFinish(plan, pinned({ ...historyWithReadback(readback()), allRunPagesCovered: false }),
      { read }, 'staging', now)).resolves.toEqual({ status: 'unresolved' });
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps an unavailable generation unresolved and normalizes read errors', async () => {
    const history = pinned(historyWithReadback(readback()));
    const read = vi.fn<Store['read']>().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('temporary mock storage error'));
    await expect(reconcileScheduledFinish(plan, history, { read }, 'staging', now))
      .resolves.toEqual({ status: 'finish_unresolved' });
    await expect(reconcileScheduledFinish(plan, history, { read }, 'staging', now)).rejects.toThrow(/^unavailable$/);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('honors cancellation before and during a read and clips a stalled reader to its budget', async () => {
    const history = pinned(historyWithReadback(readback()));
    const abort = new AbortController();
    abort.abort();
    const read = vi.fn<Store['read']>().mockImplementation(() => new Promise(() => {}));
    await expect(reconcileScheduledFinish(plan, history, { read }, 'staging', now, abort.signal)).rejects.toThrow(/^incomplete$/);
    expect(read).not.toHaveBeenCalled();
    const active = new AbortController();
    const pending = reconcileScheduledFinish(plan, history, { read }, 'staging', now, active.signal);
    const interrupted = expect(pending).rejects.toThrow(/^incomplete$/);
    active.abort();
    await interrupted;
    expect(read.mock.calls[0][2]?.aborted).toBe(true);

    vi.useFakeTimers();
    try {
      const timeout = expect(reconcileScheduledFinish(plan, history, { read }, 'staging', now)).rejects.toThrow(/^incomplete$/);
      await vi.advanceTimersByTimeAsync(5_000);
      await timeout;
      expect(read.mock.calls[1][2]?.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
