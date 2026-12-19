import { z } from 'zod';
import { ArchiveFailure, encode, requireActive, requireCondition, sha256, type Store } from '@/utils/auditArchive/contracts';
import { withinDeadline } from './deadline';

const EVIDENCE_MAX_BYTES = 16 * 1024;
const READBACK_BUDGET_MS = 5_000;

const env = z.enum(['staging', 'production']);
const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const attemptId = z.string().regex(/^[1-9][0-9]{0,5}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.strictObject({ name: z.string().min(1).max(512), generation: id, size: id, digest: hash });
const pin = z.strictObject({ bytes: z.instanceof(Buffer), independentPinSha256: hash });
const scope = z.strictObject({
  repository: z.literal('shougayaki-1/care-record'),
  workflowPath: z.literal('.github/workflows/audit-verification-manual.yml'),
  event: z.literal('schedule'),
  branch: z.literal('main'),
  jobName: z.enum(['Audit verification (staging)', 'Audit verification (production)']),
  stepName: z.literal('Verify audit preservation'),
});
const windowSchema = z.strictObject({
  schema: z.literal('audit-scheduled-evidence-window:1'),
  environment: env, scope, cutoverId: z.uuid(), opensAt: date, latestStartAt: date, closesAt: date,
});
const historySchema = z.strictObject({
  schema: z.literal('audit-scheduled-evidence-history:1'),
  environment: env, scope, windowDigest: hash,
  coversFrom: date, coversThrough: date,
  allRunPagesCovered: z.boolean(),
  // The source attests all per-attempt job pages and steps were examined for
  // every returned run, including reruns whose job selection changed.
  allAttemptJobsAndStepsCovered: z.boolean(),
  latestRelevantAttempt: z.strictObject({
    environment: env, scope,
    runId: id, attempt: attemptId, runLatestAttempt: attemptId,
    runCreatedAt: date, attemptStartedAt: date, stepStartedAt: date,
    terminal: z.strictObject({
      finishedAt: date,
      conclusion: z.enum(['success', 'failure', 'timed_out', 'cancelled']),
    }).nullable(),
    resultReadback: z.strictObject({ ref, checkedAt: date }).nullable(),
  }).nullable(),
});
const failureReceipt = z.strictObject({
  schema: z.literal('audit-verification-result:1'), environment: env, runId: id, attempt: attemptId,
  runUrl: z.string().max(150), verifierVersion: z.literal('audit-verifier:1'), createdAt: date,
  status: z.enum(['mismatch', 'incomplete', 'unavailable']),
  target: z.strictObject({ cutoverId: z.uuid(), ordinal: id, ref }).optional(),
});
const readbackSchema = z.strictObject({ ref, bytes: z.instanceof(Buffer), checkedAt: date });

function time(value: string) {
  const utc = value.includes('.') ? value : value.replace('Z', '.000Z');
  const ms = Date.parse(utc);
  requireCondition(Number.isFinite(ms) && new Date(ms).toISOString() === utc);
  return ms;
}

function decode<T>(schema: z.ZodType<T>, bytes: Buffer, expectedDigest: string): T {
  requireCondition(bytes.length > 0 && bytes.length <= EVIDENCE_MAX_BYTES && sha256(bytes) === expectedDigest);
  let data: unknown;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new ArchiveFailure('mismatch'); }
  const parsed = schema.safeParse(data);
  requireCondition(parsed.success);
  // Reject ambiguous encoding, including duplicate keys. Do not accept a pin
  // supplied by the document whose integrity is being checked.
  requireCondition(bytes.equals(encode(parsed.data)));
  return parsed.data;
}

function read<T>(schema: z.ZodType<T>, envelope: unknown) {
  const parsed = pin.safeParse(envelope);
  requireCondition(parsed.success);
  return { value: decode(schema, parsed.data.bytes, parsed.data.independentPinSha256), digest: parsed.data.independentPinSha256 };
}

// Independent, pinned coverage is not provided by the prototype scheduler.
// This classifies supplied evidence only; no caller in the runtime wires it in.
function prepareScheduledFinish(windowProof: unknown, historyProof: unknown, hasReadback: boolean,
  expectedEnvironment: unknown, now: number) {
  const environment = env.safeParse(expectedEnvironment);
  requireCondition(environment.success && Number.isFinite(now));
  const window = read(windowSchema, windowProof);
  const { value: history } = read(historySchema, historyProof);
  const jobName = `Audit verification (${environment.data})`;
  // The strict shared scope schema fixes repo/workflow/event/branch/step.
  // Match the remaining variable field to the independent expected environment
  // even for empty histories, before drawing any conclusion from absence.
  requireCondition(window.value.environment === environment.data && history.environment === environment.data
    && window.value.scope.jobName === jobName && history.scope.jobName === jobName && history.windowDigest === window.digest);
  const start = time(window.value.opensAt);
  const latestStart = time(window.value.latestStartAt);
  const end = time(window.value.closesAt);
  const from = time(history.coversFrom);
  const through = time(history.coversThrough);
  requireCondition(start <= latestStart && latestStart < end && from <= through && through <= now);

  const complete = history.allRunPagesCovered && history.allAttemptJobsAndStepsCovered && from <= start;
  const attempt = history.latestRelevantAttempt;
  if (attempt === null) {
    requireCondition(!hasReadback);
    if (!complete) return { status: 'unresolved' as const };
    if (now < end) return { status: 'pending' as const };
    return { status: through >= end ? 'absent' as const : 'unresolved' as const };
  }
  requireCondition(attempt.environment === environment.data && attempt.scope.jobName === jobName
    && Number(attempt.attempt) <= Number(attempt.runLatestAttempt));
  const runCreated = time(attempt.runCreatedAt);
  const attemptStarted = time(attempt.attemptStartedAt);
  const stepStarted = time(attempt.stepStartedAt);
  requireCondition(runCreated <= attemptStarted && attemptStarted <= stepStarted && stepStarted <= through);
  const terminal = attempt.terminal;
  const stepFinished = terminal && time(terminal.finishedAt);
  requireCondition(stepFinished === null || (stepStarted <= stepFinished && stepFinished <= through));
  if (!complete) return { status: 'unresolved' as const };
  // A retry of an older scheduled run does not fill the new window.
  if (runCreated < start || stepStarted < start) {
    return { status: now < end ? 'pending' as const : through >= end ? 'stale' as const : 'unresolved' as const };
  }
  if (stepStarted > latestStart || (stepFinished !== null && stepFinished > end)) return { status: 'outside_window' as const };
  if (terminal === null || stepFinished === null) {
    requireCondition(!hasReadback && attempt.resultReadback === null);
    return { status: now < end ? 'pending' as const : 'unresolved' as const };
  }
  if (attempt.resultReadback === null) return { status: 'finish_unresolved' as const };
  return { status: 'receipt_expected' as const, environment: environment.data, cutoverId: window.value.cutoverId,
    attempt, attemptStarted, stepFinished, conclusion: terminal.conclusion, pinned: attempt.resultReadback };
}

type PreparedReceipt = Extract<ReturnType<typeof prepareScheduledFinish>, { status: 'receipt_expected' }>;

function verifyReadTarget(prepared: PreparedReceipt, now: number) {
  const { pinned, environment, attempt, stepFinished, conclusion } = prepared;
  const path = `verification/${environment}/runs/${attempt.runId}/${attempt.attempt}.json`;
  const checked = time(pinned.checkedAt);
  requireCondition(conclusion !== 'success' && pinned.ref.name === path
    && checked >= stepFinished && checked <= now && Number(pinned.ref.size) <= EVIDENCE_MAX_BYTES);
  return pinned;
}

function classifyReceipt(prepared: PreparedReceipt, receiptReadback: unknown, now: number) {
  const pinned = verifyReadTarget(prepared, now);
  const observed = readbackSchema.safeParse(receiptReadback);
  requireCondition(observed.success);
  const { ref: actual, bytes, checkedAt } = observed.data;
  const expected = pinned.ref;
  requireCondition(actual.name === expected.name
    && actual.generation === expected.generation && actual.size === expected.size && actual.digest === expected.digest
    && String(bytes.length) === expected.size && checkedAt === pinned.checkedAt);
  const receipt = decode(failureReceipt, bytes, expected.digest);
  requireCondition(receipt.environment === prepared.environment && receipt.runId === prepared.attempt.runId
    && receipt.attempt === prepared.attempt.attempt && time(receipt.createdAt) === prepared.attemptStarted
    && receipt.runUrl === `https://github.com/shougayaki-1/care-record/actions/runs/${prepared.attempt.runId}`);
  if (receipt.target) requireCondition(receipt.target.cutoverId === prepared.cutoverId
    && receipt.target.ref.name === `archive/${prepared.environment}/${prepared.cutoverId}/manifests/${receipt.target.ordinal}.json`);
  return { status: 'finish_non_success_recorded' as const, category: receipt.status };
}

export function inspectScheduledFinish(windowProof: unknown, historyProof: unknown, receiptReadback: unknown,
  expectedEnvironment: unknown, now: number) {
  const prepared = prepareScheduledFinish(windowProof, historyProof, receiptReadback != null, expectedEnvironment, now);
  if (prepared.status !== 'receipt_expected') return prepared;
  if (receiptReadback == null) return { status: 'finish_unresolved' as const };
  return classifyReceipt(prepared, receiptReadback, now);
}

// Re-read one independently attested generation; this cannot create a receipt
// or attest that the earlier observation actually happened. The caller must
// supply both independent pins and a read-only, dedicated evidence reader.
export async function reconcileScheduledFinish(windowProof: unknown, historyProof: unknown,
  reader: Pick<Store, 'read'>, expectedEnvironment: unknown, now = Date.now(), signal?: AbortSignal) {
  const prepared = prepareScheduledFinish(windowProof, historyProof, false, expectedEnvironment, now);
  if (prepared.status !== 'receipt_expected') return prepared;
  const pinned = verifyReadTarget(prepared, now);
  let observed: Awaited<ReturnType<Store['read']>>;
  try {
    observed = await withinDeadline(
      readSignal => reader.read(pinned.ref.name, pinned.ref.generation, readSignal),
      Date.now() + READBACK_BUDGET_MS, signal,
    );
  } catch (error) {
    if (error instanceof ArchiveFailure) throw error;
    throw new ArchiveFailure('unavailable');
  }
  requireActive(signal);
  if (observed === null) return { status: 'finish_unresolved' as const };
  // checkedAt is the separate prior observation pinned in the Actions history,
  // not a clock reading supplied by the storage adapter or this new read.
  return classifyReceipt(prepared, { ref: observed.ref, bytes: observed.bytes, checkedAt: pinned.checkedAt }, now);
}
