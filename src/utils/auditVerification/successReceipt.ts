import { z } from 'zod';
import { ArchiveFailure, encode, refSchema, requireCondition, sha256, type Store } from '@/utils/auditArchive/contracts';
import { readCurrentExactArchiveObject, readPreservedArchive } from '@/utils/auditArchive/publisher';
import { candidateV2InventoryDigest } from './candidateReceipt';
import { withinDeadline } from './deadline';
import { inspectPreservation, type VerificationSnapshotSource } from './inspect';
import { runMetadataSchema } from './receipt';
import { verificationStores } from './stores';

const pin = refSchema.strict();
const contextSchema = z.strictObject({
  run: runMetadataSchema.extend({ environment: z.enum(['staging','production']) }),
  completedAt: z.iso.datetime(),
  control: pin,
  baseline: pin,
  manifest: pin,
  cutoverId: z.uuid(),
  ordinal: z.string().regex(/^[1-9][0-9]*$/),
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
  const approved = contextSchema.parse(context);
  const { run, cutoverId, ordinal, completedAt, control, baseline, manifest } = approved;
  const started = Date.parse(run.createdAt);
  const completed = Date.parse(completedAt);
  const stored = Date.parse(archive.latestComplete);
  requireCondition(Number.isFinite(now) && Number.isFinite(stored) && Number.isFinite(started) && Number.isFinite(completed)
    && started <= completed && completed <= now && completed - started <= maxRunMs && stored <= completed);
  requireCondition(control.name === `control/${run.environment}/${cutoverId}/control.json`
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
    runUrl:`https://github.com/shougayaki-1/care-record/actions/runs/${run.runId}`, snapshotRun:inspected.snapshotRun,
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
  independentArchive: Store;
  independentReceipts: Store;
  source: VerificationSnapshotSource;
}

/** Stopped before issuance by design. Independent adapters and the approval pin
 * must be authenticated outside this function. Existing bytes alone cannot
 * authorize a run or establish a successful create. */
export async function inspectVerificationSuccessReadback(context: unknown, receiptInput: unknown, inputs: Readback,
  settingsPin: z.infer<typeof pin>, budgetMs = maxRunMs) {
  const approved = contextSchema.parse(context);
  const receipt = pin.parse(receiptInput);
  const key = `verification/${approved.run.environment}/runs/${approved.run.runId}/${approved.run.attempt}.json`;
  requireCondition(receipt.name === key && inputs.archive !== inputs.independentArchive
    && inputs.archive !== inputs.independentReceipts && inputs.independentArchive !== inputs.independentReceipts);
  if (!Number.isInteger(budgetMs) || budgetMs < 2 || budgetMs > maxRunMs) throw new ArchiveFailure('incomplete');
  const deadline = Date.now() + budgetMs;
  const { archiveStore } = verificationStores(approved.run.environment, inputs.archive, inputs.independentReceipts);
  const independent = verificationStores(approved.run.environment, inputs.independentArchive, inputs.independentReceipts);
  const inspected = await withinDeadline(signal => inspectPreservation(archiveStore, approved.control,
    approved.run.environment, inputs.source, Math.max(1, deadline - Date.now()), settingsPin, signal), deadline);
  const replay = await withinDeadline(async () => {
    await readCurrentExactArchiveObject(independent.archiveStore, approved.control);
    await readCurrentExactArchiveObject(independent.archiveStore, approved.baseline);
    return readPreservedArchive(independent.archiveStore, approved.control, approved.run.environment,
      Math.min(40_000, deadline - Date.now()));
  }, deadline);
  const expected = expectedVerificationSuccess(approved, inspected, replay, Date.now());
  const saved = await withinDeadline(() => readCurrentExactArchiveObject(independent.receiptStore, receipt), deadline);
  requireCondition(saved.bytes.equals(expected));
  await withinDeadline(() => readCurrentExactArchiveObject(independent.archiveStore, approved.manifest), deadline);
  return { status:'success_contract_evidence_only' as const };
}
