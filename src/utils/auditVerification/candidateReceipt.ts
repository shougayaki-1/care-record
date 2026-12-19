import { z } from 'zod';
import { ArchiveFailure, encode, requireCondition, sha256 } from '@/utils/auditArchive/contracts';

const environments = z.enum(['local', 'staging', 'production']);
const positive = z.string().regex(/^[1-9][0-9]{0,19}$/);
const count = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const isoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);
const maxReceiptBytes = 16 * 1024;
const maxRows = BigInt(200_000);
const maxRunMs = 30 * 60 * 1000;
const maxArchiveAgeMs = 26 * 60 * 60 * 1000;

const pin = z.strictObject({ name: z.string().min(1).max(512), generation: positive, size: positive, digest });
const identity = {
  environment: environments,
  runId: positive,
  attempt: z.string().regex(/^[1-9][0-9]{0,5}$/),
  startedAt: isoTime,
};
const anchors = {
  cutoverId: z.uuid(),
  ordinal: positive,
  control: pin,
  baseline: pin,
  manifest: pin,
};
const scope = z.string().regex(/^(global|org:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/);
const scopeHead = z.strictObject({
  scope,
  sequence: positive,
  hash: digest,
});
const side = {
  v1Rows: count,
  v1Digest: digest,
  v2Rows: count,
  v2InventoryDigest: digest,
  heads: z.array(scopeHead).max(200_000),
};
const coverageSummary = z.strictObject({
  v1Rows: count,
  v1Digest: digest,
  recomputedV1Rows: count,
  anomalousV1Rows: count,
  v2Rows: count,
  v2InventoryDigest: digest,
  scopes: count,
  headsDigest: digest,
  pages: positive,
  finalPage: z.literal(true),
  historicalVerdict: z.literal('unresolved'),
});

const expectations = z.strictObject({
  ...identity, ...anchors,
  observedManifest: pin,
  resultReadbackPin: pin,
  snapshot: z.strictObject({
    ...side,
    recomputedV1Rows: count,
    anomalousV1Rows: count,
    pages: positive,
    finalPage: z.boolean(),
  }),
  archive: z.strictObject({ ...side, complete: z.boolean(), completeAt: isoTime }),
});
const candidate = z.strictObject({
  schema: z.literal('audit-verification-candidate:1'),
  status: z.literal('evidence_only'),
  verifierVersion: z.literal('audit-verifier:1'),
  ...identity, ...anchors,
  runUrl: z.string(),
  completedAt: isoTime,
  coverage: coverageSummary,
});

type ObjectPin = z.infer<typeof pin>;
type ScopeHead = z.infer<typeof scopeHead>;

function millis(value: string) {
  const raw = value.includes('.') ? value : value.replace('Z', '.000Z');
  const result = Date.parse(raw);
  return Number.isFinite(result) && new Date(result).toISOString() === raw ? result : NaN;
}

function equalPin(a: ObjectPin, b: ObjectPin) {
  return a.name === b.name && a.generation === b.generation && a.size === b.size && a.digest === b.digest;
}

function sortedHeads(heads: ScopeHead[], rows: string) {
  const sorted = [...heads].sort((a, b) => a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0);
  let total = BigInt(0);
  sorted.forEach((head, index) => {
    requireCondition(index === 0 || head.scope !== sorted[index - 1].scope);
    total += BigInt(head.sequence);
  });
  requireCondition(total === BigInt(rows));
  return sorted;
}

// Derive the compact v2 commitment separately for the validated snapshot map
// and the validated archive map. The maps use their existing scope/sequence keys
// and raw-inventory digests; v1's distinct historical digest is not mixed in.
export function candidateV2InventoryDigest(inventory: ReadonlyMap<string, string>) {
  if (inventory.size > Number(maxRows)) throw new ArchiveFailure('incomplete');
  const rows = [...inventory].map(([key, hash]) => {
    const parts = key.split('/');
    requireCondition(parts.length === 2 && scope.safeParse(parts[0]).success
      && positive.safeParse(parts[1]).success && digest.safeParse(hash).success);
    return { key, scope: parts[0], sequence: BigInt(parts[1]), hash };
  });
  rows.sort((a, b) => a.scope < b.scope ? -1 : a.scope > b.scope ? 1
    : a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0);
  return sha256(encode(['audit-verification-v2-inventory:1', rows.map(row => [row.key, row.hash])]));
}

// Parser only. Callers must obtain the independent expectations from trusted
// inputs; copying values out of the candidate into its own expectations proves
// nothing. The existing worker does not invoke this or issue success receipts.
export function inspectCandidateReadback(observedPin: unknown, bytes: Buffer, expected: unknown, now: number) {
  const context = expectations.safeParse(expected);
  const observed = pin.safeParse(observedPin);
  requireCondition(context.success && observed.success && Number.isFinite(now));
  const check = context.data;
  const frozenAt = millis(check.startedAt);
  requireCondition(Number.isFinite(frozenAt) && frozenAt <= now);
  const targetPrefix = `control/${check.environment}/`;
  requireCondition(check.control.name.startsWith(targetPrefix)
    && check.baseline.name === `${targetPrefix}${check.cutoverId}/baseline.json`
    && check.manifest.name === `archive/${check.environment}/${check.cutoverId}/manifests/${check.ordinal}.json`
    && equalPin(check.manifest, check.observedManifest));
  // This reserved, unissued candidate namespace is intentionally distinct
  // from verification/.../runs/... and not writable by the current worker.
  requireCondition(check.resultReadbackPin.name === `verification/${check.environment}/candidates/${check.runId}/${check.attempt}.json`
    && equalPin(observed.data, check.resultReadbackPin)
    && Buffer.isBuffer(bytes) && bytes.length <= maxReceiptBytes
    && String(bytes.length) === observed.data.size && sha256(bytes) === observed.data.digest);
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new ArchiveFailure('mismatch'); }
  const parsed = candidate.safeParse(raw);
  requireCondition(parsed.success);
  const result = parsed.data;
  // Only the deliberately deterministic JSON encoding is accepted, so duplicate
  // keys or non-canonical bytes cannot hide a different reading of the proof.
  requireCondition(bytes.equals(encode(result)));
  const completedAt = millis(result.completedAt);
  requireCondition(result.environment === check.environment && result.runId === check.runId
    && result.attempt === check.attempt && result.startedAt === check.startedAt
    && result.runUrl === `https://github.com/shougayaki-1/care-record/actions/runs/${check.runId}`
    && Number.isFinite(completedAt) && frozenAt <= completedAt && completedAt <= now && completedAt - frozenAt <= maxRunMs
    && result.cutoverId === check.cutoverId && result.ordinal === check.ordinal
    && equalPin(result.control, check.control) && equalPin(result.baseline, check.baseline)
    && equalPin(result.manifest, check.manifest));

  const { snapshot, archive } = check;
  const archivedAt = millis(archive.completeAt);
  requireCondition(Number.isFinite(archivedAt) && archivedAt <= completedAt);
  const v1 = BigInt(snapshot.v1Rows);
  const v2 = BigInt(snapshot.v2Rows);
  requireCondition(snapshot.v1Rows === archive.v1Rows && snapshot.v1Digest === archive.v1Digest
    && BigInt(snapshot.recomputedV1Rows) <= v1 && BigInt(snapshot.anomalousV1Rows) <= v1);
  if (!snapshot.finalPage || !archive.complete || completedAt - archivedAt > maxArchiveAgeMs || BigInt(snapshot.pages) > BigInt(10_000)
    || v1 + v2 + BigInt(snapshot.heads.length) > maxRows
    || snapshot.recomputedV1Rows !== snapshot.v1Rows || snapshot.anomalousV1Rows !== '0'
    || BigInt(archive.v2Rows) < v2) throw new ArchiveFailure('incomplete');
  // This prototype does not accept a newer unarchived tail, even if all of
  // the earlier rows survive. Approval is needed for broader coverage rules.
  requireCondition(snapshot.v2Rows === archive.v2Rows && snapshot.v2InventoryDigest === archive.v2InventoryDigest);
  const snapshotHeads = sortedHeads(snapshot.heads, snapshot.v2Rows);
  const archiveHeads = sortedHeads(archive.heads, archive.v2Rows);
  const headBytes = (heads: ScopeHead[]) => encode(heads.map(h => [h.scope, h.sequence, h.hash]));
  const headsBytes = headBytes(snapshotHeads);
  requireCondition(headsBytes.equals(headBytes(archiveHeads)));
  const { coverage } = result;
  requireCondition(coverage.v1Rows === snapshot.v1Rows && coverage.v1Digest === snapshot.v1Digest
    && coverage.recomputedV1Rows === snapshot.recomputedV1Rows && coverage.anomalousV1Rows === snapshot.anomalousV1Rows
    && coverage.v2Rows === snapshot.v2Rows && coverage.v2InventoryDigest === snapshot.v2InventoryDigest
    && coverage.scopes === String(snapshotHeads.length)
    && coverage.headsDigest === sha256(headsBytes) && coverage.pages === snapshot.pages);

  // Not a success, an authorization, or signal to a watchdog. No I/O.
  return { status: 'evidence_only' as const };
}
