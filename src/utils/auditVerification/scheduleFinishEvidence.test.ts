import { describe, expect, it, vi } from 'vitest';
import { encode, sha256 } from '@/utils/auditArchive/contracts';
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


type OpenReceipt = Parameters<typeof reconcileScheduledFinish>[2]['open'];

function receiptStream(bytes: Buffer) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const boundary = Math.floor(bytes.length / 2);
      controller.enqueue(bytes.subarray(0, boundary));
      controller.enqueue(bytes.subarray(boundary));
      controller.close();
    },
  });
}

describe('read-only scheduled completion recheck', () => {
  it('point-reads the independently observed generation and preserves a fixed non-success classification', async () => {
    const { ref, bytes } = readback();
    const open = vi.fn<OpenReceipt>().mockResolvedValue({ ref, body: receiptStream(bytes) });
    await expect(reconcileScheduledFinish(plan, pinned(historyWithReadback(readback())), { open }, 'staging', now))
      .resolves.toEqual({ status: 'finish_non_success_recorded', category: 'incomplete' });
    expect(open).toHaveBeenCalledExactlyOnceWith(ref, { maxBytes: bytes.length, signal: expect.any(AbortSignal) });
  });

  it('does not query storage without a complete history and a receipt observation', async () => {
    const open = vi.fn<OpenReceipt>();
    await expect(reconcileScheduledFinish(plan, pinned(emptyHistory), { open }, 'staging', now))
      .resolves.toEqual({ status: 'absent' });
    await expect(reconcileScheduledFinish(plan, pinned({ ...emptyHistory, latestRelevantAttempt: attempt }), { open }, 'staging', now))
      .resolves.toEqual({ status: 'finish_unresolved' });
    await expect(reconcileScheduledFinish(plan, pinned({ ...historyWithReadback(readback()), allRunPagesCovered: false }),
      { open }, 'staging', now)).resolves.toEqual({ status: 'unresolved' });
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps an unavailable generation unresolved and normalizes read errors', async () => {
    const history = pinned(historyWithReadback(readback()));
    const open = vi.fn<OpenReceipt>().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('temporary mock storage error'));
    await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now))
      .resolves.toEqual({ status: 'finish_unresolved' });
    await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^unavailable$/);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('honors cancellation before and during a read and clips a stalled opener to its budget', async () => {
    const history = pinned(historyWithReadback(readback()));
    const abort = new AbortController();
    abort.abort();
    const open = vi.fn<OpenReceipt>().mockImplementation(() => new Promise(() => {}));
    await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now, abort.signal)).rejects.toThrow(/^incomplete$/);
    expect(open).not.toHaveBeenCalled();
    const active = new AbortController();
    const pending = reconcileScheduledFinish(plan, history, { open }, 'staging', now, active.signal);
    const interrupted = expect(pending).rejects.toThrow(/^incomplete$/);
    active.abort();
    await interrupted;
    expect(open.mock.calls[0][1].signal.aborted).toBe(true);

    vi.useFakeTimers();
    try {
      const timeout = expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^incomplete$/);
      await vi.advanceTimersByTimeAsync(5_000);
      await timeout;
      expect(open.mock.calls[1][1].signal.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('cancels oversized and short streams without accepting partial bytes', async () => {
    const record = readback();
    const history = pinned(historyWithReadback(record));
    const cancel = vi.fn();
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(16 * 1024 + 1)); },
      cancel,
    });
    const short = receiptStream(record.bytes.subarray(0, -1));
    const open = vi.fn<OpenReceipt>().mockResolvedValueOnce({ ref: record.ref, body: oversized })
      .mockResolvedValueOnce({ ref: record.ref, body: short });
    await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^mismatch$/);
    expect(cancel).toHaveBeenCalledOnce();
    await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^mismatch$/);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('cancels a stalled body at the deadline even after the opener has returned', async () => {
    const record = readback();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const open = vi.fn<OpenReceipt>().mockResolvedValue({ ref: record.ref, body });
    const history = pinned(historyWithReadback(record));
    vi.useFakeTimers();
    try {
      const timeout = expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^incomplete$/);
      await vi.advanceTimersByTimeAsync(5_000);
      await timeout;
      expect(cancel).toHaveBeenCalledOnce();
      expect(open).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('rejects a response completed at the monotonic deadline before a timer callback can run', async () => {
    const record = readback();
    const history = pinned(historyWithReadback(record));
    let elapsed = 5_100;
    const monotonic = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const open = vi.fn<OpenReceipt>().mockImplementation(async () => {
      elapsed += 5_000;
      return { ref: record.ref, body };
    });
    try {
      await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^incomplete$/);
      expect(cancel).toHaveBeenCalledOnce();
      expect(open).toHaveBeenCalledOnce();
    } finally { monotonic.mockRestore(); }
  });

  it('rejects normal body bytes delivered after the monotonic deadline', async () => {
    const record = readback();
    const history = pinned(historyWithReadback(record));
    let elapsed = 5_100;
    const monotonic = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    const cancel = vi.fn();
    try {
      const open = vi.fn<OpenReceipt>().mockImplementation(async () => ({
        ref: record.ref,
        body: new ReadableStream<Uint8Array>({
          pull(controller) { elapsed = 10_101; controller.enqueue(record.bytes); },
          cancel,
        }, { highWaterMark: 0 }),
      }));
      await expect(reconcileScheduledFinish(plan, history, { open }, 'staging', now)).rejects.toThrow(/^incomplete$/);
      expect(cancel).toHaveBeenCalledOnce();
    } finally { monotonic.mockRestore(); }
  });
});
