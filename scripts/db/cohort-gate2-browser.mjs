// Source-only first setup transport. Existing application form/server action,
// not a test-only endpoint or direct reauth grant insertion. No cookies/tokens
// are printed, persisted, traced, or returned. Requires dedicated Gate01.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, realpathSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createServerClient } from '@supabase/ssr';
import { chromium } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { checked, requireCheck } from './disposable-auth-fixture.mjs';

const app='http://127.0.0.1:3000';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function localApi(value){
  const u=new URL(value);
  requireCheck(u.protocol==='http:'&&u.hostname==='127.0.0.1'&&Number(u.port)>1023&&Number(u.port)<65536&&u.port!=='3000'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash,'Exact local relay URL required.');
  return u.origin;
}
export async function openSetupBrowser({apiOrigin,anonKey,serviceRoleKey,root,workdir,networkId,getActor,verifyLocalCustody}){
  const target=localApi(apiOrigin);
  requireCheck(realpathSync(root)===realpathSync(process.env.GITHUB_WORKSPACE??'/nonexistent')&&root===realpathSync(root)&&typeof verifyLocalCustody==='function','Exact CI checkout required.');
  requireCheck(!readdirSync(root).some(n=>n==='.env'||(n.startsWith('.env.')&&n!=='.env.example')),'Unexpected checkout environment file.');
  requireCheck(!existsSync(join(root,'.next')),'Fresh application build required.');
  verifyLocalCustody();
  const browsers=process.env.PLAYWRIGHT_BROWSERS_PATH;
  requireCheck(browsers===join(root,'.cache','cr-gate2-chromium')&&existsSync(browsers),'Dedicated Chromium cache required.');
  requireCheck(process.env.GITHUB_ACTIONS==='true'&&process.env.CARE_RECORD_COHORT_NETWORK_ID===networkId&&/^[a-f0-9]{64}$/.test(networkId)&&
    process.cwd()===workdir&&process.env.HOME===workdir+'/home','Dedicated isolated launcher required.');
  requireCheck(typeof anonKey==='string'&&anonKey.length>20&&typeof serviceRoleKey==='string'&&serviceRoleKey.length>20&&anonKey!==serviceRoleKey,'Dedicated local credentials required.');
  const env=Object.fromEntries(['PATH','HOME','TMPDIR','GITHUB_ACTIONS','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  Object.assign(env,{APP_ENV:'test',AI_IMPORT_ENABLED:'false',EXTERNAL_INTEGRATIONS_ENABLED:'false',E2E_TEST_ENV:'true',NODE_ENV:'production',
    NEXT_PUBLIC_SUPABASE_URL:app+'/api/e2e-supabase',E2E_SUPABASE_TARGET_URL:target,
    NEXT_PUBLIC_SUPABASE_ANON_KEY:anonKey,SUPABASE_SERVICE_ROLE_KEY:serviceRoleKey,
    CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED:'true',CARE_RECORD_ATTENDANCE_V2_ENABLED:'false',
    NEXT_TELEMETRY_DISABLED:'1',DO_NOT_TRACK:'1'});
  requireCheck(env.APP_ENV==='test'&&env.EXTERNAL_INTEGRATIONS_ENABLED==='false'&&env.AI_IMPORT_ENABLED==='false'&&
    !env.EXPECTED_SUPABASE_PROJECT_ID&&!env.VERCEL_ENV&&!env.GCP_PROJECT_ID,'Nonproduction external-disabled environment required.');
  const reserve=createServer();
  await new Promise((ok,no)=>{reserve.once('error',no);reserve.listen(3000,'127.0.0.1',ok);});
  // Keep reservation during build; release only directly before exact child spawn.
  // Explicit build/start in the dedicated CI checkout only. No credentials in
  // argv, stdout/stderr discarded; no separate Supabase startup.
  const build=spawn(process.execPath,['node_modules/next/dist/bin/next','build','--webpack'],{cwd:root,env,stdio:'ignore'});
  const built=await new Promise(resolve=>{
    const t=setTimeout(()=>build.kill('SIGKILL'),180_000);
    build.once('error',()=>{clearTimeout(t);resolve(null);});
    build.once('close',status=>{clearTimeout(t);resolve(status);});
  });
  await new Promise(ok=>reserve.close(ok));
  requireCheck(built===0,'Dedicated application build failed.');
  verifyLocalCustody();
  const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3000'],{cwd:root,env,stdio:'ignore'});
  let childDone=false;
  const done=new Promise(resolve=>{child.once('error',()=>{childDone=true;resolve(null);});child.once('close',s=>{childDone=true;resolve(s);});});
  let browser;
  const contexts=new Map();
  async function close(){
    for(const {context} of contexts.values())await context.close().catch(()=>{});
    await browser?.close().catch(()=>{});
    if(!childDone){child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),5000);await done;clearTimeout(timer);}
  }
  function ownsListener(){
    try{
      const output=execFileSync('ss',['-H','-ltnp','sport','=',':3000'],{env:{PATH:process.env.PATH},encoding:'utf8',timeout:1000,stdio:['ignore','pipe','ignore']});
      const lines=output.trim().split('\n').filter(Boolean);
      if(lines.length!==1||!lines[0].includes('127.0.0.1:3000'))return false;
      const pids=[...lines[0].matchAll(/pid=(\d+)/g)].map(m=>Number(m[1]));
      const descendant=pid=>{for(let depth=0;depth<5&&pid>1;depth++){
        if(pid===child.pid)return true;
        const parent=readFileSync('/proc/'+pid+'/status','utf8').match(/^PPid:\s+(\d+)$/m)?.[1];
        if(!parent)return false;pid=Number(parent);
      }return false;};
      return pids.length>0&&pids.every(descendant);
    }catch{return false;}
  }
  try{
    let ready=false;
    const deadline=performance.now()+45_000;
    while(!childDone&&performance.now()<deadline){
      try{if(ownsListener()){const r=await fetch(app,{redirect:'error',signal:AbortSignal.timeout(2000)});if(r.ok&&ownsListener()){ready=true;break;}}}catch{}
      await delay(250);
    }
    requireCheck(ready,'Dedicated app readiness failed.');
    verifyLocalCustody();
    browser=await chromium.launch({headless:true,env:{PATH:process.env.PATH,HOME:workdir+'/home',PLAYWRIGHT_BROWSERS_PATH:browsers},
      executablePath:undefined,args:['--disable-background-networking','--disable-component-update','--disable-sync']});
    async function contextActor(role){
      requireCheck(['setupReg','setupRev'].includes(role),'Unexpected setup actor.');
      return getActor(role); // sealed closure, caller obtains only safe actor metadata
    }
    async function verifyBrowserActor(context,actor){
      const cookies=await context.cookies(app);
      const client=createServerClient(app+'/api/e2e-supabase',anonKey,{cookies:{
        getAll:()=>cookies.map(({name,value})=>({name,value})),setAll:()=>{},
      },global:{fetch:(input,options)=>{
        const u=new URL(input instanceof Request?input.url:input);
        requireCheck(u.origin===app&&u.pathname.startsWith('/api/e2e-supabase/'),'Nonlocal SSR request refused.');
        return fetch(input,{...options,redirect:'error',signal:AbortSignal.timeout(4000)});
      }}});
      const verified=checked(await client.auth.getUser(),'Browser auth verification failed.');
      const {session}=checked(await client.auth.getSession(),'Browser session read failed.');
      const jwt=JSON.parse(Buffer.from(session.access_token.split('.')[1],'base64url'));
      requireCheck(verified.user?.id===actor.id&&jwt.sub===actor.id&&jwt.role==='authenticated'&&uuid.test(jwt.session_id),'Browser actor mismatch.');
      return {id:actor.id,sessionId:jwt.session_id,client};
    }
    async function currentActor(role){
      const previous=contexts.get(role),actor=await contextActor(role);
      requireCheck(previous?.current,'Browser actor not initialized.');
      const current=await verifyBrowserActor(previous.context,actor);
      requireCheck(current.sessionId===previous.current.sessionId,'Browser session changed.');
      previous.current=current;
      return {id:current.id,sessionId:current.sessionId};
    }
    async function signIn(role){
      const actor=await contextActor(role);
      requireCheck(uuid.test(actor.id)&&typeof actor.email==='string'&&actor.email.endsWith('@example.invalid')&&typeof actor.password==='string','Synthetic actor credentials required.');
      requireCheck(ownsListener(),'Application listener ownership changed.');
      verifyLocalCustody();
      const old=contexts.get(role);
      if(old)await old.context.close();
      const context=await browser.newContext({serviceWorkers:'block'});
      contexts.set(role,{context,page:null,current:null});
      await context.route('**/*',route=>{
        const u=new URL(route.request().url());
        return u.origin===app?route.continue():route.abort();
      });
      try{
      const page=await context.newPage();
      await page.goto(app,{waitUntil:'domcontentloaded',timeout:15_000});
      await page.getByLabel('メールアドレス').fill(actor.email);
      await page.getByLabel('パスワード').fill(actor.password);
      await page.getByRole('button',{name:'ログイン',exact:true}).click();
      // Native app login registered the real cookie session; verify through
      // SSR cookie decoder and genuine GoTrue. No forged JWT or grant.
      const limit=performance.now()+20_000;
      let current;
      while(performance.now()<limit){
        try{current=await verifyBrowserActor(context,actor);if(current)break;}catch{}
        await delay(250);
      }
      requireCheck(current,'Actual browser session unavailable.');
      contexts.set(role,{context,page,current});
      return {id:current.id,sessionId:current.sessionId};
      }catch(error){await context.close().catch(()=>{});contexts.delete(role);throw error;}
    }
    let authorizedDecisionLabel;
    async function readSetupDecision(role,{organizationId:org,decisionId:decision}){
      requireCheck(uuid.test(org)&&uuid.test(decision),'Invalid setup scope.');
      requireCheck(ownsListener(),'Application listener ownership changed.');
      verifyLocalCustody();
      await currentActor(role);
      const current=contexts.get(role);
      // Real authenticated RPC returns only existing decision readiness and
      // review pin. The actual web form independently repeats its own read.
      const result=checked(await current.current.client.rpc('review_attendance_v2_setup_mode_decision',{p_org_id:org,p_decision_id:decision}),'Setup decision read failed.');
      if(role==='setupReg'&&result?.status==='ready'){
        const label=result.review?.organizationLabel;
        requireCheck(typeof label==='string'&&label.length>0,'Authorized decision label unavailable.');
        authorizedDecisionLabel={org,decision,label};
      }
      if(role==='setupRev'&&result?.status==='denied'){
        requireCheck(authorizedDecisionLabel?.org===org&&authorizedDecisionLabel.decision===decision,'Exact authorized control required.');
        const expected=app+'/attendance-v2/setup/control/'+decision;
        const page=current.page;
        const profile=async()=>{
          const p=checked(await current.current.client.from('profiles').select('last_organization_id').eq('id',current.current.id).single(),'Reviewer workspace unavailable.');
          requireCheck(p?.last_organization_id===org,'Reviewer workspace mismatch.');
        };
        await profile();
        const r=await page.goto(expected,{waitUntil:'domcontentloaded',timeout:15_000});
        // Next.js notFound() can render its real 404 fallback after an HTTP
        // 200 streaming shell. Require that fallback, not a successful shell.
        const heading=page.getByRole('heading',{name:'404',exact:true,level:1});
        const message=page.getByRole('heading',{name:'This page could not be found.',exact:true,level:2});
        await heading.waitFor({state:'visible',timeout:15_000}).catch(()=>{});
        await message.waitFor({state:'visible',timeout:5_000}).catch(()=>{});
        const status=r?.status(),sameRoute=page.url()===expected&&r?.request().redirectedFrom()===null;
        const notFound=(await heading.isVisible())&&(await message.isVisible());
        const protectedFields=await page.locator('input[name="confirm"],input[name="password"]').count();
        const protectedHeadings=await page.getByRole('heading',{name:/^(勤怠V2の初期設定|初期設定だけを開始|初期設定を終了)$/}).count();
        const protectedButtons=await page.getByRole('button',{name:/^本人確認して初期設定/}).count();
        const labelLeak=await page.getByText('事業所：'+authorizedDecisionLabel.label,{exact:true}).count();
        console.log('Gate2 reviewer route: '+JSON.stringify({status:status===200?200:status===404?404:'other',sameRoute,notFound,protectedFields,protectedHeadings,protectedButtons,labelLeak}));
        requireCheck((status===200||status===404)&&sameRoute&&notFound&&protectedFields===0&&protectedHeadings===0&&protectedButtons===0&&labelLeak===0,'Reviewer browser route was not denied.');
        console.log('Gate2 stage: reviewer-post-route-session');
        await currentActor(role);
        console.log('Gate2 stage: reviewer-post-route-workspace');
        await profile();
        console.log('Gate2 stage: reviewer-repeat-native-denial');
        const repeated=checked(await current.current.client.rpc('review_attendance_v2_setup_mode_decision',{p_org_id:org,p_decision_id:decision}),'Reviewer decision reread failed.');
        requireCheck(repeated?.status==='denied','Reviewer native denial changed.');
        console.log('Gate2 stage: reviewer-denial-verified');
      }
      return result;
    }
    async function confirmSetupDecision(role,{organizationId:org,decisionId:decision,reviewId:review}){
      requireCheck(role==='setupReg'&&uuid.test(org)&&uuid.test(decision)&&uuid.test(review),'Invalid setup action scope.');
      const actor=await contextActor(role),current=contexts.get(role);
      requireCheck(current,'Actual browser session required.');
      console.log('Gate2 stage: registrar-fresh-review');
      const before=await readSetupDecision(role,{organizationId:org,decisionId:decision});
      requireCheck(before?.status==='ready'&&before.review?.reviewId===review&&before.review?.action==='start','Exact current native review required.');
      requireCheck(ownsListener(),'Application listener ownership changed.');
      const p=current.page;
      console.log('Gate2 stage: registrar-route');
      await p.goto(app+'/attendance-v2/setup/control/'+decision,{waitUntil:'domcontentloaded',timeout:15_000});
      await p.getByRole('heading',{name:'初期設定だけを開始'}).waitFor({timeout:15_000});
      console.log('Gate2 stage: registrar-form-visible');
      // This single browser-side observation reports only fixed enum/buckets.
      // Do not extract values (other than comparing fixed intent), text,
      // arbitrary attributes, identifiers, HTML, or selector/error dumps.
      const observed=await p.evaluate(()=>{
        const bucket=n=>n===0?'zero':n===1?'one':'multiple';
        const intent=[...document.querySelectorAll('input[type="hidden"][name="confirm"][value="start-setup-only"]')];
        const passwords=[...document.querySelectorAll('input[type="password"][name="password"][autocomplete="current-password"]')];
        const checkboxes=[...document.querySelectorAll('input[type="checkbox"]')];
        const submits=[...document.querySelectorAll('button[type="submit"]')];
        const form=intent.length===1?intent[0].closest('form'):null;
        const onePassword=passwords.length===1?passwords[0]:null;
        const matchesForm=Boolean(form&&onePassword&&onePassword.closest('form')===form&&onePassword.form===form);
        return {intent:bucket(intent.length),passwords:bucket(passwords.length),checkboxes:bucket(checkboxes.length),
          forms:bucket(document.querySelectorAll('form').length),submits:bucket(submits.length),
          intentForm:Boolean(form),passwordForm:matchesForm,submitInForm:Boolean(form&&submits.some(b=>b.closest('form')===form&&b.form===form)),
          passwordDisabled:Boolean(onePassword?.disabled),passwordReadOnly:Boolean(onePassword?.readOnly)};
      });
      console.log('Gate2 registrar DOM shape: '+JSON.stringify(observed));
      console.log('Gate2 stage: registrar-locator-create');
      const form=p.locator('form').filter({has:p.locator('input[type="hidden"][name="confirm"][value="start-setup-only"]')});
      const password=form.locator('input[type="password"][name="password"][autocomplete="current-password"]');
      const labelled=form.getByLabel(/^現在のパスワード[\s*]*$/).and(password);
      const submit=form.getByRole('button',{name:'本人確認して初期設定だけを開始',exact:true});
      console.log('Gate2 stage: registrar-locator-form-wait');
      await form.waitFor({state:'visible',timeout:5000});
      console.log('Gate2 stage: registrar-locator-password-wait');
      await password.waitFor({state:'visible',timeout:5000});
      console.log('Gate2 stage: registrar-locator-count');
      const counts={forms:await form.count(),passwords:await password.count(),labelled:await labelled.count(),submits:await submit.count()};
      const bucket=n=>n===0?'zero':n===1?'one':'multiple';
      console.log('Gate2 registrar form: '+JSON.stringify(Object.fromEntries(Object.entries(counts).map(([k,n])=>[k,bucket(n)]))));
      requireCheck(counts.forms===1&&counts.passwords===1&&counts.labelled===1&&counts.submits===1&&
        await password.isVisible()&&await password.isEnabled()&&await password.isEditable()&&
        await submit.isVisible()&&await submit.isEnabled()&&typeof actor.password==='string'&&actor.password.length>0,'Exact accessible setup form required.');
      await password.fill(actor.password);
      console.log('Gate2 stage: registrar-click-dispatch');
      await submit.click();
      console.log('Gate2 stage: registrar-click-returned');
      await p.getByText('初期設定専用の状態に変更しました。通常運用は開始していません。',{exact:true}).waitFor({timeout:20_000});
      console.log('Gate2 stage: registrar-success-visible');
      requireCheck(ownsListener(),'Application listener ownership changed.');
      await currentActor(role);
      console.log('Gate2 stage: registrar-session-verified');
      return {status:'started'};
    }
    return Object.freeze({refreshActor:signIn,currentActor,readSetupDecision,confirmSetupDecision,close});
  }catch(error){await close();throw error;}
}
