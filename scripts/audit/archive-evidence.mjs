import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const environmentNames = ['staging', 'production'];
const preparation = ['foundation_deployment', 'archive_deployment', 'retention_settings',
  'legacy_preservation', 'identity_separation'];
const operation = ['cutover_and_control_pins', 'complete_archive_readback', 'monitor_and_delivery'];
const maxInputBytes = 16 * 1024;
const maxArchiveAge = 26 * 60 * 60 * 1000;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const sha256 = /^[a-f0-9]{64}$/;

function utc(value) {
  if (typeof value !== 'string' || !timestampPattern.test(value)) return NaN;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value ? millis : NaN;
}

function object(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(value, allowed) {
  return object(value) && Object.keys(value).every(key => allowed.includes(key));
}

// This checks completeness of an operator's references, not the authenticity of
// the underlying records. It cannot enable anything or declare the issue closed.
export function inspectArchiveEvidence(input, { environment, stage, now = Date.now() }) {
  const invalid = { status: 'invalid_evidence_packet' };
  if (!environmentNames.includes(environment) || !['preparation', 'operation'].includes(stage)
    || !Number.isFinite(now)
    || !onlyKeys(input, ['schema', 'environment', 'checks', 'latestCompleteReceiptAt'])
    || input.schema !== 'audit-archive-evidence:1' || input.environment !== environment
    || !onlyKeys(input.checks, [...preparation, ...operation])) return invalid;

  const all = stage === 'preparation' ? preparation : [...preparation, ...operation];
  for (const entry of Object.values(input.checks)) {
    if (!onlyKeys(entry, ['environment', 'status', 'reviewedAt', 'evidenceSha256'])
      || entry.environment !== environment || !['confirmed', 'pending', 'failed'].includes(entry.status)) return invalid;
    if (entry.status === 'confirmed') {
      const at = utc(entry.reviewedAt);
      if (!Number.isFinite(at) || at > now || typeof entry.evidenceSha256 !== 'string'
        || !sha256.test(entry.evidenceSha256)) return invalid;
    } else if ('reviewedAt' in entry || 'evidenceSha256' in entry) return invalid;
  }

  const missing = all.filter(key => !Object.hasOwn(input.checks, key) || input.checks[key].status === 'pending');
  const failed = all.filter(key => input.checks[key]?.status === 'failed');
  if (Object.hasOwn(input, 'latestCompleteReceiptAt')) {
    const completedAt = utc(input.latestCompleteReceiptAt);
    if (!Number.isFinite(completedAt) || completedAt > now || input.checks.complete_archive_readback?.status !== 'confirmed'
      || completedAt > utc(input.checks.complete_archive_readback.reviewedAt)) return invalid;
    if (stage === 'operation' && now - completedAt > maxArchiveAge) failed.push('archive_receipt_freshness');
  } else if (stage === 'operation') missing.push('archive_receipt_freshness');

  return {
    status: missing.length || failed.length ? 'evidence_references_incomplete' : 'evidence_references_complete',
    missing,
    failed,
  };
}

async function readPacket(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxInputBytes) throw new Error();
    const buffer = Buffer.alloc(maxInputBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxInputBytes) throw new Error();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
  } finally { await handle.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let result;
  try {
    const [, , environment, stage, path, ...extra] = process.argv;
    if (!environmentNames.includes(environment) || !['preparation', 'operation'].includes(stage) || !path || extra.length) throw new Error();
    result = inspectArchiveEvidence(await readPacket(path), { environment, stage });
  } catch { result = { status: 'invalid_evidence_packet' }; }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (result.status !== 'evidence_references_complete') process.exitCode = 1;
}
