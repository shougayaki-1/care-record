import { NextRequest } from 'next/server';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { sha256,type ObjectRef,type Page,type Store } from '@/utils/auditArchive/contracts';
import { runArchive } from '@/utils/auditArchive/publisher';
import { createStagingFrozenSource } from '@/utils/auditArchive/stagingFrozenSource';
import { archivePositionsDigest, stagingAuditPagePath, stagingPageAudience } from '@/utils/auditArchive/stagingPageContract';
import { verificationControlDigest } from '@/utils/auditVerification/controlContext';
import { POST } from './route';

const deps = vi.hoisted(() => ({ verifyIdToken:vi.fn(), page:vi.fn() }));
vi.mock('googleapis',()=>({ google:{ auth:{ OAuth2:class { verifyIdToken=deps.verifyIdToken; } } } }));
vi.mock('@/utils/auditArchive/source',()=>({ readStagingArchivePage:deps.page }));

const run='15000000-0000-4000-8000-000000000020';
const origin='https://audit-staging-synthetic.vercel.app';
const subject='1234567890';
const commit='a'.repeat(40);
const control:ObjectRef={name:'control/staging/preparation.json',generation:'1',size:'100',digest:'b'.repeat(64)};
const context=verificationControlDigest('staging',control);
const fixtureToken='synthetic.fixture.token';
const page:Page={items:[],cursor:null,more:false};
const request=(body:unknown = {run,controlContext:context,cursor:null}, authorization = `Bearer ${fixtureToken}`) =>
  new NextRequest(`${origin}${stagingAuditPagePath}`,{
    method:'POST',headers:{authorization,'Content-Type':'application/json'},body:JSON.stringify(body),
  });
const writerClaims=()=>({
  iss:'https://accounts.google.com',sub:subject,email:'cr-audit-writer-staging@synthetic-staging.iam.gserviceaccount.com',
  email_verified:true,iat:Math.floor(Date.now()/1000)-1,exp:Math.floor(Date.now()/1000)+180,
});
const mockClaims=(override:Record<string,unknown>={})=>
  deps.verifyIdToken.mockResolvedValue({getPayload:()=>({...writerClaims(),...override})});
beforeEach(()=>{
  vi.clearAllMocks();
  mockClaims();
  deps.page.mockResolvedValue(page);
  const vars:Record<string,string>={
    AUDIT_STAGING_PAGE_ENABLED:'true',VERCEL_ENV:'preview',APP_ENV:'staging',VERCEL_REGION:'hnd1',
    VERCEL_PROJECT_ID:'prj_Synthetic123',AUDIT_STAGING_PAGE_VERCEL_PROJECT_ID:'prj_Synthetic123',
    NEXT_PUBLIC_SUPABASE_URL:'https://syntheticstaging.supabase.co',AUDIT_STAGING_PAGE_SUPABASE_ORIGIN:'https://syntheticstaging.supabase.co',
    VERCEL_URL:'audit-staging-synthetic.vercel.app',
    VERCEL_GIT_COMMIT_SHA:commit,AUDIT_STAGING_PAGE_COMMIT:commit,
    AUDIT_STAGING_PAGE_WRITER_SUBJECT:subject,AUDIT_STAGING_PAGE_RUN:run,
    AUDIT_STAGING_PAGE_OPENS_AT:new Date(Date.now()-120_000).toISOString(),
    AUDIT_STAGING_PAGE_CLOSES_AT:new Date(Date.now()+120_000).toISOString(),
    AUDIT_ARCHIVE_MODE:'inventory',GCS_AUDIT_BUCKET:'synthetic-staging-audit',
    GCP_PROJECT_ID:'synthetic-staging',EXPECTED_GCP_PROJECT_ID:'synthetic-staging',
    AUDIT_CONTROL_OBJECT:control.name,AUDIT_CONTROL_GENERATION:control.generation,
    AUDIT_CONTROL_SIZE:control.size,AUDIT_CONTROL_SHA256:control.digest,
  };
  for (const [name,value] of Object.entries(vars)) vi.stubEnv(name,value);
});
afterEach(()=>vi.unstubAllEnvs());

describe('Staging writer frozen page bridge',()=>{
  it.each([['APP_ENV','production'],['VERCEL_ENV','production'],['AUDIT_STAGING_PAGE_ENABLED','false'],
    ['NEXT_PUBLIC_SUPABASE_URL','https://production.invalid'],['VERCEL_GIT_COMMIT_SHA','b'.repeat(40)],
    ['VERCEL_PROJECT_ID','other-project'],['AUDIT_STAGING_PAGE_VERCEL_PROJECT_ID',undefined],['AUDIT_STAGING_PAGE_SUPABASE_ORIGIN',undefined],['EXPECTED_GCP_PROJECT_ID',undefined],['GCP_PROJECT_ID','another-project'],['VERCEL_REGION','iad1'],['VERCEL_REGION',undefined],['VERCEL_URL',undefined],['VERCEL_URL','other-preview.vercel.app'],['AUDIT_STAGING_PAGE_CLOSES_AT','2020-01-01T00:00:00Z']])(
    'fails before authentication and the DB when %s differs', async (key,value)=>{
      vi.stubEnv(key,value);
      expect((await POST(request())).status).toBe(503);
      expect(deps.verifyIdToken).not.toHaveBeenCalled();
      expect(deps.page).not.toHaveBeenCalled();
    },
  );
  it('rejects an alias even when the verified Preview itself is valid', async ()=>{
    const alias = new NextRequest('https://audit-alias.vercel.app'+stagingAuditPagePath, {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:'{}',
    });
    expect((await POST(alias)).status).toBe(503);
    expect(deps.verifyIdToken).not.toHaveBeenCalled();
    expect(deps.page).not.toHaveBeenCalled();
  });
  it.each([{sub:'1234567891'},{iss:'other'},{email:'cr-audit-control-staging@synthetic-staging.iam.gserviceaccount.com'},
    {email_verified:false},{iat:1},{exp:1}])('denies mismatched or expired role claims %j', async claims=>{
    mockClaims(claims);
    expect((await POST(request())).status).toBe(401);
    expect(deps.page).not.toHaveBeenCalled();
  });
  it('keeps the shared integration switch off unless the isolated inventory route is explicitly allowed', async ()=>{
    vi.stubEnv('EXTERNAL_INTEGRATIONS_ENABLED','false');
    expect((await POST(request())).status).toBe(503);
    expect(deps.page).not.toHaveBeenCalled();
    vi.stubEnv('AUDIT_STAGING_PAGE_ALLOW_ISOLATED_ARCHIVE','true');
    expect((await POST(request())).status).toBe(200);
    expect(deps.page).toHaveBeenCalledTimes(1);
    expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  });
  it.each([['AUDIT_ARCHIVE_MODE','v2'],['VERCEL_ENV','production'],['VERCEL_REGION','iad1'],
    ['AUDIT_STAGING_PAGE_CLOSES_AT','2020-01-01T00:00:00Z']])(
    'never applies the audit-only exception with mismatched %s',async (key,value)=>{
      vi.stubEnv('EXTERNAL_INTEGRATIONS_ENABLED','false');
      vi.stubEnv('AUDIT_STAGING_PAGE_ALLOW_ISOLATED_ARCHIVE','true');
      vi.stubEnv(key,value);
      expect((await POST(request())).status).toBe(503);
      expect(deps.verifyIdToken).not.toHaveBeenCalled();
      expect(deps.page).not.toHaveBeenCalled();
    },
  );
  it('requires a distinct V2 opt-in and a finalized control path', async ()=>{
    vi.stubEnv('EXTERNAL_INTEGRATIONS_ENABLED','false');
    vi.stubEnv('AUDIT_ARCHIVE_MODE','v2');
    vi.stubEnv('AUDIT_STAGING_PAGE_ALLOW_ISOLATED_ARCHIVE','true');
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv('AUDIT_STAGING_PAGE_ALLOW_ISOLATED_V2','true');
    expect((await POST(request())).status).toBe(503);
    const finalRef={...control,name:'control/staging/15000000-0000-4000-8000-000000000021/control.json'};
    vi.stubEnv('AUDIT_CONTROL_OBJECT',finalRef.name);
    expect((await POST(request({run,controlContext:verificationControlDigest('staging',finalRef),cursor:null}))).status).toBe(200);
    expect(deps.page).toHaveBeenCalledTimes(1);
    expect(process.env.EXTERNAL_INTEGRATIONS_ENABLED).toBe('false');
  });
  it('requires a verified token and bounds the request before reading the exact frozen snapshot', async ()=>{
    expect((await POST(request(undefined,'Bearer not-a-token'))).status).toBe(401);
    deps.verifyIdToken.mockRejectedValueOnce(new Error('synthetic signature failure'));
    expect((await POST(request())).status).toBe(401);
    expect((await POST(request({run,controlContext:context,cursor:null,operation:'begin'}))).status).toBe(400);
    expect((await POST(request({run,controlContext:context,cursor:'x'.repeat(5000)}))).status).toBe(400);
    expect((await POST(request({run:'15000000-0000-4000-8000-000000000021',controlContext:context,cursor:null}))).status).toBe(409);
    expect((await POST(request({run,controlContext:'a'.repeat(64),cursor:null}))).status).toBe(409);
    expect(deps.page).not.toHaveBeenCalled();
  });
  it('drives the existing publisher through the bridge without a new DB snapshot or cache mutation',async ()=>{
    const rowId='15000000-0000-4000-8000-000000000022';
    const eventId='15000000-0000-4000-8000-000000000023';
    const inventory=Buffer.from(JSON.stringify(['audit-inventory:2',rowId,eventId,null,null,
      'fixture','audit',null,'success',null,null,null,'2026-12-19T00:00:00Z',null,null,null,null,null,1,null,null,null]));
    deps.page.mockResolvedValue({
      items:[{kind:'v1',version:1,scope:'global',sequence:'0',id:rowId,eventId,hash:null,previousHash:null,
        cutoverId:null,inventory:inventory.toString('base64'),canonical:null}],
      cursor:['v1','global','0',rowId],more:false,
    });
    type Saved = NonNullable<Awaited<ReturnType<Store['read']>>>;
    const objects=new Map<string,Saved>();
    const store:Store={
      async list(prefix) { return {names:[...objects.keys()].filter(name=>name.startsWith(prefix))}; },
      async read(name,generation) {
        const value=objects.get(name);
        return value&&(!generation||generation===value.ref.generation)?value:null;
      },
      async create(name,bytes) {
        const value={bytes,ref:{name,generation:'1',size:String(bytes.length),digest:sha256(bytes)}};
        objects.set(name,value);
        return value;
      },
    };
    const audience=stagingPageAudience(origin,run,context);
    const pullIdToken=vi.fn().mockResolvedValue(fixtureToken);
    const source=createStagingFrozenSource({
      origin,run,controlContext:context,positionsDigest:archivePositionsDigest({}),includeV1:true,expires:Date.now()+10_000,
    },pullIdToken,(url,init)=>POST(new NextRequest(new Request(url,init))));
    await expect(source.begin({global:'1'},true)).rejects.toMatchObject({category:'mismatch'});
    expect(await runArchive(store,source,{
      schema:'audit-control:1',environment:'staging',cutoverId:'pre-cutover',baseline:null,baselineFinalized:false,
      monitoringStartedAt:new Date().toISOString(),
    })).toEqual({status:'inventory',archived:'1'});
    expect(pullIdToken).toHaveBeenCalledWith(audience,expect.any(AbortSignal));
    expect(deps.verifyIdToken).toHaveBeenCalledWith({idToken:fixtureToken,audience});
    expect(deps.page).toHaveBeenCalledExactlyOnceWith(run,null,expect.any(AbortSignal));
    expect(objects.has('archive/staging/pre-cutover/manifests/1.json')).toBe(true);
    expect(objects.has('archive/staging/pre-cutover/manifests/2.json')).toBe(true);
    expect([...objects.keys()].some(name=>name.startsWith('archive/staging/pre-cutover/chunks/'))).toBe(true);
    await expect(source.begin({},true)).rejects.toMatchObject({category:'mismatch'});
  });
});
