import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { encode, sha256, type Source, type Store } from '../../src/utils/auditArchive/contracts';
import { stagingSource, stagingStore } from './staging-archive-bounds.mjs';
import { executeStagingArchiveRole } from './staging-archive-role.mjs';
import { authenticateStagingRole } from './staging-wif.mjs';

const projectId = 'synthetic-staging';
const bucket = 'synthetic-staging-0123abcd-audit-archive-10y';
const databaseHost = 'abcdefghijklmnopqrst.supabase.co';
const ref = 'refs/heads/dots/staging-audit-synthetic';
const commit = 'a'.repeat(40);
const oidcOrigin = 'https://run-actions-3-azure-eastus.actions.githubusercontent.com';
const origin = `${oidcOrigin}/30//idtoken/10000000-0000-4000-8000-000000000001/10000000-0000-4000-8000-000000000002?api-version=2.0`;
const oidcHost = new URL(oidcOrigin).hostname;
const providers = Object.fromEntries(['writer','control','verifier'].map(role => [role,
  `projects/123/locations/global/workloadIdentityPools/synthetic/providers/${role}`])) as Record<'writer'|'control'|'verifier',string>;
const identity = { projectId, providers, oidcOrigin, ref, commit, runNumber:'1', runId:'21' };
const env = { AUDIT_STAGING_MANUAL_ENABLED:'true', APP_ENV:'staging', GITHUB_ACTIONS:'true',
  GITHUB_SERVER_URL:'https://github.com', ACTIONS_ID_TOKEN_REQUEST_URL:origin, ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture-oidc',
  GCP_PROJECT_ID:projectId, EXPECTED_GCP_PROJECT_ID:projectId, GCS_AUDIT_BUCKET:bucket,
  NEXT_PUBLIC_SUPABASE_URL:`https://${databaseHost}` };

function federation(overrides: Record<string, unknown> = {}, fail?: 'sts' | 'iam' | 'unknown') {
  const audience = `https://iam.googleapis.com/${providers.writer}`;
  const now = Math.floor(Date.now()/1000);
  const claims = { iss:'https://token.actions.githubusercontent.com', aud:audience,
    sub:'repo:shougayaki-1/care-record:environment:staging-audit-writer',
    repository:'shougayaki-1/care-record', repository_id:'1124644137', repository_owner_id:'110275428',
    actor_id:'110275428', event_name:'workflow_dispatch', runner_environment:'self-hosted', environment:'staging-audit-writer', run_id:'21',
    run_number:'1', run_attempt:'1', ref, sha:commit, workflow_sha:commit,
    workflow_ref:`shougayaki-1/care-record/.github/workflows/audit-archive-staging-once.yml@${ref}`,
    nbf:now-2, exp:now+300, ...overrides };
  const fixture = `synthetic.${encode(claims).toString('base64url')}.synthetic`;
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const endpoint = new URL(String(url));
    calls.push(endpoint.hostname);
    if (endpoint.hostname === oidcHost) {
      assert.equal(endpoint.searchParams.get('audience'), audience);
      return Response.json({ value:fixture });
    }
    if (endpoint.hostname === 'sts.googleapis.com') {
      assert.equal(new URLSearchParams(init?.body as URLSearchParams).get('subject_token'), fixture);
      if (fail === 'unknown') throw new Error('synthetic ambiguous network response');
      return fail === 'sts' ? Response.json({}, {status:403}) : Response.json({ access_token:'fixture-sts', token_type:'Bearer' });
    }
    assert.equal(endpoint.hostname, 'iamcredentials.googleapis.com');
    assert.match(endpoint.pathname, /cr-audit-writer-staging@synthetic-staging\.iam\.gserviceaccount\.com:generateAccessToken$/);
    return fail === 'iam' ? Response.json({}, {status:403})
      : Response.json({ accessToken:'fixture-writer', expireTime:new Date(Date.now()+120_000).toISOString() });
  };
  return { fetch, calls };
}

test('protected WIF entry binds token exchange and impersonation to the reviewed provider and claims', async () => {
  const success = federation();
  const auth = await authenticateStagingRole('writer', identity, env, success.fetch);
  assert.equal((await auth.getRequestHeaders('https://storage.googleapis.com/')).Authorization, 'Bearer fixture-writer');
  await assert.rejects(auth.getRequestHeaders('https://synthetic.invalid/'));
  for (const overrides of [{ iss:'https://synthetic.invalid' }, { aud:'other' }, { run_attempt:'2' },
    { environment:'staging-audit-verifier' }, { runner_environment:'github-hosted' }, { ref:'refs/heads/main' }, { workflow_sha:'b'.repeat(40) }]) {
    const rejected = federation(overrides);
    await assert.rejects(authenticateStagingRole('writer', identity, env, rejected.fetch));
    assert.deepEqual(rejected.calls, [oidcHost]);
  }
  for (const fail of ['sts','iam','unknown'] as const) {
    const failed = federation({},fail);
    await assert.rejects(authenticateStagingRole('writer', identity, env, failed.fetch));
    assert.equal(failed.calls.filter(host => host === 'sts.googleapis.com').length, 1);
    assert.equal(failed.calls.filter(host => host === 'iamcredentials.googleapis.com').length, fail === 'iam' ? 1 : 0);
  }
  for (const url of [
    origin.replace('run-actions-3','run-actions-4'), origin.replace('/30//idtoken','/30/idtoken'),
    origin.replace('/30//idtoken','/30//artifact'), origin.replace('api-version=2.0','api-version=1'),
    origin + '&audience=other', origin + '#', origin.replace('https://','https://credential@'),
    origin.replace('.com/','.com:443/'), origin.replace('.com/','.com.evil.invalid/'),
    'https://pipelines.actions.githubusercontent.com/oidc?api-version=1',
  ]) {
    const rejected = federation();
    await assert.rejects(authenticateStagingRole('writer', identity, { ...env, ACTIONS_ID_TOKEN_REQUEST_URL:url }, rejected.fetch));
    assert.deepEqual(rejected.calls, []);
  }
  const disabled = federation();
  await assert.rejects(authenticateStagingRole('writer', identity, { ...env, AUDIT_STAGING_MANUAL_ENABLED:'' }, disabled.fetch));
  assert.deepEqual(disabled.calls, []);
});

test('post-cutover publisher cannot report independent readback and never re-runs an ambiguous claim', async () => {
  type Saved = NonNullable<Awaited<ReturnType<Store['read']>>>;
  const createStore = () => {
    const objects = new Map<string, Saved>();
    let ambiguousClaim = false;
    let verifierUnavailable = false;
    const store: Store = {
      async list(prefix) { return { names:[...objects.keys()].filter(name=>name.startsWith(prefix)) }; },
      async read(name,generation) {
        const saved=objects.get(name);
        return saved && (generation===undefined || generation===saved.ref.generation) ? saved : null;
      },
      async create(name,bytes) {
        const existing=objects.get(name);
        if (existing) return existing;
        const saved={ bytes:Buffer.from(bytes), ref:{ name, generation:String(objects.size+1), size:String(bytes.length), digest:sha256(bytes) } };
        objects.set(name,saved);
        if (ambiguousClaim && name.endsWith('claim.json')) throw new Error('synthetic request uncertainty after persistence');
        return saved;
      },
    };
    return { store, failNextClaim:()=>{ ambiguousClaim=true; }, withoutVerifier:()=>{ verifierUnavailable=true; },
      canVerify:()=>!verifierUnavailable };
  };
  const cutoverId='15000000-0000-4000-8000-000000000010';
  const run='15000000-0000-4000-8000-000000000011';
  const v1Digest=sha256(Buffer.alloc(0));
  const preparationRun='15000000-0000-4000-8000-000000000012';
  const controlPrefix=`control/staging/${cutoverId}/`;
  const approval='b'.repeat(64);
  const prepare = async (adapter: ReturnType<typeof createStore>) => {
    const preparation=await adapter.store.create('archive/staging/pre-cutover/manifests/1.json',encode({
      schema:'audit-manifest:1',environment:'staging',cutoverId:'pre-cutover',ordinal:'1',previousDigest:null,run:preparationRun,
      createdAt:new Date().toISOString(),kind:'inventory',chunk:null,v1Count:'0',v1Digest,ranges:[],
      snapshot:{cursor:null,v1Count:'0',v1Digest,heads:[],requiredScopes:[]},
    }));
    const baseline=await adapter.store.create(`${controlPrefix}baseline.json`,encode({
      schema:'audit-baseline:1',environment:'staging',cutoverId,v1Count:'0',v1Digest,inventoryReceipt:preparation.ref,historicalVerdict:'unresolved',
    }));
    return (await adapter.store.create(`${controlPrefix}control.json`,encode({
      schema:'audit-control:1',environment:'staging',cutoverId,baselineFinalized:true,baseline:baseline.ref,
      monitoringStartedAt:new Date().toISOString(),
    }))).ref;
  };
  let begins=0;
  const source: Source = {
    async begin() { begins++; return run; }, async page() { return { items:[], cursor:null, more:false }; },
    async cache() {}, async record() { assert.fail('legacy success audit must not run'); },
  };
  const main = async (adapter: ReturnType<typeof createStore>) => {
    const control=await prepare(adapter);
    const policy={ ...identity, bucket,databaseHost,expectedWriterRunId:'21',release:{phase:'post_cutover',control,cutoverId,approval} };
    const runtime={ ...env,AUDIT_ARCHIVE_MODE:'v2',AUDIT_CONTROL_OBJECT:control.name,
      AUDIT_CONTROL_GENERATION:control.generation,AUDIT_CONTROL_SIZE:control.size,AUDIT_CONTROL_SHA256:control.digest };
    return (command:string, request:unknown, overrides={}) => executeStagingArchiveRole(command,policy,request,{ ...runtime,...overrides },{
      async connect(role, _policy, prefix) {
        if (role==='verifier' && !adapter.canVerify()) throw new Error('synthetic IAM denied');
        assert.equal(prefix===null,role==='verifier');
        return { store:adapter.store,expires:Date.now()+120_000 };
      },
      async source() { return source; },
    });
  };
  const unknown=createStore();
  const uncertain=await main(unknown);
  unknown.failNextClaim();
  await assert.rejects(uncertain('publish',{cutoverApproval:approval}));
  await assert.rejects(uncertain('publish',{cutoverApproval:approval}));
  assert.equal(begins,0);

  const successful=createStore();
  const invoke=await main(successful);
  await assert.rejects(invoke('publish',{cutoverApproval:approval},{NEXT_PUBLIC_SUPABASE_URL:'https://other.invalid'}));
  const results=await Promise.allSettled([invoke('publish',{cutoverApproval:approval}),invoke('publish',{cutoverApproval:approval})]);
  const submissions=results.flatMap(result=>result.status==='fulfilled' ? [result.value] : []);
  assert.equal(submissions.length,1);
  assert.equal(begins,1);
  assert.equal(submissions[0].status,'writer_submitted_for_independent_readback');
  const proof=await invoke('read-back',submissions[0].ref);
  assert.equal(proof.status,'staging_complete_archive_read_back');
  await assert.rejects(invoke('read-back',{...submissions[0].ref,generation:'888'}));
  successful.withoutVerifier();
  await assert.rejects(invoke('read-back',submissions[0].ref));
});

test('protected CLI is OFF by default before opening files or seeking credentials', () => {
  const result=spawnSync(process.execPath,['--conditions=react-server','--import','tsx','scripts/audit/staging-archive.mts',
    'publish','missing-policy','missing-request','missing-output'],{env:{PATH:process.env.PATH,NODE_ENV:'test'}, encoding:'utf8'});
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr,'audit_staging_archive_stopped\n');
});

test('a delayed Store response cannot start cache, submission, or the legacy success event after WIF expiry', async t => {
  const clock = t.mock.method(Date, 'now', () => now);
  const initial = 2_000_000_000_000;
  let now = initial;
  const expiry = initial + 55_000;
  const active = { ...env, AUDIT_ARCHIVE_MODE:'inventory' };
  const objects = new Map<string, NonNullable<Awaited<ReturnType<Store['read']>>>>();
  const store: Store = {
    async list(prefix) { return { names:[...objects.keys()].filter(name=>name.startsWith(prefix)) }; },
    async read(name,generation) {
      const saved = objects.get(name);
      return saved && (!generation || generation === saved.ref.generation) ? saved : null;
    },
    async create(name, bytes, signal) {
      const saved = { bytes, ref:{ name, generation:'1', size:String(bytes.length), digest:sha256(bytes) } };
      objects.set(name,saved);
      if (name.endsWith('/manifests/1.json')) {
        assert(signal);
        await new Promise(resolve=>setImmediate(resolve));
        now = expiry;
      }
      return saved;
    },
  };
  t.after(() => clock.mock.restore());
  const monitoringStartedAt = new Date(initial-1_000).toISOString();
  const previous = await store.create('control/staging/preparation.json', encode({
    schema:'audit-control:1', environment:'staging', cutoverId:'pre-cutover', baselineFinalized:false,
    baseline:null, monitoringStartedAt,
  }));
  const evidenceSha256 = 'b'.repeat(64);
  const check = { environment:'staging',status:'confirmed',reviewedAt:monitoringStartedAt,evidenceSha256 };
  const target = { projectId,bucket,databaseHost };
  const workflow = { ref,head:commit,workflowSha:commit,runNumber:'1' };
  const packet = { schema:'audit-staging-preparation-plan:1',
    reviewed:{ workflow,destination:target,monitoringStartedAt },
    supplied:{ workflow:{ ...workflow,repository:'shougayaki-1/care-record',repositoryId:'1124644137',
      ownerId:'110275428',path:'.github/workflows/audit-archive-staging-once.yml',event:'workflow_dispatch',attempt:'1',
      actorId:'110275428',triggeringActorId:'110275428',environment:'staging' },
    destination:{ ...target,mode:'inventory',environment:'staging',auth:'gcp_workload_identity_federation',
      writerAccount:`cr-audit-writer-staging@${projectId}.iam.gserviceaccount.com`,
      controlAccount:`cr-audit-control-staging@${projectId}.iam.gserviceaccount.com` } },
    evidence:{ schema:'audit-archive-evidence:1',environment:'staging',checks:{ foundation_deployment:check,
      archive_deployment:check,retention_settings:check,legacy_preservation:check,identity_separation:check } } };
  let begins = 0;
  const source: Source = {
    async begin(_positions,_includeV1,signal) {
      assert(signal && !signal.aborted);
      begins++;
      return '15000000-0000-4000-8000-000000000011';
    },
    async page(_run,_cursor,signal) {
      assert(signal && !signal.aborted);
      return { items:[],cursor:null,more:false };
    },
    async cache() { assert.fail('expired cache must not start'); },
    async record() { assert.fail('legacy success audit must not start'); },
  };
  const { name,generation,size,digest } = previous.ref;
  await assert.rejects(executeStagingArchiveRole('publish',{
    ...identity,...target,release:{ phase:'preparation',control:previous.ref,
      preservation:{ evidence:evidenceSha256,v1Count:'0',v1Digest:sha256(Buffer.alloc(0)) } },
  },packet,{ ...active,AUDIT_CONTROL_OBJECT:name,AUDIT_CONTROL_GENERATION:generation,AUDIT_CONTROL_SIZE:size,AUDIT_CONTROL_SHA256:digest },{
    async connect() { return { store,expires:expiry }; }, async source() { return source; },
  }),{ category:'incomplete' });
  assert.equal(begins,1);
  assert([...objects.keys()].some(name=>name.endsWith('/manifests/1.json')));
  assert(![...objects.keys()].some(name=>name.endsWith('/manual-archive-submission.json')));
});

test('slow storage and database requests receive an abort signal and cannot report late success', async () => {
  let storageSignal: AbortSignal | undefined;
  const pending = async (signal?: AbortSignal): Promise<never> => {
    assert(signal);
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    throw new Error('synthetic transport abort');
  };
  const raw: Store = {
    async list() { return {names:[]}; }, async read() { return null; },
    async create(_name,_bytes,signal) { storageSignal=signal; return pending(signal); },
  };
  const guarded = stagingStore(raw,Date.now()+25,{writable:'archive/staging/test/',store:raw});
  await assert.rejects(guarded.create('archive/staging/test/claim.json',Buffer.from('synthetic')),{category:'incomplete'});
  assert(storageSignal?.aborted);
  await assert.rejects(guarded.create('archive/staging/test/claim.json',Buffer.from('synthetic')),{category:'incomplete'});

  let cacheSignal: AbortSignal | undefined;
  const source = stagingSource({
    async begin() { return '15000000-0000-4000-8000-000000000011'; },
    async page() { return {items:[],cursor:null,more:false}; },
    async cache(_ordinal,_digest,signal) { cacheSignal=signal; return pending(signal); },
    async record() { assert.fail('legacy success audit must not run'); },
  },Date.now()+25,true).scoped;
  await source.begin({},true);
  await assert.rejects(source.cache('1','b'.repeat(64)),{category:'incomplete'});
  assert(cacheSignal?.aborted);
  await assert.rejects(source.record('inventory','0'),{category:'incomplete'});
});

test('manual workflow grants OIDC only to a reviewed Staging dispatch on separated runner groups', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/audit-archive-staging-once.yml',import.meta.url),'utf8');
  assert.match(workflow,/^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow,/^  (pull_request|pull_request_target|workflow_call|push|schedule):/m);
  assert.match(workflow,/^permissions: \{\}$/m);
  for (const guard of ["AUDIT_STAGING_MANUAL_WORKFLOW_ENABLED == 'true'","github.event_name == 'workflow_dispatch'",
    "github.repository_id == '1124644137'","github.ref == vars.AUDIT_STAGING_MANUAL_REF",
    "github.sha == vars.AUDIT_STAGING_MANUAL_SHA","github.workflow_ref == format","github.run_attempt == '1'"]) {
    assert(workflow.includes(guard));
  }
  for (const role of ['writer','control','verifier']) {
    assert(workflow.includes(`'care-record-audit-staging-${role}'`));
    assert(workflow.includes(`'staging-audit-${role}'`));
  }
  assert.equal(workflow.match(/id-token: write/g)?.length,1);
  assert.doesNotMatch(workflow,/production|secrets\.|upload-artifact/);
});
