import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchiveFailure, encode, sha256, type ObjectRef } from '@/utils/auditArchive/contracts';
import { inspectVerificationSuccessReadback } from './successReceipt';
import { inspectScheduledSuccessEvidence } from './scheduledSuccessEvidence';

vi.mock('./successReceipt', async (importOriginal) => ({
  ...await importOriginal<typeof import('./successReceipt')>(),
  inspectVerificationSuccessReadback: vi.fn(),
}));

const cutoverId = '15200000-0000-4000-8000-000000000004';
const started = '2026-12-18T00:02:00Z';
const runCompleted = '2026-12-18T00:30:00Z';
const stepFinished = '2026-12-18T00:31:00Z';
const dayMs = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-12-18T01:10:00Z');
const scope = {
  repository: 'shougayaki-1/care-record', workflowPath: '.github/workflows/audit-verification-manual.yml',
  event: 'schedule', branch: 'main', jobName: 'Audit verification (staging)', stepName: 'Verify audit preservation',
};
function envelope(value: unknown) {
  const bytes = encode(value);
  return { bytes, independentPinSha256: sha256(bytes) };
}
function pin(name: string): ObjectRef {
  return { name, generation: '90071992547409931', size: '200', digest: 'c'.repeat(64) };
}
const windowProof = envelope({
  schema: 'audit-scheduled-evidence-window:1', environment: 'staging', scope, cutoverId,
  opensAt: '2026-12-18T00:00:00Z', latestStartAt: '2026-12-18T00:45:00Z', closesAt: '2026-12-18T01:00:00Z',
});
const successPin = pin('verification/staging/runs/745/2.json');
const attempt = {
  environment: 'staging', scope, runId: '745', attempt: '2', runLatestAttempt: '3',
  runCreatedAt: '2026-12-18T00:01:00Z', attemptStartedAt: started, stepStartedAt: '2026-12-18T00:04:00Z',
  terminal: { finishedAt: stepFinished, conclusion: 'success' },
  resultReadback: { ref: successPin, checkedAt: '2026-12-18T00:40:00Z' },
};
const complete = {
  schema: 'audit-scheduled-evidence-history:1',
  environment: 'staging', scope, windowDigest: windowProof.independentPinSha256,
  coversFrom: '2026-12-17T23:50:00Z', coversThrough: '2026-12-18T01:05:00Z',
  allRunPagesCovered: true, allAttemptJobsAndStepsCovered: true, latestRelevantAttempt: attempt,
};
const context = {
  run: { environment: 'staging', runId: '745', attempt: '2', createdAt: started },
  completedAt: runCompleted, cutoverId, ordinal: '1',
  control: pin(`control/staging/${cutoverId}/control.json`),
  baseline: pin(`control/staging/${cutoverId}/baseline.json`),
  manifest: pin(`archive/staging/${cutoverId}/manifests/1.json`),
  snapshotRun: '15200000-0000-4000-8000-000000000005', bucket: 'care-test-staging-audit',
  issuerPrincipal: 'writer-care@test-staging.iam.gserviceaccount.com',
  readerPrincipal: 'reader-care@test-staging.iam.gserviceaccount.com',
};
const settingsPin = pin('control/staging/settings.json');
const inputs = {
  archive: { read: vi.fn(), list: vi.fn(), create: vi.fn() },
  source: { page: vi.fn() },
  verifyFreshCreation: vi.fn(), connectIndependentReader: vi.fn(),
};
const verify = vi.mocked(inspectVerificationSuccessReadback);
const base = { windowProof, historyProof: envelope(complete), expectedEnvironment: 'staging' as const,
  context, settingsPin, inputs, now, budgetMs: 8000 };

beforeEach(() => verify.mockReset().mockResolvedValue({ status: 'success_contract_evidence_only' }));

describe('scheduled success evidence joins the independent finish and success reader', () => {
  it('only uses the independently pinned receipt generation and bound terminal time', async () => {
    await expect(inspectScheduledSuccessEvidence(base)).resolves.toEqual({
      status: 'verified_candidate_within_window', activation: 'not_authorized',
    });
    expect(verify).toHaveBeenCalledExactlyOnceWith(context, successPin, inputs, settingsPin, 8000, Date.parse(stepFinished));
  });

  it('times eight days from the candidate completion, not the receipt observation', async () => {
    const cutoff = Date.parse(runCompleted) + 8 * dayMs;
    await expect(inspectScheduledSuccessEvidence({ ...base, now: cutoff })).resolves.toMatchObject({
      status: 'verified_candidate_within_window', activation: 'not_authorized',
    });
    await expect(inspectScheduledSuccessEvidence({ ...base, now: cutoff + 1 })).resolves.toMatchObject({
      status: 'verified_candidate_overdue', activation: 'not_authorized',
    });
  });

  it('never calls the success reader for a missing run, incomplete pages, a failure, or a run without readback', async () => {
    const cases = [
      [{ ...complete, latestRelevantAttempt: null }, 'absent'],
      [{ ...complete, allAttemptJobsAndStepsCovered: false }, 'unresolved'],
      [{ ...complete, latestRelevantAttempt: { ...attempt, resultReadback: null } }, 'finish_unresolved'],
      [{ ...complete, latestRelevantAttempt: { ...attempt, terminal: { ...attempt.terminal, conclusion: 'failure' } } }, 'not_successful'],
    ] as const;
    for (const [history, schedule] of cases) {
      await expect(inspectScheduledSuccessEvidence({ ...base, historyProof: envelope(history) })).resolves.toEqual({
        status: 'no_verified_success_evidence', schedule, activation: 'not_authorized',
      });
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not transfer a receipt from another attempt, monitor context, or completion window', async () => {
    const invalid = [
      { ...context, run: { ...context.run, attempt: '3' } },
      { ...context, run: { ...context.run, createdAt: '2026-12-18T00:02:01Z' } },
      { ...context, cutoverId: context.snapshotRun },
      { ...context, completedAt: '2026-12-18T00:03:59Z' },
      { ...context, completedAt: '2026-12-18T00:31:01Z' },
    ];
    for (const wrong of invalid) {
      await expect(inspectScheduledSuccessEvidence({ ...base, context: wrong })).rejects.toThrow('mismatch');
    }
    await expect(inspectScheduledSuccessEvidence({ ...base, expectedEnvironment: 'production' })).rejects.toThrow('mismatch');
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not convert an unavailable independent reader into fresh evidence', async () => {
    verify.mockRejectedValueOnce(new ArchiveFailure('unavailable'));
    await expect(inspectScheduledSuccessEvidence(base)).rejects.toMatchObject({ category: 'unavailable' });
  });
});

describe('independent provider creation result', () => {
  it('requires the candidate to exist by the scheduled step finish, not only before a later readback', async () => {
    const actual = await vi.importActual<typeof import('./successReceipt')>('./successReceipt');
    const issued = {
      provider: 'gcs', disposition: 'created', ifGenerationMatch: '0', responseStatus: 200,
      bucket: context.bucket, issuerPrincipal: context.issuerPrincipal, ref: successPin,
    };
    const readback = {
      ...inputs,
      verifyFreshCreation: vi.fn()
        .mockResolvedValueOnce({ ...issued, createdAt: '2026-12-18T00:31:01Z' })
        .mockResolvedValueOnce({ ...issued, createdAt: stepFinished }),
      connectIndependentReader: vi.fn().mockRejectedValue(new ArchiveFailure('unavailable')),
    };
    const run = () => actual.inspectVerificationSuccessReadback(context, successPin, readback, settingsPin, 8000, Date.parse(stepFinished));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await expect(run()).rejects.toMatchObject({ category: 'mismatch' });
      expect(readback.connectIndependentReader).not.toHaveBeenCalled();
      await expect(run()).rejects.toMatchObject({ category: 'unavailable' });
      expect(readback.connectIndependentReader).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });
});
