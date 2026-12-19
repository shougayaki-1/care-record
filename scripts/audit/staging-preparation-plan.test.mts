import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { planStagingPreparation } from './staging-preparation-plan.mjs';

const now = Date.parse('2026-12-19T01:00:00.000Z');
const head = 'a'.repeat(40);
const workflow = { ref: 'refs/heads/dots/staging-audit-synthetic', head, workflowSha: head, runNumber: '1' };
const destination = { projectId: 'synthetic-staging', bucket: 'synthetic-staging-0123abcd-audit-archive-10y',
  databaseHost: 'abcdefghijklmnopqrst.supabase.co' };
const proof = () => ({ environment: 'staging', status: 'confirmed', reviewedAt: '2026-12-19T00:30:00.000Z', evidenceSha256: 'b'.repeat(64) });
function packet() {
  return { schema: 'audit-staging-preparation-plan:1',
    reviewed: { workflow: { ...workflow }, destination: { ...destination }, monitoringStartedAt: '2026-12-19T00:40:00.000Z' },
    supplied: {
      workflow: { ...workflow, repository: 'shougayaki-1/care-record', repositoryId: '1124644137', ownerId: '110275428',
        path: '.github/workflows/audit-archive-staging-once.yml', event: 'workflow_dispatch', attempt: '1',
        actorId: '110275428', triggeringActorId: '110275428', environment: 'staging' },
      destination: { ...destination, environment: 'staging', mode: 'inventory', auth: 'gcp_workload_identity_federation',
        writerAccount: 'cr-audit-writer-staging@synthetic-staging.iam.gserviceaccount.com',
        controlAccount: 'cr-audit-control-staging@synthetic-staging.iam.gserviceaccount.com' },
    }, evidence: { schema: 'audit-archive-evidence:1', environment: 'staging', checks: {
      foundation_deployment: proof(), archive_deployment: proof(), retention_settings: proof(),
      legacy_preservation: proof(), identity_separation: proof(),
    } },
  };
}

test('returns only draft pre-cutover control under the existing contract, never an object pin or completed archive', () => {
  const entry = packet();
  const before = structuredClone(entry);
  assert.deepEqual(planStagingPreparation(entry, now), { status: 'staging_preparation_draft_only', draft: {
    name: 'control/staging/preparation.json', control: { schema: 'audit-control:1', environment: 'staging', cutoverId: 'pre-cutover',
      baselineFinalized: false, baseline: null, monitoringStartedAt: '2026-12-19T00:40:00.000Z' },
  } });
  assert.deepEqual(entry, before);
});

test('reports missing or failed existing preparation references without a draft', () => {
  const input = packet();
  const { foundation_deployment: _pending, ...checks } = input.evidence.checks;
  assert.equal(_pending.status, 'confirmed');
  const evidence = { ...input.evidence, checks: { ...checks, identity_separation: { environment: 'staging', status: 'failed' } } };
  assert.deepEqual(planStagingPreparation({ ...input, evidence }, now), { status: 'staging_preparation_references_incomplete',
    missing: ['foundation_deployment'], failed: ['identity_separation'] });
});

const invalidCases: [string, (value: ReturnType<typeof packet>) => void][] = [
  ['wrong repository', p => { p.supplied.workflow.repository = 'example/care-record'; }],
  ['wrong repository id', p => { p.supplied.workflow.repositoryId = '1'; }],
  ['wrong owner id', p => { p.supplied.workflow.ownerId = '1'; }],
  ['wrong triggering actor', p => { p.supplied.workflow.triggeringActorId = '1'; }],
  ['automatic trigger', p => { p.supplied.workflow.event = 'push'; }],
  ['rerun', p => { p.supplied.workflow.attempt = '2'; }],
  ['new ordinal', p => { p.supplied.workflow.runNumber = '2'; }],
  ['ordinary branch', p => { p.supplied.workflow.ref = p.reviewed.workflow.ref = 'refs/heads/main'; }],
  ['unexpected staging ref', p => { p.supplied.workflow.ref = 'refs/heads/dots/staging-audit-other'; }],
  ['unreviewed SHA', p => { p.supplied.workflow.head = 'c'.repeat(40); }],
  ['ref and workflow checked from different commits', p => { p.supplied.workflow.workflowSha = p.reviewed.workflow.workflowSha = 'c'.repeat(40); }],
  ['unrelated workflow', p => { p.supplied.workflow.path = '.github/workflows/ci.yml'; }],
  ['wrong provider project', p => { p.supplied.destination.projectId = 'synthetic-other'; }],
  ['wrong target host', p => { p.supplied.destination.databaseHost = 'bcdefghijklmnopqrstu.supabase.co'; }],
  ['host contains URL', p => { p.supplied.destination.databaseHost = p.reviewed.destination.databaseHost = 'https://abcdefghijklmnopqrst.supabase.co/'; }],
  ['legacy bucket', p => { p.supplied.destination.bucket = p.reviewed.destination.bucket = 'care-record-archive-7y'; }],
  ['production environment', p => { p.supplied.destination.environment = 'production'; }],
  ['v2 mode', p => { p.supplied.destination.mode = 'v2'; }],
  ['unapproved auth mode', p => { p.supplied.destination.auth = 'service_account_key'; }],
  ['combined writer and control', p => { p.supplied.destination.controlAccount = p.supplied.destination.writerAccount; }],
  ['future monitoring start', p => { p.reviewed.monitoringStartedAt = '2026-12-19T01:00:00.001Z'; }],
];
for (const [name, rewrite] of invalidCases) {
  test(`fails closed: ${name}`, () => {
    const p = packet();
    rewrite(p);
    assert.deepEqual(planStagingPreparation(p, now), { status: 'invalid_staging_preparation_plan' });
  });
}

test('CLI is bounded, emits fixed summaries only and never prints draft, identifiers or input', () => {
  const target = fileURLToPath(new URL('./staging-preparation-plan.mts', import.meta.url));
  const run = (input: string | Buffer, args: string[] = []) => spawnSync(process.execPath,
    ['--import', 'tsx', target, ...args], { input, encoding: 'utf8', timeout: 4000 });
  const normal = run(JSON.stringify(packet()));
  assert.equal(normal.status, 0);
  assert.equal(normal.stdout, '{"status":"staging_preparation_draft_only"}\n');
  assert.equal(normal.stderr, '');
  for (const result of [run('{unknown data'), run(Buffer.from([0xff])), run(' '.repeat(16385)), run(JSON.stringify(packet()), ['--execute'])]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '{"status":"invalid_staging_preparation_plan"}\n');
    assert.equal(result.stderr, '');
  }
});

test('manual and role-separated entries independently replay one synthetic inventory', async () => {
  const { publishStagingPreparationControl, runStagingWriterOnce } = await import('./staging-manual-writer.mjs');
  const { encode, sha256 } = await import('../../src/utils/auditArchive/contracts');
  type Store = import('../../src/utils/auditArchive/contracts').Store;
  type Source = import('../../src/utils/auditArchive/contracts').Source;
  type Event = import('../../src/utils/auditArchive/contracts').Event;
  type Saved = NonNullable<Awaited<ReturnType<Store['read']>>>;
  const objects = new Map<string, Saved>();
  const reads: string[] = [];
  const store: Store = {
    async list(prefix) { return { names: [...objects.keys()].filter(name => name.startsWith(prefix)) }; },
    async read(name, generation) {
      const saved = objects.get(name);
      return saved && (!generation || generation === saved.ref.generation) ? saved : null;
    },
    async create(name, bytes) {
      const winner = objects.get(name);
      if (winner) return winner;
      const saved = { bytes: Buffer.from(bytes), ref: { name, generation: String(objects.size + 1),
        digest: sha256(bytes), size: String(bytes.length) } };
      objects.set(name, saved);
      return saved;
    },
  };
  const verifier = {
    list: (prefix: string, cursor?: string) => store.list(prefix, cursor),
    read(name: string, generation?: string) {
      reads.push(name);
      return store.read(name, generation);
    },
  };

  const id = '15000000-0000-4000-8000-000000000001';
  const eventId = '15000000-0000-4000-8000-000000000002';
  const run = '15000000-0000-4000-8000-000000000003';
  const bytes = encode(['audit-inventory:2', id, eventId, null, null, 'fixture', 'audit', null, 'success', null,
    null, null, '2026-12-19T00:00:00Z', null, null, null, null, null, 1, null, null, null]);
  const row: Event = { id, eventId, kind: 'v1', version: 1, scope: 'global', sequence: '0', hash: null,
    previousHash: null, cutoverId: null, canonical: null, inventory: bytes.toString('base64') };
  const inventoryDigest = sha256(Buffer.concat([Buffer.from(sha256(Buffer.alloc(0)), 'hex'),
    encode([id, sha256(bytes)])]));
  let begins = 0;
  const source: Source = {
    async begin(positions, includeV1) { assert.deepEqual(positions, {}); assert.equal(includeV1, true); begins++; return run; },
    async page(id) { assert.equal(id, run); return { items: [row], cursor: ['v1', 'global', '0', row.id], more: false }; },
    async cache() {},
    async record() { assert.fail('legacy success audit must not run'); },
  };
  const runtime: import('./staging-manual-writer.mjs').VerifiedRuntime = {
    async authorize(role) {
      return { account: `cr-audit-${role}-staging@${destination.projectId}.iam.gserviceaccount.com`,
        authentication: 'gcp_workload_identity_federation', validUntil: new Date(Date.now() + 120_000).toISOString() };
    },
  };
  const input = packet();
  const pin = { ...destination, ref: workflow.ref, commit: head, workflowSha: head, runNumber: workflow.runNumber,
    preservation: { evidence: proof().evidenceSha256, v1Count: '1', v1Digest: inventoryDigest } };
  const fixed = await publishStagingPreparationControl(input, pin, runtime, store, verifier);
  const env = { APP_ENV: 'staging', AUDIT_ARCHIVE_MODE: 'inventory', GCS_AUDIT_BUCKET: destination.bucket,
    GCP_PROJECT_ID: destination.projectId, EXPECTED_GCP_PROJECT_ID: destination.projectId,
    NEXT_PUBLIC_SUPABASE_URL: `https://${destination.databaseHost}`, AUDIT_CONTROL_OBJECT: fixed.name,
    AUDIT_CONTROL_GENERATION: fixed.generation, AUDIT_CONTROL_SHA256: fixed.digest, AUDIT_CONTROL_SIZE: fixed.size };
  const invoke = (override = env, identity = runtime, reader = verifier, binding = pin) =>
    runStagingWriterOnce(input, binding, override, identity, store, reader, source);

  await assert.rejects(invoke({ ...env, APP_ENV: 'production' }));
  await assert.rejects(invoke({ ...env, AUDIT_CONTROL_GENERATION: '999' }));
  await assert.rejects(invoke({ ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://unreviewed.invalid' }));
  await assert.rejects(invoke(env, { authorize: () => runtime.authorize('control', pin) }));
  await assert.rejects(invoke(env, runtime, verifier, { ...pin, preservation: { ...pin.preservation, evidence: 'a'.repeat(64) } }));
  assert.equal(begins, 0);
  assert.equal(objects.size, 1);

  const hiddenChunk = { ...verifier, read: (name: string, generation?: string) =>
    name.includes('/chunks/') ? Promise.resolve(null) : verifier.read(name, generation) };
  const snapshot = new Map(objects);
  await assert.rejects(invoke(env, runtime, hiddenChunk));
  await assert.rejects(invoke());
  assert.equal(begins, 1);
  // Separate synthetic store state for a fresh, authorized execution.
  objects.clear();
  for (const [name, object] of snapshot) objects.set(name, object);
  const contenders = await Promise.allSettled([invoke(), invoke()]);
  const successes = contenders.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  assert.equal(successes.length, 1);
  assert.equal(successes[0].status, 'staging_inventory_read_back');
  assert.match(successes[0].receipt.name, /\/manifests\/2\.json$/);
  assert(reads.some(name => name.includes('/chunks/')));
  assert.equal(begins, 2);
  await assert.rejects(invoke());

  // Exercise the same role commands wired into the protected CLI, with
  // separate synthetic control, writer and verifier boundaries.
  const { executeStagingArchiveRole } = await import('./staging-archive-role.mjs');
  objects.clear();
  const roleEvents: string[] = [];
  const corePolicy = { ...destination, oidcOrigin:'https://run-actions-3-azure-eastus.actions.githubusercontent.com', ref:workflow.ref, commit:head, runNumber:workflow.runNumber, runId:'21',
    providers:{ writer:'projects/1/locations/global/workloadIdentityPools/synthetic/providers/writer',
      control:'projects/1/locations/global/workloadIdentityPools/synthetic/providers/control',
      verifier:'projects/1/locations/global/workloadIdentityPools/synthetic/providers/verifier' } };
  const preparation = { phase:'preparation', preservation:pin.preservation };
  const activeEnv = { ...env, AUDIT_STAGING_MANUAL_ENABLED:'true' };
  const adapters: Parameters<typeof executeStagingArchiveRole>[4] = {
    async connect(role, _policy, scope) {
      roleEvents.push(role);
      const roleStore: Store = {
        list:(prefix,cursor) => verifier.list(prefix,cursor),
        read:(name,generation) => role==='verifier' ? verifier.read(name,generation) : store.read(name,generation),
        async create(name, bytes) {
          assert(scope && name.startsWith(scope));
          return store.create(name,bytes);
        },
      };
      return { store:roleStore,expires:Date.now()+120_000 };
    },
    async source() { return source; },
  };
  const submittedControl = await executeStagingArchiveRole('issue-control',
    { ...corePolicy,release:{ ...preparation,control:null } },input,activeEnv,adapters);
  assert.equal(submittedControl.status,'control_submitted');
  const approved = submittedControl.ref;
  const policy = { ...corePolicy,release:{ ...preparation,control:approved },expectedWriterRunId:'21' };
  const fixedEnv = { ...activeEnv,AUDIT_CONTROL_GENERATION:approved.generation,AUDIT_CONTROL_SIZE:approved.size,
    AUDIT_CONTROL_SHA256:approved.digest };
  const submission = await executeStagingArchiveRole('publish',policy,input,fixedEnv,adapters);
  assert.equal(submission.status,'writer_submitted_for_independent_readback');
  const outcome = await executeStagingArchiveRole('read-back',policy,submission.ref,fixedEnv,adapters);
  assert.equal(outcome.status,'staging_inventory_read_back');
  assert.deepEqual(roleEvents,['control','writer','verifier']);
  assert.equal(begins,3);
});
