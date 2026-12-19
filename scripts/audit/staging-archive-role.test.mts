import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { encode, sha256, type Source, type Store } from '../../src/utils/auditArchive/contracts';
import { executeStagingArchiveRole } from './staging-archive-role.mjs';
import { authenticateStagingRole } from './staging-wif.mjs';

const projectId = 'synthetic-staging';
const bucket = 'synthetic-staging-0123abcd-audit-archive-10y';
const databaseHost = 'abcdefghijklmnopqrst.supabase.co';
const ref = 'refs/heads/dots/staging-audit-synthetic';
const commit = 'a'.repeat(40);
const origin = 'https://pipelines.actions.githubusercontent.com/oidc?api-version=1';
const providers = Object.fromEntries(['writer','control','verifier'].map(role => [role,
  `projects/123/locations/global/workloadIdentityPools/synthetic/providers/${role}`])) as Record<'writer'|'control'|'verifier',string>;
const identity = { projectId, providers, ref, commit, runNumber:'1', runId:'21' };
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
    actor_id:'110275428', event_name:'workflow_dispatch', environment:'staging-audit-writer', run_id:'21',
    run_number:'1', run_attempt:'1', ref, sha:commit, workflow_sha:commit,
    workflow_ref:`shougayaki-1/care-record/.github/workflows/audit-archive-staging-once.yml@${ref}`,
    nbf:now-2, exp:now+300, ...overrides };
  const fixture = `synthetic.${encode(claims).toString('base64url')}.synthetic`;
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const endpoint = new URL(String(url));
    calls.push(endpoint.hostname);
    if (endpoint.hostname === 'pipelines.actions.githubusercontent.com') {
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
    { environment:'staging-audit-verifier' }, { ref:'refs/heads/main' }, { workflow_sha:'b'.repeat(40) }]) {
    const rejected = federation(overrides);
    await assert.rejects(authenticateStagingRole('writer', identity, env, rejected.fetch));
    assert.deepEqual(rejected.calls, ['pipelines.actions.githubusercontent.com']);
  }
  for (const fail of ['sts','iam','unknown'] as const) {
    const failed = federation({},fail);
    await assert.rejects(authenticateStagingRole('writer', identity, env, failed.fetch));
    assert.equal(failed.calls.filter(host => host === 'sts.googleapis.com').length, 1);
    assert.equal(failed.calls.filter(host => host === 'iamcredentials.googleapis.com').length, fail === 'iam' ? 1 : 0);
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
    async cache() {}, async record() {},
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
