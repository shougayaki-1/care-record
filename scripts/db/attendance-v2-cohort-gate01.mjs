// Only the dedicated CI runner may invoke this source-only Gate0–1.
// Auth is genuine GoTrue+PostgREST. Service role is used only for account
// creation and registering the actual verified session (the app server's
// auth.ts boundary). No simulated role, protected approval, or V2 enrollment.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { checked, requireCheck, reportFixtureFailure } from './disposable-auth-fixture.mjs';

function uuid(value) {
  requireCheck(typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value), 'Invalid synthetic identifier.');
  return value;
}
function local(command, args, input) {
  try {
    return execFileSync(command,args,{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20_000,killSignal:'SIGKILL'}).trim();
  } catch {
    requireCheck(false,'Dedicated local command failed.');
  }
}

export function openCohort(workdirArg) {
  requireCheck(process.env.GITHUB_ACTIONS === 'true' && /^\d+$/.test(process.env.GITHUB_RUN_ID ?? '') &&
    /^\d+$/.test(process.env.GITHUB_RUN_ATTEMPT ?? ''),'Dedicated CI execution required.');
  const workdir=realpathSync(workdirArg ?? '.');
  requireCheck(/^\/(?:private\/)?tmp\/care-record-v2-cohort-ci-[^/]+$/.test(workdir),'Dedicated temporary cohort required.');
  const supabase=join(workdir,'supabase');
  const project=readFileSync(join(supabase,'config.toml'),'utf8').match(/^project_id\s*=\s*"(care-record-v2-cohort-[a-f0-9]{12})"\s*$/m)?.[1];
  requireCheck(project&&project===process.env.CARE_RECORD_COHORT_PROJECT,'Launcher project required.');
  const networkId=process.env.CARE_RECORD_COHORT_NETWORK_ID;
  requireCheck(/^[a-f0-9]{64}$/.test(networkId??''),'Launcher network ID required.');
  const owner=`${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}`;
  requireCheck(process.cwd()===workdir&&process.env.HOME===join(workdir,'home')&&
    !existsSync(join(workdir,'.env'))&&!existsSync(join(supabase,'.env')),'Isolated CLI working directory required.');
  for(const name of ['project-ref','linked-project.json','pooler-url']) requireCheck(!existsSync(join(supabase,'.temp',name)),'Linked project refused.');
  const socket=process.env.DOCKER_HOST;
  requireCheck(/^unix:\/\/\/[^\s]+$/.test(socket ?? ''),'Local Docker Unix socket required.');
  const docker=(args,input)=>local('docker',['--host',socket,...args],input);
  const [network]=JSON.parse(docker(['network','inspect',networkId]));
  requireCheck(network.Id===networkId&&network.Name===project&&network.Driver==='bridge'&&network.Internal===true&&network.Labels?.['care-record.cohort-owner']===owner&&network.Labels?.['care-record.cohort-project']===project && network.Options?.['com.docker.network.bridge.host_binding_ipv4']==='127.0.0.1','Dedicated loopback network required.');
  const containers=Object.keys(network.Containers ?? {});
  requireCheck(containers.length>0,'Dedicated project containers required.');
  const inspected=JSON.parse(docker(['inspect','--type','container',...containers]));
  requireCheck(inspected.every(c=>Object.values(c.NetworkSettings.Ports??{}).flat().filter(Boolean).length===0),'Docker port publication refused on internal bridge.');
  for(const c of inspected){
    const networks=c.NetworkSettings?.Networks??{};
    requireCheck(c.Config?.Labels?.['com.supabase.cli.project']===project&&c.Name.endsWith(`_${project}`)&&
      Object.keys(networks).length===1&&networks[project]?.NetworkID===networkId&&
      !c.HostConfig?.Privileged&&c.HostConfig?.NetworkMode!=='host'&&(!c.HostConfig?.PidMode||c.HostConfig.PidMode!=='host'),
      'Container custody mismatch.');
    for(const mount of c.Mounts??[]){
      // Supabase owns named project volumes. Generated host binds, if any,
      // must reside within this dedicated temporary workspace only.
      const scope=mount.Type==='volume'&&typeof mount.Name==='string'&&mount.Name.endsWith(`_${project}`);
      const bind=mount.Type==='bind'&&typeof mount.Source==='string'&&mount.Source.startsWith(workdir+'/')&&
        !mount.Source.endsWith('.sock')&&!mount.Destination?.endsWith('.sock');
      requireCheck(scope||bind,'Unexpected native container mount.');
    }
  }
  const gateway=inspected.find(c=>c.Name===`/supabase_kong_${project}`);
  const db=inspected.find(c=>c.Name===`/supabase_db_${project}`);
  const apiPort=Number(process.env.CARE_RECORD_COHORT_RELAY_API_PORT),dbPort=Number(process.env.CARE_RECORD_COHORT_RELAY_DB_PORT);
  requireCheck(db&&gateway&&Number(process.env.CARE_RECORD_COHORT_RELAY_PID)===process.ppid&&
    Number.isInteger(apiPort)&&apiPort>1023&&apiPort<65536&&Number.isInteger(dbPort)&&dbPort>1023&&dbPort<65536&&apiPort!==dbPort,
    'Dedicated parent relay custody required.');
  const port=(section,value)=>new RegExp(`^\\[${section}\\][^[]*\\bport = ${value}$`,'m').test(readFileSync(join(supabase,'config.toml'),'utf8'));
  requireCheck(port('api',apiPort)&&port('db',dbPort),'Dedicated relay configuration mismatch.');
  const origin=`http://127.0.0.1:${apiPort}`;
  const settings=JSON.parse(local('supabase',['status','--workdir',workdir,'-o','json']));
  requireCheck(settings.API_URL===origin&&settings.ANON_KEY&&settings.SERVICE_ROLE_KEY&&typeof settings.DB_URL==='string'&&new URL(settings.DB_URL).hostname==='127.0.0.1'&&Number(new URL(settings.DB_URL).port)===dbPort,'Dedicated gateway credentials required.');
  // Fixed preflight query only. This is deliberately not an arbitrary SQL API.
  const empty=docker(['exec','-i',db.Id,'psql','-U','postgres','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1'],
    'select not exists(select from auth.users) and not exists(select from public.organizations) and not exists(select from storage.objects);');
  requireCheck(empty==='t','Fresh unseeded database required.');
  const localFetch=(input,options)=>{
    const url=new URL(input instanceof Request?input.url:input);
    requireCheck(url.origin===origin&&!url.username&&!url.password,'Nonlocal request refused.');
    return fetch(input,{...options,redirect:'error',signal:AbortSignal.timeout(10_000)});
  };
  const client=key=>createClient(origin,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},global:{fetch:localFetch}});
  // Only the reviewed first-setup module can receive this exact owner closure;
  // all SQL it authors uses validated generated UUIDs and fixed native statements.
  function verifyLocalCustody(){
    const [live]=JSON.parse(docker(['network','inspect',networkId]));
    requireCheck(live.Id===networkId&&live.Name===project&&live.Internal===true&&live.Labels?.['care-record.cohort-owner']===owner&&
      live.Labels?.['care-record.cohort-project']===project&&live.Containers?.[db.Id]?.Name===`supabase_db_${project}`,'Owner DB custody changed.');
  }
  function localOwnerSql(statement){
    verifyLocalCustody();
    return docker(['exec','-i',db.Id,'psql','-U','postgres','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1'],statement);
  }
  return {makeActorClient:()=>client(settings.ANON_KEY),setup:client(settings.SERVICE_ROLE_KEY),
    localOwnerSql,apiOrigin:origin,anonKey:settings.ANON_KEY,serviceRoleKey:settings.SERVICE_ROLE_KEY,networkId,workdir,verifyLocalCustody};
}

export async function enrollGate01(localStack) {
  const {makeActorClient,setup}=localStack;
  const people=new Map();
  async function person(role) {
    requireCheck(['owner','member','outsider','setupReg','setupRev'].includes(role)&&!people.has(role),'Unexpected or duplicate role.');
    // GoTrue canonicalizes email addresses; use the canonical form at creation.
    const email=`cohort-${role.toLowerCase()}-${randomUUID()}@example.invalid`;
    const password=`Aa1!${randomBytes(24).toString('hex')}`;
    const name=`Synthetic cohort ${role}`;
    const {user}=checked(await setup.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{name}}),'Synthetic account creation failed.');
    const id=uuid(user?.id);
    const api=makeActorClient();
    const {session}=checked(await api.auth.signInWithPassword({email,password}),'Genuine password login failed.');
    const verified=checked(await api.auth.getUser(),'Genuine user verification failed.');
    const token=session?.access_token;
    requireCheck(typeof token==='string'&&session.user.id===id&&verified.user?.id===id,'Session owner mismatch.');
    const jwt=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
    const sessionId=uuid(jwt.session_id);
    requireCheck(jwt.sub===id&&jwt.role==='authenticated'&&jwt.email===email,'Genuine authenticated session required.');
    const now=Date.now();
    checked(await setup.from('user_session_activity').insert({session_hash:createHash('sha256').update(token).digest('hex'),
      auth_session_id:sessionId,user_id:id,last_activity:new Date(now).toISOString(),
      absolute_expires_at:new Date(now+30*24*60*60*1000).toISOString(),revoked_at:null}),'App session registration failed.');
    const profile=checked(await api.from('profiles').select('id,name').eq('id',id).single(),'Auth-triggered profile not readable.');
    requireCheck(profile?.id===id&&profile?.name===name,'Auth-triggered profile mismatch.');
    // Application accepts current terms through the authenticated self update.
    checked(await api.from('profiles').update({is_agreed:true,agreed_at:new Date(now).toISOString()}).eq('id',id),'Self terms update failed.');
    const actor={api,id,sessionId,email,name,password};
    people.set(role,actor);
    return actor;
  }
  const owner=await person('owner');
  const worker=await person('member');
  const outsider=await person('outsider');
  requireCheck(new Set([...people.values()].map(p=>p.id)).size===3&&new Set([...people.values()].map(p=>p.sessionId)).size===3,'Independent actors required.');
  async function org(actor) {
    const id=uuid(checked(await actor.api.rpc('create_organization',{org_name:`Synthetic V2 cohort ${randomUUID()}`}),'Native organization creation failed.'));
    const row=checked(await actor.api.from('organization_members').select('organization_id,user_id,role').eq('organization_id',id).eq('user_id',actor.id).single(),'Native owner membership not readable.');
    requireCheck(row.organization_id===id&&row.user_id===actor.id&&row.role==='owner','Native owner membership mismatch.');
    checked(await actor.api.from('profiles').update({last_organization_id:id}).eq('id',actor.id),'Native workspace selection failed.');
    return id;
  }
  const organizationId=await org(owner);
  const foreignId=await org(outsider);
  requireCheck(organizationId!==foreignId,'Distinct organization required.');
  const code=randomUUID().replaceAll('-','');
  checked(await owner.api.rpc('create_invitation_authorized',{p_organization_id:organizationId,p_code:code,p_email:worker.email,p_target_name:worker.name,p_role_ids:[]}), 'Native owner invitation failed.');
  const wrong=await outsider.api.rpc('accept_invitation_atomic',{p_code:code,p_session_id:outsider.sessionId});
  requireCheck(wrong.error?.message==='invitation_email_mismatch','Wrong-email invitation must be denied.');
  const joined=checked(await worker.api.rpc('accept_invitation_atomic',{p_code:code,p_session_id:worker.sessionId}),'Native member enrollment failed.');
  requireCheck(joined===organizationId,'Native member organization mismatch.');
  const self=checked(await worker.api.from('organization_members').select('organization_id,user_id,role').eq('organization_id',organizationId).eq('user_id',worker.id).single(),'Native member row missing.');
  requireCheck(self.organization_id===organizationId&&self.user_id===worker.id&&self.role==='member','No owner escalation permitted.');
  const repeated=await worker.api.rpc('accept_invitation_atomic',{p_code:code,p_session_id:worker.sessionId});
  requireCheck(Boolean(repeated.error),'One-use invitation replay must fail.');
  checked(await worker.api.from('profiles').update({last_organization_id:organizationId}).eq('id',worker.id),'Native member workspace selection failed.');
  const staff=checked(await owner.api.from('staffs').insert({organization_id:organizationId,name:'Synthetic member staff',positions:[],employment_type:'常勤',work_style:'専従',user_id:worker.id}).select('id,organization_id,user_id').single(),'Native V1 staff enrollment failed.');
  requireCheck(uuid(staff.id)&&staff.organization_id===organizationId&&staff.user_id===worker.id,'Native staff linkage mismatch.');
  for(const [actor,foreignOrg] of [[outsider,organizationId],[worker,foreignId]]){
    const rows=checked(await actor.api.from('organizations').select('id').eq('id',foreignOrg),'Foreign scope read failed.');
    requireCheck(rows.length===0,'Foreign tenant must not disclose organization.');
  }
  const foreignStaff=checked(await outsider.api.from('staffs').select('id').eq('id',staff.id),'Foreign staff read failed.');
  requireCheck(foreignStaff.length===0,'Foreign tenant must not disclose staff.');
  console.log('PASS gate0–1: genuine Auth sessions, native owner/member/staff enrollment, invitation replay and separate tenant denial.');
  if(process.env.CARE_RECORD_COHORT_FIRST_SETUP==='true'){
    const {openSetupBrowser}=await import('./cohort-gate2-browser.mjs');
    const {runFirstSetupOnly}=await import('./cohort-gate2-first.mjs');
    for(const role of ['setupReg','setupRev']){
      const actor=await person(role);
      const invite=randomUUID().replaceAll('-','');
      checked(await owner.api.rpc('create_invitation_authorized',{p_organization_id:organizationId,p_code:invite,p_email:actor.email,p_target_name:actor.name,p_role_ids:[]}), 'Native setup actor invitation failed.');
      requireCheck(checked(await actor.api.rpc('accept_invitation_atomic',{p_code:invite,p_session_id:actor.sessionId}),'Native setup actor enrollment failed.')===organizationId,'Setup actor org mismatch.');
      const membership=checked(await actor.api.from('organization_members').select('organization_id,user_id,role').eq('organization_id',organizationId).eq('user_id',actor.id).single(),'Setup member row unavailable.');
      requireCheck(membership.role==='member'&&membership.user_id===actor.id&&membership.organization_id===organizationId,'Setup actor must remain ordinary member.');
      checked(await actor.api.from('profiles').update({last_organization_id:organizationId}).eq('id',actor.id),'Setup actor workspace selection failed.');
    }
    requireCheck(new Set([...people.values()].map(p=>p.id)).size===5,'Independent setup actors required.');
    const browser=await openSetupBrowser({apiOrigin:localStack.apiOrigin,anonKey:localStack.anonKey,serviceRoleKey:localStack.serviceRoleKey,
      root:realpathSync(fileURLToPath(new URL('../../',import.meta.url))),workdir:localStack.workdir,networkId:localStack.networkId,verifyLocalCustody:localStack.verifyLocalCustody,
      getActor:role=>{requireCheck(['setupReg','setupRev'].includes(role),'Unexpected browser actor.');return people.get(role);}});
    try{
      const actorRef=role=>{const {id,sessionId}=people.get(role);return {id,sessionId};};
      const result=await runFirstSetupOnly({organizationId,setupReg:actorRef('setupReg'),setupRev:actorRef('setupRev'),
        localOwnerSql:localStack.localOwnerSql,refreshActor:browser.refreshActor,currentActor:browser.currentActor,
        readSetupDecision:browser.readSetupDecision,confirmSetupDecision:browser.confirmSetupDecision,
        journalDirectory:join(localStack.workdir,'gate2-first')});
      requireCheck(result.stage==='setup-only'&&result.formal===false,'First setup-only result required.');
      console.log('PASS gate2-first: independent bound setup decision, real app password proof and mode transition, reviewer denial; formal remains OFF.');
    }finally{await browser.close();}
  }
  // Return no token/password, admin or arbitrary query interface.
  return Object.freeze({organizationId,foreignId,actors:Object.freeze([...people.entries()].map(([role,p])=>Object.freeze({role,id:p.id,sessionId:p.sessionId,legacy:role==='member'?staff.id:null})))});
}

async function main(){
  await enrollGate01(openCohort(process.argv[2]));
  console.log('Formal V2 admission remains HOLD.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])) main().catch(reportFixtureFailure);
