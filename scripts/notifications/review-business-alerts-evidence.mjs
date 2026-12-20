// Read-only operator checklist. No connection, dispatch, or credential input.
const stagingChecks = ['schedule', 'recipient_scope', 'daily_weekly_dedup', 'disable_and_resume'];
const productionChecks = ['fixed_project_environment', 'least_privilege_worker', 'pinned_host_and_role',
  'verify_full_with_environment_ca', 'schedule_and_monitoring', 'stop_owner_assigned'];
const limit = 16 * 1024;

function keysAre(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(value + 'T');
}

function isCommit(value) {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
}

function evaluate(input, asOf) {
  if (!keysAre(input, ['schemaVersion', 'targetCommit', 'staging', 'production']) ||
      input.schemaVersion !== 1 || !isCommit(input.targetCommit)) return ['invalid_document'];
  const reasons = [];
  const gates = [
    ['staging', 'synthetic_actions', stagingChecks, /^[1-9]\d{0,19}$/],
    ['production', 'read_only_configuration_review', productionChecks, /^OPS-[1-9]\d{0,9}$/]
  ];
  for (const [env, source, expectedChecks, referencePattern] of gates) {
    const evidence = input[env];
    if (evidence === null) {
      reasons.push(env + '_missing');
      continue;
    }
    if (!keysAre(evidence, ['environment', 'source', 'commit', 'reference', 'checkedOn', 'validThrough', 'checks']) ||
        !keysAre(evidence.checks, expectedChecks) || !expectedChecks.every((key) => typeof evidence.checks[key] === 'boolean')) {
      reasons.push(env + '_invalid');
      continue;
    }
    if (evidence.environment !== env || evidence.source !== source) reasons.push(env + '_wrong_scope');
    if (evidence.commit !== input.targetCommit) reasons.push(env + '_wrong_commit');
    if (typeof evidence.reference !== 'string' || !referencePattern.test(evidence.reference)) reasons.push(env + '_invalid_reference');
    if (!isDate(evidence.checkedOn) || !isDate(evidence.validThrough) ||
        evidence.checkedOn > evidence.validThrough || evidence.checkedOn > asOf) reasons.push(env + '_invalid_dates');
    else if (evidence.validThrough < asOf) reasons.push(env + '_expired');
    for (const check of expectedChecks) {
      if (!evidence.checks[check]) reasons.push(env + '_' + check + '_not_confirmed');
    }
  }
  return reasons;
}

async function run() {
  const [asOf, ...extra] = process.argv.slice(2);
  if (!isDate(asOf) || extra.length) return ['invalid_as_of'];
  let size = 0;
  const parts = [];
  for await (const part of process.stdin) {
    size += part.length;
    if (size > limit) return ['invalid_document'];
    parts.push(part);
  }
  try {
    return evaluate(JSON.parse(Buffer.concat(parts).toString('utf8')), asOf);
  } catch {
    return ['invalid_document'];
  }
}

const reasons = await run().catch(() => ['invalid_document']);
console.log(JSON.stringify({ decision: reasons.length ? 'hold' : 'reviewable', activationAuthorized: false, reasons }));
process.exitCode = reasons.length ? 1 : 0;
