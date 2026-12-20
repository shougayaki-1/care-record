import { z } from 'zod';
import { ArchiveFailure, encode, requireActive, requireCondition, sha256, type ObjectRef } from '@/utils/auditArchive/contracts';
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

function verifyPinnedResultReference(prepared: PreparedReceipt, now: number) {
  const { pinned, environment, attempt, stepFinished } = prepared;
  const path = `verification/${environment}/runs/${attempt.runId}/${attempt.attempt}.json`;
  const checked = time(pinned.checkedAt);
  requireCondition(pinned.ref.name === path
    && checked >= stepFinished && checked <= now && Number(pinned.ref.size) <= EVIDENCE_MAX_BYTES);
  return pinned;
}

function verifyReadTarget(prepared: PreparedReceipt, now: number) {
  requireCondition(prepared.conclusion !== 'success');
  return verifyPinnedResultReference(prepared, now);
}

// Resolve the scheduled attempt identity before a separate success reader is
// invoked. GitHub completion and this pointer are not proof of success.
export function prepareScheduledSuccessReadback(windowProof: unknown, historyProof: unknown,
  expectedEnvironment: unknown, now: number) {
  const prepared = prepareScheduledFinish(windowProof, historyProof, false, expectedEnvironment, now);
  if (prepared.status !== 'receipt_expected') return prepared;
  if (prepared.conclusion !== 'success') return { status: 'not_successful' as const };
  const { ref } = verifyPinnedResultReference(prepared, now);
  return {
    status: 'success_pointer_only' as const,
    environment: prepared.environment, cutoverId: prepared.cutoverId,
    runId: prepared.attempt.runId, attempt: prepared.attempt.attempt,
    attemptStarted: prepared.attemptStarted, stepStarted: time(prepared.attempt.stepStartedAt),
    stepFinished: prepared.stepFinished, ref,
  };
}

function sameRef(actual: ObjectRef, expected: ObjectRef) {
  return actual.name === expected.name && actual.generation === expected.generation && actual.size === expected.size
    && actual.digest === expected.digest;
}

function classifyReceipt(prepared: PreparedReceipt, receiptReadback: unknown, now: number) {
  const pinned = verifyReadTarget(prepared, now);
  const observed = readbackSchema.safeParse(receiptReadback);
  requireCondition(observed.success);
  const { ref: actual, bytes, checkedAt } = observed.data;
  const expected = pinned.ref;
  requireCondition(sameRef(actual, expected) && String(bytes.length) === expected.size && checkedAt === pinned.checkedAt);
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

// A provider must expose a stream for one exact generation; a buffered Store
// read cannot enforce the receipt limit while receiving the body.
interface ScheduledReceiptReader {
  open(ref: Readonly<ObjectRef>, options: { maxBytes: number; signal: AbortSignal }):
    Promise<{ ref: ObjectRef; body: ReadableStream<Uint8Array> } | null>;
}

async function readReceiptBody(body: ReadableStream<Uint8Array>, expectedSize: number, expiresAt: number,
  signal: AbortSignal) {
  const stream = body.getReader();
  const cancel = () => { void stream.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    ensureReadbackTime(expiresAt, signal);
    // The fixed buffer is at most 16 KiB; a chunk that would overrun it is
    // rejected before copying it. Do not buffer the remainder of the stream.
    const bytes = Buffer.alloc(expectedSize);
    let length = 0;
    for (;;) {
      const part = await stream.read();
      ensureReadbackTime(expiresAt, signal);
      if (part.done) break;
      requireCondition(part.value.byteLength <= expectedSize - length);
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
    requireCondition(length === expectedSize);
    return bytes;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}

function ensureReadbackTime(expiresAt: number, signal?: AbortSignal) {
  requireActive(signal);
  // The timer callback can be delayed by the host. Check monotonic time even
  // if headers, body or classification finish before the callback runs.
  if (performance.now() >= expiresAt) throw new ArchiveFailure('incomplete');
}

// This cannot issue a receipt or attest that the earlier observation happened.
// The caller supplies independent pins and a dedicated, read-only streaming port.
export async function reconcileScheduledFinish(windowProof: unknown, historyProof: unknown,
  reader: ScheduledReceiptReader, expectedEnvironment: unknown, now = Date.now(), signal?: AbortSignal) {
  const prepared = prepareScheduledFinish(windowProof, historyProof, false, expectedEnvironment, now);
  if (prepared.status !== 'receipt_expected') return prepared;
  const pinned = verifyReadTarget(prepared, now);
  const wallDeadline = Date.now() + READBACK_BUDGET_MS;
  const expiresAt = performance.now() + READBACK_BUDGET_MS;
  const maxBytes = Number(pinned.ref.size);
  try {
    const result = await withinDeadline(async readSignal => {
      ensureReadbackTime(expiresAt, readSignal);
      const observed = await reader.open(Object.freeze({ ...pinned.ref }), { maxBytes, signal: readSignal });
      try {
        ensureReadbackTime(expiresAt, readSignal);
        if (observed === null) return { status: 'finish_unresolved' as const };
        requireCondition(sameRef(observed.ref, pinned.ref));
      } catch (error) {
        if (observed) void observed.body.cancel().catch(() => {});
        throw error;
      }
      const bytes = await readReceiptBody(observed.body, maxBytes, expiresAt, readSignal);
      // checkedAt is the prior observation pinned in the independent history,
      // not a clock reading supplied by the transport or this new read.
      const status = classifyReceipt(prepared, { ref: observed.ref, bytes, checkedAt: pinned.checkedAt }, now);
      ensureReadbackTime(expiresAt, readSignal);
      return status;
    }, wallDeadline, signal);
    ensureReadbackTime(expiresAt, signal);
    return result;
  } catch (error) {
    if (error instanceof ArchiveFailure) throw error;
    throw new ArchiveFailure('unavailable');
  }
}
