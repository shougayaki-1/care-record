// Only the dedicated CI runner may invoke this full-stack exercise.
// Auth is genuine GoTrue+PostgREST. Service role is used only for account
// creation and registering the actual verified session (the app server's
// auth.ts boundary). Owners and employees act with their own user sessions.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { attendanceScheduler } from './attendance-scheduler-fixture.mjs';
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

function openAttendance(workdirArg) {
  requireCheck(process.env.GITHUB_ACTIONS === 'true' && /^\d+$/.test(process.env.GITHUB_RUN_ID ?? '') &&
    /^\d+$/.test(process.env.GITHUB_RUN_ATTEMPT ?? ''),'Dedicated CI execution required.');
  const workdir=realpathSync(workdirArg ?? '.');
  requireCheck(/^\/(?:private\/)?tmp\/care-record-attendance-ci-[^/]+$/.test(workdir),'Dedicated temporary workspace required.');
  const supabase=join(workdir,'supabase');
  const project=readFileSync(join(supabase,'config.toml'),'utf8').match(/^project_id\s*=\s*"(care-record-attendance-[a-f0-9]{12})"\s*$/m)?.[1];
  requireCheck(project&&project===process.env.CARE_RECORD_ATTENDANCE_PROJECT,'Launcher project required.');
  const networkId=process.env.CARE_RECORD_ATTENDANCE_NETWORK_ID;
  requireCheck(/^[a-f0-9]{64}$/.test(networkId??''),'Launcher network ID required.');
  const owner=`${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}`;
  requireCheck(process.cwd()===workdir&&process.env.HOME===join(workdir,'home')&&
    !existsSync(join(workdir,'.env'))&&!existsSync(join(supabase,'.env')),'Isolated CLI working directory required.');
  for(const name of ['project-ref','linked-project.json','pooler-url']) requireCheck(!existsSync(join(supabase,'.temp',name)),'Linked project refused.');
  const socket=process.env.DOCKER_HOST;
  requireCheck(/^unix:\/\/\/[^\s]+$/.test(socket ?? ''),'Local Docker Unix socket required.');
  const docker=(args,input)=>local('docker',['--host',socket,...args],input);
  const [network]=JSON.parse(docker(['network','inspect',networkId]));
  requireCheck(network.Id===networkId&&network.Name===project&&network.Driver==='bridge'&&network.Internal===true&&network.Labels?.['care-record.attendance-owner']===owner&&network.Labels?.['care-record.attendance-project']===project && network.Options?.['com.docker.network.bridge.host_binding_ipv4']==='127.0.0.1','Dedicated loopback network required.');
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
  const apiPort=Number(process.env.CARE_RECORD_ATTENDANCE_RELAY_API_PORT),dbPort=Number(process.env.CARE_RECORD_ATTENDANCE_RELAY_DB_PORT);
  requireCheck(db&&gateway&&Number(process.env.CARE_RECORD_ATTENDANCE_RELAY_PID)===process.ppid&&
    Number.isInteger(apiPort)&&apiPort>1023&&apiPort<65536&&Number.isInteger(dbPort)&&dbPort>1023&&dbPort<65536&&apiPort!==dbPort,
    'Dedicated parent relay custody required.');
  const port=(section,value)=>new RegExp(`^\\[${section}\\][^[]*\\bport = ${value}$`,'m').test(readFileSync(join(supabase,'config.toml'),'utf8'));
  requireCheck(port('api',apiPort)&&port('db',dbPort),'Dedicated relay configuration mismatch.');
  const origin=`http://127.0.0.1:${apiPort}`;
  const settings=JSON.parse(local('supabase',['status','--workdir',workdir,'-o','json']));
  requireCheck(settings.API_URL===origin&&settings.ANON_KEY&&settings.SERVICE_ROLE_KEY&&typeof settings.DB_URL==='string'&&new URL(settings.DB_URL).hostname==='127.0.0.1'&&Number(new URL(settings.DB_URL).port)===dbPort,'Dedicated gateway credentials required.');
  // The fixture exposes only a fixed set of scheduler checks to the exercise.
  const query=text=>docker(['exec','-i',db.Id,'psql','-U','postgres','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1'],text);
  const empty=query(
    'select not exists(select from auth.users) and not exists(select from public.organizations) and not exists(select from storage.objects);');
  requireCheck(empty==='t','Fresh unseeded database required.');
  const localFetch=(input,options)=>{
    const url=new URL(input instanceof Request?input.url:input);
    requireCheck(url.origin===origin&&!url.username&&!url.password,'Nonlocal request refused.');
    return fetch(input,{...options,redirect:'error',signal:AbortSignal.timeout(10_000)});
  };
  const client=key=>createClient(origin,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},global:{fetch:localFetch}});
  return {makeActorClient:()=>client(settings.ANON_KEY),setup:client(settings.SERVICE_ROLE_KEY),scheduler:attendanceScheduler(query)};
}

export async function exerciseNativeAttendance(localStack) {
  const {makeActorClient,setup,scheduler}=localStack;
  const people=new Map();
  async function person(role) {
    requireCheck(['owner','member','outsider'].includes(role)&&!people.has(role),'Unexpected or duplicate role.');
    const email=`attendance-${role}-${randomUUID()}@example.invalid`;
    const password=`Aa1!${randomBytes(24).toString('hex')}`;
    const name=`Synthetic attendance ${role}`;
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
    const actor={api,id,sessionId,email,name};
    people.set(role,actor);
    return actor;
  }
  const owner=await person('owner');
  const worker=await person('member');
  const outsider=await person('outsider');
  requireCheck(new Set([...people.values()].map(p=>p.id)).size===3&&new Set([...people.values()].map(p=>p.sessionId)).size===3,'Independent actors required.');
  async function org(actor) {
    const id=uuid(checked(await actor.api.rpc('create_organization',{org_name:`Synthetic attendance ${randomUUID()}`}),'Native organization creation failed.'));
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
  const staff=checked(await owner.api.from('staffs').insert({organization_id:organizationId,name:'Synthetic member staff',positions:[],employment_type:'常勤',work_style:'専従',user_id:worker.id}).select('id,organization_id,user_id').single(),'Native staff enrollment failed.');
  requireCheck(uuid(staff.id)&&staff.organization_id===organizationId&&staff.user_id===worker.id,'Native staff linkage mismatch.');
  for(const [actor,foreignOrg] of [[outsider,organizationId],[worker,foreignId]]){
    const rows=checked(await actor.api.from('organizations').select('id').eq('id',foreignOrg),'Foreign scope read failed.');
    requireCheck(rows.length===0,'Foreign tenant must not disclose organization.');
  }
  const foreignStaff=checked(await outsider.api.from('staffs').select('id').eq('id',staff.id),'Foreign staff read failed.');
  requireCheck(foreignStaff.length===0,'Foreign tenant must not disclose staff.');
  const subject={p_org:organizationId,p_staff:staff.id};
  const daily='2026-11-05', first='2026-11-07', next='2026-11-08';
  const access=checked(await worker.api.rpc('read_attendance_access',subject),'Member access check failed.');
  requireCheck(access.own && access.staffId===staff.id && !access.attendance && !access.internal_approve
    && !access.payroll_read && !access.payroll_manage,'Membership must not grant additional authority.');
  const details=day=>({...subject,p_day:day,p_effect:'time'});
  async function state(day,expected,seconds) {
    const read=checked(await owner.api.rpc('read_attendance_recalculation',details(day)),'Recalculation read failed.');
    const value=read.periods[0];
    requireCheck(read.periods.length===1 && value.start===day && value.state===expected
      && value.workedSeconds===seconds && !Object.hasOwn(value,'pin'),'Unexpected recalculation result.');
    return value;
  }
  async function approve(start,end,startDay,endBefore) {
    const request={p_organization_id:organizationId,p_staff_id:staff.id,p_idempotency_key:randomUUID(),
      p_title:'Meeting',p_work_type:'meeting',p_start_at:start,p_end_at:end,p_work_hours:1,p_note:''};
    const work=checked(await owner.api.rpc('save_internal_work_idempotent',request),'Internal work save failed.');
    const replay=checked(await owner.api.rpc('save_internal_work_idempotent',request),'Internal work replay failed.');
    requireCheck(!work.replayed && replay.replayed && replay.id===work.id,'Save replay must reuse the original.');
    const records=checked(await owner.api.rpc('read_attendance_internal',
      {...subject,p_start:startDay,p_end:endBefore}),'Review inbox failed.');
    const original=records.find(row=>row.id===work.id);
    requireCheck(original?.review && original.status==='pending','Original must require ordinary review.');
    const review={...subject,p_record:work.id,p_request:randomUUID(),p_pin:original.pin,
      p_command:{verb:'approve',breaks:[]}};
    const denied=await worker.api.rpc('review_attendance_internal',review);
    requireCheck(denied.error?.code==='42501','Self view must not grant approval.');
    const applied=checked(await owner.api.rpc('review_attendance_internal',review),'Ordinary approval failed.');
    const again=checked(await owner.api.rpc('review_attendance_internal',review),'Approval replay failed.');
    requireCheck(applied.status==='applied' && again.status==='already' && applied.id===again.id,
      'Approval replay must reuse the original.');
  }
  const rerun={...details(first),p_request:randomUUID()};
  for(const actor of [worker,outsider]){
    const read=await actor.api.rpc('read_attendance_recalculation',details(first));
    const manage=await actor.api.rpc('rerun_attendance_calculation',rerun);
    requireCheck(read.error?.code==='42501' && manage.error?.code==='42501',
      'Unauthorized recalculation read or write.');
  }
  const own={p_org:organizationId,p_selected:staff.id,p_start:daily,p_end:'2026-11-09',p_as_employee:true};
  const denied=await outsider.api.rpc('read_attendance_work',own);
  requireCheck(denied.error?.code==='42501','Other office must not read employee details.');
  await scheduler.holdDispatch(()=>approve(daily+'T10:00:00+09:00',daily+'T11:00:00+09:00',daily,'2026-11-06'));
  await state(daily,'unrequested',null);
  scheduler.startDaily();
  try {
    await scheduler.observe(true);
    scheduler.pause();
    const restored=await state(daily,'current',3600);
    await approve(first+'T23:30:00+09:00',next+'T00:30:00+09:00',first,'2026-11-09');
    await state(first,'queued',null);
    await state(next,'queued',null);
    scheduler.startDelta();
    await scheduler.observe(false);
    scheduler.pause();
    requireCheck((await state(daily,'current',3600)).checkedAt===restored.checkedAt,
      'A different source must not touch the recovered day.');
    await state(first,'current',1800);
    await state(next,'current',1800);
    const view=checked(await worker.api.rpc('read_attendance_work',own),'Employee read failed.');
    const subjectView=view.staff[0];
    requireCheck(view.staff.length===1 && subjectView.id===staff.id && subjectView.mine
      && !subjectView.manage && !subjectView.review,'Employee projection leaked management access.');
    for(const [day,seconds] of [[daily,3600],[first,1800],[next,1800]]) {
      const fact=subjectView.days.find(value=>value.workDate===day);
      requireCheck(fact?.workedSeconds===seconds && fact.internalSeconds===seconds,
        'Employee result must match the recalculated original.');
    }
    const manual=checked(await owner.api.rpc('rerun_attendance_calculation',rerun),'Manual refresh failed.');
    const same=checked(await owner.api.rpc('rerun_attendance_calculation',rerun),'Manual replay failed.');
    requireCheck(manual.periods[0].workedSeconds===1800 && manual.periods[0].checkedAt===same.periods[0].checkedAt,
      'Manual replay must not repeat the calculation.');
  } finally {
    scheduler.stop();
  }
}

async function main(){
  await exerciseNativeAttendance(openAttendance(process.argv[2]));
  console.log('PASS native attendance: genuine login, enrollment, scope, approval, daily repair, delta, employee and manual rereads.');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])) main().catch(reportFixtureFailure);
