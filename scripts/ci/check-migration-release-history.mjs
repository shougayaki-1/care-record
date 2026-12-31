/** Offline preflight only. Never connects to a database or prints private input. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isCommit = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const isVersion = value => typeof value === 'string' && /^\d{14}$/.test(value);
const isName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
const isEnv = value => value === 'staging' || value === 'production';
// Validate calendar dates at whole-second precision. Compare fixed-width
// UTC timestamps so Date.parse cannot discard the final three digits.
// Only the comparison key is padded. Registry bytes remain untouched.
function utcKey(value) {
  const match = typeof value === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/.exec(value);
  if (!match) return null;
  const whole = match[1] + '.000Z';
  const date = new Date(whole);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== whole) return null;
  return match[1] + '.' + (match[2] ?? '').padEnd(6, '0') + 'Z';
}
const equal = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
const versions = rows => rows.map(row => row.version);
const validStatements = list => Array.isArray(list) && list.length > 0 && list.every(isHash);
const filename = row => `${row.version}_${row.name}.sql`;

class Stop extends Error { constructor(code) { super(code); this.code = code; } }
function requireCondition(test, code) { if (!test) throw new Stop(code); }
function fileHash(path) {
  // No symlink traversal for an individual migration input file.
  requireCondition(lstatSync(path).isFile(), 'NON_REGULAR_FILE');
  return digest(readFileSync(path));
}
function orderedRows(rows, check, code) {
  requireCondition(Array.isArray(rows) && rows.every(row => row && isVersion(row.version) && check(row)), code);
  requireCondition(rows.every((row, i) => i === 0 || rows[i - 1].version < row.version), code);
}
function orderedVersions(rows, code) {
  requireCondition(Array.isArray(rows) && rows.every(isVersion), code);
  requireCondition(rows.every((row, i) => i === 0 || rows[i - 1] < row), code);
}

/**
 * review and observed are restricted records from the approved release steps.
 * registryBytes are the independently reviewed restricted historical register;
 * expectedRegistryHash comes from its approval record, not from observed data.
 * This check is not proof of approvals, live DB access, or permission to apply.
 */
export function verifyReleaseHistory({ review, observed, registryBytes, expectedRegistryHash, canonicalDir, releaseDir, phase = 'full' }) {
  try {
    requireCondition(isHash(expectedRegistryHash) && digest(registryBytes) === expectedRegistryHash, 'REGISTRY_DIGEST_MISMATCH');
    const registry = JSON.parse(registryBytes.toString('utf8'));
    requireCondition(review && observed && registry && review.schemaVersion === 1 && observed.schemaVersion === 1 && registry.schemaVersion === 1, 'INPUT_FORMAT');
    requireCondition(isEnv(review.environment) && isCommit(review.candidateSha) && isHash(review.targetFingerprint), 'REVIEW_SCOPE');
    requireCondition(observed.environment === review.environment && registry.environment === review.environment && observed.targetFingerprint === review.targetFingerprint && registry.targetFingerprint === review.targetFingerprint && observed.candidateSha === review.candidateSha, 'SCOPE_MISMATCH');
    requireCondition(phase === 'history' || phase === 'full', 'ARGUMENTS');
    const reviewed = utcKey(review.reviewedAt);
    const read = utcKey(observed.historyReadAt);
    const now = utcKey(new Date().toISOString());
    requireCondition(reviewed && read && reviewed <= read && read <= now, 'READBACK_ORDER');
    if (phase === 'full') {
      const dryRun = utcKey(observed.dryRunAt);
      requireCondition(dryRun && read <= dryRun && dryRun <= now, 'READBACK_ORDER');
    }
    orderedRows(review.migrations, row => isName(row.name) && isHash(row.fileSha256), 'REVIEW_MIGRATION_ORDER');
    requireCondition(review.migrations.length > 0, 'REVIEW_MIGRATION_EMPTY');
    orderedVersions(review.approvedNewVersions, 'APPROVED_NEW_ORDER');
    // Ordinary history may lack a name in older records; historical overlays
    // require an exact name and ordered statement fingerprints below.
    orderedRows(observed.history, row => row.name === undefined || row.name === null || isName(row.name), 'REMOTE_HISTORY_ORDER');
    if (phase === 'full') orderedRows(observed.dryRun, row => isName(row.name), 'DRY_RUN_ORDER');
    orderedRows(registry.entries, row => {
      const approved = utcKey(row.approvedAt);
      return isName(row.name) && isHash(row.fileSha256) && validStatements(row.statementSha256) && approved && approved <= read
        && typeof row.approvalEvidence === 'string' && row.approvalEvidence.length > 0
        && typeof row.appliedEvidence === 'string' && row.appliedEvidence.length > 0;
    }, 'REGISTRY_ENTRY');

    const regular = new Map(review.migrations.map(row => [row.version, row]));
    const historical = new Map(registry.entries.map(row => [row.version, row]));
    requireCondition(registry.entries.every(row => !regular.has(row.version)), 'AMBIGUOUS_VERSION');
    const applied = new Set();
    let historicalCount = 0;
    for (const row of observed.history) {
      const expected = regular.get(row.version);
      if (expected) {
        requireCondition(row.name == null || row.name === expected.name, 'HISTORY_NAME_MISMATCH');
        applied.add(row.version);
        continue;
      }
      const known = historical.get(row.version);
      requireCondition(known, 'UNKNOWN_HISTORY');
      requireCondition(row.name === known.name && validStatements(row.statementSha256) && equal(row.statementSha256, known.statementSha256), 'HISTORICAL_FINGERPRINT_MISMATCH');
      requireCondition(fileHash(join(canonicalDir, filename(known))) === known.fileSha256, 'CANONICAL_FILE_MISMATCH');
      historicalCount++;
    }
    requireCondition(historicalCount === registry.entries.length, 'HISTORICAL_ENTRY_MISSING');

    // Validate the actual directory whose dry-run was captured, not a second
    // workdir. It may contain exact reviewed historical copies, never unknowns.
    const allExpected = new Map([...review.migrations, ...(phase === 'full' ? registry.entries : [])].map(row => [filename(row), row.fileSha256]));
    const actualFiles = readdirSync(releaseDir).filter(name => name.endsWith('.sql'));
    requireCondition(actualFiles.length === allExpected.size && actualFiles.every(name => allExpected.has(name)), 'RELEASE_FILE_SET');
    requireCondition(actualFiles.every(name => fileHash(join(releaseDir, name)) === allExpected.get(name)), 'RELEASE_FILE_HASH');

    const pending = review.migrations.filter(row => !applied.has(row.version));
    // A hole before any applied version (including a historical version) is
    // not an ordinary append-only release. Never propose filling it here.
    const last = observed.history.at(-1)?.version;
    requireCondition(!last || pending.every(row => row.version > last), 'HISTORY_GAP_OR_REORDER');
    requireCondition(equal(versions(pending), review.approvedNewVersions), 'APPROVED_NEW_SET_MISMATCH');
    if (phase === 'full') requireCondition(equal(versions(pending), versions(observed.dryRun)) && pending.every((row, i) => row.name === observed.dryRun[i].name), 'DRY_RUN_SET_MISMATCH');
    return { ok: true, phase, regularApplied: applied.size, historicalKnown: historicalCount, plannedNew: pending.length };
  } catch (error) {
    // Never serialize exceptions (file paths, SQL/token text, JSON snippets).
    return { ok: false, reason: error instanceof Stop ? error.code : 'INPUT_OR_READ_FAILURE' };
  }
}

// Import the existing release path/SHA manifest, captured two-column history
// and dry-run names, and the read-only metadata/fingerprint receipts. These
// inputs stay in the restricted release evidence store; no SQL is parsed.
function migrationName(value) {
  const m = typeof value === 'string' && /^(\d{14})_([A-Za-z0-9][A-Za-z0-9_-]*)\.sql$/.exec(value);
  requireCondition(m, 'CAPTURE_FILENAME');
  return { version: m[1], name: m[2] };
}

export function normalizeHistoricalCapture(metadata, fingerprints) {
  requireCondition(Array.isArray(metadata?.rows) && Array.isArray(fingerprints?.rows), 'CAPTURE_HISTORICAL_FORMAT');
  const byVersion = new Map();
  for (const row of metadata.rows) {
    requireCondition(row && isVersion(row.version) && isName(row.name) && Number.isSafeInteger(row.statement_count) && row.statement_count > 0 && !byVersion.has(row.version), 'CAPTURE_HISTORICAL_METADATA');
    byVersion.set(row.version, { version: row.version, name: row.name, count: row.statement_count, positions: new Map() });
  }
  for (const row of fingerprints.rows) {
    const entry = byVersion.get(row?.version);
    requireCondition(entry && Number.isSafeInteger(row.statement_position) && row.statement_position >= 1 && row.statement_position <= entry.count && !entry.positions.has(row.statement_position) && isHash(row.statement_sha256), 'CAPTURE_STATEMENT_POSITION');
    entry.positions.set(row.statement_position, row.statement_sha256);
  }
  return [...byVersion.values()].map(entry => {
    requireCondition(entry.positions.size === entry.count, 'CAPTURE_STATEMENT_COUNT');
    return { version: entry.version, name: entry.name, statementSha256: Array.from({ length: entry.count }, (_, i) => entry.positions.get(i + 1)) };
  });
}

export function normalizeReleaseCapture({ phase, context, manifest, receipt, metadata, fingerprints, registry }) {
  requireCondition(context && manifest && receipt && registry && Array.isArray(registry.entries), 'CAPTURE_FORMAT');
  const manifestHead = manifest.sourceHead ?? manifest.head;
  requireCondition(manifestHead === context.candidateSha && (manifest.sourceHead === undefined || manifest.head === undefined || manifest.sourceHead === manifest.head) && manifest.environment === context.environment, 'CAPTURE_SCOPE');
  requireCondition(Array.isArray(manifest.paths) && Array.isArray(manifest.pending) && Array.isArray(receipt.history), 'CAPTURE_FORMAT');
  const historical = new Map(registry.entries.map(row => [row.version, row]));
  const seen = new Set();
  const migrations = [];
  for (const item of manifest.paths) {
    requireCondition(item && typeof item.path === 'string', 'CAPTURE_PATH');
    if (!item.path.startsWith('supabase/migrations/') || item.path.startsWith('supabase/migrations/old/')) continue;
    const name = migrationName(item.path.slice('supabase/migrations/'.length));
    requireCondition(isHash(item.sha256) && !seen.has(name.version), 'CAPTURE_MANIFEST');
    seen.add(name.version);
    const known = historical.get(name.version);
    if (known) {
      requireCondition(known.name === name.name && known.fileSha256 === item.sha256, 'CAPTURE_OVERLAY_MISMATCH');
    } else {
      migrations.push({ ...name, fileSha256: item.sha256 });
    }
  }
  migrations.sort((a, b) => a.version.localeCompare(b.version));
  const expectedLocal = [...versions(migrations), ...(phase === 'full' ? versions(registry.entries) : [])].sort();
  const local = [];
  const remote = [];
  for (const row of receipt.history) {
    requireCondition(Array.isArray(row) && row.length === 2 && row.every(value => typeof value === 'string' && (value.trim() === '' || isVersion(value.trim()))), 'CAPTURE_HISTORY_TABLE');
    const [left, right] = row.map(value => value.trim());
    requireCondition(left || right, 'CAPTURE_HISTORY_TABLE');
    if (left) local.push(left);
    if (right) remote.push(right);
  }
  requireCondition(equal(local, expectedLocal), 'CAPTURE_LOCAL_MISMATCH');
  const knownRows = new Map(normalizeHistoricalCapture(metadata, fingerprints).map(row => [row.version, row]));
  const localNormal = new Set(versions(migrations));
  requireCondition([...knownRows.keys()].every(version => remote.includes(version) && !localNormal.has(version)), 'CAPTURE_METADATA_SCOPE');
  const approved = manifest.pending.map(migrationName);
  requireCondition(approved.every(row => migrations.some(m => m.version === row.version && m.name === row.name)), 'CAPTURE_APPROVED_NAME');
  const scope = { schemaVersion: 1, environment: context.environment, targetFingerprint: context.targetFingerprint, candidateSha: context.candidateSha };
  const review = { ...scope, reviewedAt: context.reviewedAt, migrations, approvedNewVersions: versions(approved) };
  const observed = { ...scope, historyReadAt: context.historyReadAt, history: remote.map(version => knownRows.get(version) ?? { version, name: null }) };
  if (phase === 'full') {
    requireCondition(Array.isArray(receipt.pending), 'CAPTURE_DRY_RUN');
    observed.dryRunAt = context.dryRunAt;
    observed.dryRun = receipt.pending.map(migrationName);
  }
  return { review, observed };
}

function loadPinnedCapture(reference) {
  requireCondition(reference && typeof reference.path === 'string' && isHash(reference.sha256), 'CAPTURE_REFERENCE');
  const bytes = readFileSync(reference.path);
  requireCondition(digest(bytes) === reference.sha256, 'CAPTURE_DIGEST_MISMATCH');
  return JSON.parse(bytes.toString('utf8'));
}

function runCaptureRefs(phase, config, expectedRegistryHash) {
  const registryBytes = readFileSync(config.registryPath);
  requireCondition(isHash(expectedRegistryHash) && digest(registryBytes) === expectedRegistryHash, 'REGISTRY_DIGEST_MISMATCH');
  const registry = JSON.parse(registryBytes.toString('utf8'));
  const normalized = normalizeReleaseCapture({ phase, context: config.context, registry,
    manifest: loadPinnedCapture(config.manifest), receipt: loadPinnedCapture(config.receipt),
    metadata: loadPinnedCapture(config.metadata), fingerprints: loadPinnedCapture(config.fingerprints) });
  return verifyReleaseHistory({ ...normalized, registryBytes, expectedRegistryHash, phase, canonicalDir: config.canonicalDir, releaseDir: config.releaseDir });
}

export function run(args) {
  try {
    if (args[0] === 'capture') {
      requireCondition(args.length === 4 && (args[1] === 'history' || args[1] === 'full'), 'ARGUMENTS');
      return runCaptureRefs(args[1], JSON.parse(readFileSync(args[2], 'utf8')), args[3]);
    }
    // Direct reference mode uses the existing capture's variables and pinned
    // digests. No manually maintained descriptor or duplicate JSON is needed.
    if (args[0] === 'direct') {
      requireCondition(args.length === 20 && (args[1] === 'history' || args[1] === 'full'), 'ARGUMENTS');
      const [, phase, environment, candidateSha, targetFingerprint, reviewedAt, historyReadAt, dryRunAt,
        manifestPath, manifestSha, receiptPath, receiptSha, metadataPath, metadataSha, fingerprintsPath, fingerprintsSha,
        registryPath, registrySha, canonicalDir, releaseDir] = args;
      return runCaptureRefs(phase, {
        context: { environment, candidateSha, targetFingerprint, reviewedAt, historyReadAt, dryRunAt },
        manifest: { path: manifestPath, sha256: manifestSha }, receipt: { path: receiptPath, sha256: receiptSha },
        metadata: { path: metadataPath, sha256: metadataSha }, fingerprints: { path: fingerprintsPath, sha256: fingerprintsSha },
        registryPath, canonicalDir, releaseDir,
      }, registrySha);
    }
    requireCondition(args.length === 7, 'ARGUMENTS');
    const [phase, reviewPath, observedPath, registryPath, expectedRegistryHash, canonicalDir, releaseDir] = args;
    return verifyReleaseHistory({
      review: JSON.parse(readFileSync(reviewPath, 'utf8')),
      observed: JSON.parse(readFileSync(observedPath, 'utf8')),
      registryBytes: readFileSync(registryPath), expectedRegistryHash, canonicalDir, releaseDir, phase,
    });
  } catch (error) {
    return { ok: false, reason: error instanceof Stop ? error.code : 'INPUT_OR_READ_FAILURE' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = run(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
