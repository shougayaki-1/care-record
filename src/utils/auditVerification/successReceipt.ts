import { z } from 'zod';
import { ArchiveFailure, encode, refSchema, requireCondition, sha256, type Store } from '@/utils/auditArchive/contracts';
import { readCurrentExactArchiveObject, readPreservedArchive, verifyPreservedBaselineInventory } from '@/utils/auditArchive/publisher';
import { candidateV2InventoryDigest } from './candidateReceipt';
import { withinDeadline } from './deadline';
import { inspectPreservation, type VerificationSnapshotSource } from './inspect';
import { runMetadataSchema } from './receipt';
import { verificationStores } from './stores';

const pin = refSchema.strict();
const principal = z.string().regex(/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/);
export const verificationSuccessContextSchema = z.strictObject({
  run: runMetadataSchema.extend({ environment: z.enum(['staging','production']) }),
  completedAt: z.iso.datetime(),
  control: pin,
  baseline: pin,
  manifest: pin,
  cutoverId: z.uuid(),
  ordinal: z.string().regex(/^[1-9][0-9]*$/),
  snapshotRun: z.uuid(),
  bucket: z.string().regex(/^[a-z0-9-]{3,63}$/),
  issuerPrincipal: principal,
  readerPrincipal: principal,
});
const freshCreationSchema = z.strictObject({
  provider: z.literal('gcs'),
  disposition: z.literal('created'),
  ifGenerationMatch: z.literal('0'),
  responseStatus: z.union([z.literal(200), z.literal(201)]),
  bucket: z.string(),
  issuerPrincipal: principal,
  createdAt: z.iso.datetime(),
  ref: pin,
});
const maxRunMs = 30 * 60_000;
const maxArchiveAgeMs = 26 * 60 * 60_000;
type Inspection = Awaited<ReturnType<typeof inspectPreservation>>;
type Archive = Awaited<ReturnType<typeof readPreservedArchive>>;

function samePin(a: z.infer<typeof pin>, b: z.infer<typeof pin>) {
  return a.name === b.name && a.generation === b.generation && a.size === b.size && a.digest === b.digest;
}

/** Proposed canonical bytes for a future success receipt. Callers must use
 * preservation inspection and archive replay obtained from separate readers.
 * This function cannot authorize, create, or signal receipt success. */
export function expectedVerificationSuccess(context: unknown, inspected: Inspection, archive: Archive, now: number) {
  const approved = verificationSuccessContextSchema.parse(context);
  const { run, cutoverId, ordinal, completedAt, control, baseline, manifest } = approved;
  const started = Date.parse(run.createdAt);
  const completed = Date.parse(completedAt);
  const stored = Date.parse(archive.latestComplete);
  requireCondition(Number.isFinite(now) && Number.isFinite(stored) && Number.isFinite(started) && Number.isFinite(completed)
    && started <= completed && completed <= now && completed - started <= maxRunMs && stored <= completed);
  requireCondition(approved.issuerPrincipal !== approved.readerPrincipal && approved.bucket.includes(`-${run.environment}-`)
    && inspected.snapshotRun === approved.snapshotRun
    && control.name === `control/${run.environment}/${cutoverId}/control.json`
    && baseline.name === `control/${run.environment}/${cutoverId}/baseline.json`
    && manifest.name === `archive/${run.environment}/${cutoverId}/manifests/${ordinal}.json`
    && archive.cutoverId === cutoverId && inspected.cutoverId === cutoverId
    && archive.ordinal === ordinal && inspected.targetOrdinal === ordinal
    && samePin(baseline, archive.baselineRef) && samePin(manifest, archive.manifestRef)
    && samePin(manifest, inspected.targetManifest) && inspected.v1Count === archive.v1Count
    && inspected.archivedRows === String(archive.inventory.size));
  if (completed - stored > maxArchiveAgeMs || inspected.newerRows !== '0'
    || !inspected.legacyRecomputationAvailable || inspected.recomputedRows !== archive.v1Count
    || inspected.legacyAnomalies !== '0') throw new ArchiveFailure('incomplete');

  const heads = [...archive.positions].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([scope, head]) => [scope, head.sequence, head.hash]);
  return encode({
    schema:'audit-verification-success:1', status:'success', verifierVersion:'audit-verifier:1',
    environment:run.environment, runId:run.runId, attempt:run.attempt, startedAt:run.createdAt, completedAt,
    runUrl:`https://github.com/shougayaki-1/care-record/actions/runs/${run.runId}`, snapshotRun:approved.snapshotRun,
    cutoverId, ordinal, control, baseline, manifest,
    coverage:{
      v1Rows:archive.v1Count, v1Digest:archive.v1Digest, recomputedV1Rows:inspected.recomputedRows,
      anomalousV1Rows:inspected.legacyAnomalies, v2Rows:inspected.archivedRows,
      v2InventoryDigest:candidateV2InventoryDigest(archive.inventory), headsDigest:sha256(encode(heads)),
      scopes:String(heads.length), pages:String(inspected.pages), finalPage:true, historicalVerdict:'unresolved',
    },
  });
}

interface Readback {
  archive: Store;
  source: Pick<VerificationSnapshotSource, 'page' | 'recompute'>;
  // A trusted connector must verify the issuer's successful create-only
  // provider response for this attempt. An object read, 412, or lost response
  // cannot satisfy this API, even when the object bytes match.
  verifyFreshCreation(ref: z.infer<typeof pin>, signal: AbortSignal): Promise<unknown>;
  // Return the effective authenticated reader and its narrowly scoped stores
  // together. A configured email or different JS object alone is insufficient.
  connectIndependentReader(signal: AbortSignal): Promise<{
    principal: string; bucket: string; archive: Store; receipts: Store;
  }>;
}

/** Stopped before issuance by design. Independent adapters and the approval pin
 * must be authenticated outside this function. Existing bytes alone cannot
 * authorize a run or establish a successful create. */
export async function inspectVerificationSuccessReadback(context: unknown, receiptInput: unknown, inputs: Readback,
  settingsPin: z.infer<typeof pin>, budgetMs = maxRunMs, createdNoLaterThan?: number) {
  const approved = verificationSuccessContextSchema.parse(context);
  const receipt = pin.parse(receiptInput);
  const key = `verification/${approved.run.environment}/runs/${approved.run.runId}/${approved.run.attempt}.json`;
  requireCondition(receipt.name === key && approved.bucket.includes(`-${approved.run.environment}-`)
    && approved.issuerPrincipal !== approved.readerPrincipal);
  if (!Number.isInteger(budgetMs) || budgetMs < 2 || budgetMs > maxRunMs) throw new ArchiveFailure('incomplete');
  requireCondition(createdNoLaterThan === undefined || Number.isFinite(createdNoLaterThan));
  const deadline = Date.now() + budgetMs;
  const issued = freshCreationSchema.parse(await withinDeadline(
    signal => inputs.verifyFreshCreation(receipt, signal), deadline));
  const created = Date.parse(issued.createdAt);
  requireCondition(issued.bucket === approved.bucket && issued.issuerPrincipal === approved.issuerPrincipal
    && samePin(issued.ref, receipt) && created >= Date.parse(approved.completedAt)
    && created <= Date.now() && created - Date.parse(approved.run.createdAt) <= maxRunMs
    && (createdNoLaterThan === undefined || created <= createdNoLaterThan));
  const reader = await withinDeadline(signal => inputs.connectIndependentReader(signal), deadline);
  requireCondition(reader.principal === approved.readerPrincipal && reader.bucket === approved.bucket);
  const { archiveStore } = verificationStores(approved.run.environment, inputs.archive, reader.receipts);
  const independent = verificationStores(approved.run.environment, reader.archive, reader.receipts);
  const inspected = await withinDeadline(signal => inspectPreservation(archiveStore, approved.control,
    approved.run.environment, {
      snapshotRun:approved.snapshotRun,
      page:inputs.source.page.bind(inputs.source),
      recompute:inputs.source.recompute?.bind(inputs.source),
    }, Math.max(1, deadline - Date.now()), settingsPin, signal), deadline);
  const pins = [approved.control, approved.baseline, approved.manifest, settingsPin];
  async function checkCurrentPins() {
    for (const ref of pins) {
      await withinDeadline(() => readCurrentExactArchiveObject(independent.archiveStore, ref), deadline);
    }
  }
  await checkCurrentPins();
  const replayDeadline = Math.min(deadline, Date.now() + 40_000);
  await withinDeadline(() => verifyPreservedBaselineInventory(independent.archiveStore, approved.control,
    approved.run.environment, replayDeadline - Date.now()), replayDeadline);
  const replay = await withinDeadline(() => readPreservedArchive(independent.archiveStore, approved.control,
    approved.run.environment, replayDeadline - Date.now()), replayDeadline);
  const expected = expectedVerificationSuccess(approved, inspected, replay, Date.now());
  const saved = await withinDeadline(() => readCurrentExactArchiveObject(independent.receiptStore, receipt), deadline);
  requireCondition(saved.bytes.equals(expected));
  await checkCurrentPins();
  if (Date.now() >= deadline) throw new ArchiveFailure('incomplete');
  return { status:'success_contract_evidence_only' as const };
}
