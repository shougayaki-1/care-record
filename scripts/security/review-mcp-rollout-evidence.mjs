// Only compares operator-provided evidence metadata. No MCP, network or auth calls.
const rules = Object.freeze({
  public_contract_and_business_access: 'target_environment',
  reauthentication_and_revocation: 'target_environment',
  log_delivery_and_retention: 'target_environment',
  emergency_stop_read: 'target_environment',
  emergency_stop_write: 'target_environment',
  recovery_and_user_notice: 'target_environment',
  external_ai_processing_conditions: 'approved_policy_record'
});
const safeAlias = /^[A-Z][A-Z0-9_-]{0,31}$/;
const evidenceRef = /^EV-[1-9]\d{0,11}$/;
const release = /^[a-f0-9]{40}$/;
const limit = 16 * 1024;

function exactFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(value + 'T');
}

function target(value) {
  return exactFields(value, ['revision', 'environment', 'scopeAlias', 'policyRevision', 'settingsRevision']) &&
    typeof value.revision === 'string' && release.test(value.revision) && !/^0+$/.test(value.revision) &&
    ['staging', 'production'].includes(value.environment) &&
    ['scopeAlias', 'policyRevision', 'settingsRevision'].every((key) => typeof value[key] === 'string' &&
      safeAlias.test(value[key]));
}

function review(document, asOf) {
  if (!exactFields(document, ['version', 'target', 'evidence']) || document.version !== 1 ||
      !target(document.target) || !exactFields(document.evidence, Object.keys(rules))) return ['invalid_document'];

  const issues = [];
  const usedRefs = new Set();
  for (const [gate, expectedLayer] of Object.entries(rules)) {
    const entry = document.evidence[gate];
    if (entry === null) {
      issues.push(gate + ':missing');
      continue;
    }
    if (!exactFields(entry, ['target', 'layer', 'result', 'ref', 'observedOn', 'expiresOn']) ||
        !target(entry.target) || !['pass', 'hold'].includes(entry.result) || typeof entry.ref !== 'string' ||
        !evidenceRef.test(entry.ref) || !date(entry.observedOn) || !date(entry.expiresOn) ||
        entry.observedOn > entry.expiresOn || entry.observedOn > asOf) {
      issues.push(gate + ':invalid');
      continue;
    }
    if (Object.keys(document.target).some((key) => entry.target[key] !== document.target[key])) {
      issues.push(gate + ':target_mismatch');
    }
    if (entry.layer !== expectedLayer) issues.push(gate + ':wrong_layer');
    if (entry.result !== 'pass') issues.push(gate + ':not_confirmed');
    if (entry.expiresOn < asOf) issues.push(gate + ':expired');
    if (usedRefs.has(entry.ref)) issues.push(gate + ':duplicate_reference');
    usedRefs.add(entry.ref);
  }
  return issues;
}

async function run() {
  const [asOf, ...extra] = process.argv.slice(2);
  if (!date(asOf) || extra.length) return ['invalid_as_of'];
  let size = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) return ['invalid_document'];
    chunks.push(chunk);
  }
  try {
    return review(JSON.parse(Buffer.concat(chunks).toString('utf8')), asOf);
  } catch {
    return ['invalid_document'];
  }
}

const issues = await run().catch(() => ['invalid_document']);
console.log(JSON.stringify({ decision: issues.length ? 'no_go' : 'ready_for_human_review', rolloutAuthorized: false, issues }));
process.exitCode = issues.length ? 1 : 0;
