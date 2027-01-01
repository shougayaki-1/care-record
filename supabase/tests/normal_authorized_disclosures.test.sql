begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;
select no_plan();

-- A newly configured employer, with no previous mode, assignment service,
-- permission import, salary history or consent. Only synthetic data.
create function pg_temp.k(n int) returns uuid language sql as $$
 select ('28600000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.actor(n int) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',pg_temp.k(n),'role','authenticated',
   'session_id','normal-consent-'||n)::text,true)
$$;
grant execute on function pg_temp.k(int) to authenticated,mcp_import;
grant execute on function pg_temp.actor(int) to authenticated;
select pg_temp.k(10) as office,pg_temp.k(2) as holder,pg_temp.k(40) as client,pg_temp.k(41) as sid,
 (now() at time zone 'Asia/Tokyo')::date as today \gset
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
select pg_temp.k(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'disclosure-'||i||'@example.invalid','x',now(),now(),now() from generate_series(1,6) i;
insert into public.organizations(id,name) values(:'office','Fixture');
insert into public.organization_members(id,organization_id,user_id,role) values(pg_temp.k(11),:'office',pg_temp.k(1),'owner');
insert into public.organization_members(id,organization_id,user_id,role)
 select pg_temp.k(10+i),:'office',pg_temp.k(i),'member' from generate_series(2,6) i;
insert into public.profiles(id,name,last_organization_id)
 select pg_temp.k(i),'Fixture',:'office' from generate_series(1,6) i
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'consent-hash-'||i,'normal-consent-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(1,6) i;
insert into public.staffs(id,organization_id,user_id,name)
 select pg_temp.k(20+i),:'office',pg_temp.k(i),'Fixture' from generate_series(1,6) i;
select pg_temp.actor(1);
select public.set_attendance_office(:'office',0,true,false,true) as office_version \gset
select public.create_attendance_group(:'office','訪問') as team \gset
select public.set_attendance_staff(:'office',pg_temp.k(20+i),0,
 coalesce((select max(version) from private.attendance_account_bindings where staff_id=pg_temp.k(20+i)),0),
 '2025-12-31',null,case when i>=4 then :'team'::uuid end,false,false,false,false) from generate_series(1,6) i;
select private.attendance_disclosure_identity(:'office',pg_temp.k(1),pg_temp.k(21),:'today',:'office_version') as issuer,
 private.attendance_disclosure_identity(:'office',pg_temp.k(2),pg_temp.k(22),:'today',:'office_version') as subject,
 private.attendance_disclosure_identity(:'office',pg_temp.k(3),pg_temp.k(23),:'today',:'office_version') as reviewer \gset
select is(public.set_attendance_work_settings(:'office',gen_random_uuid(),public.read_attendance_work_settings(:'office')->>'pin',
  '{"kind":"rule","regime":"ordinary","effectiveFrom":"2025-01-01","weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status',
  'applied','ordinary office rule');
select public.record_attendance_event(:'office',pg_temp.k(i+20),'2025-12-31',gen_random_uuid(),
 public.read_attendance_work(:'office','2025-12-31','2026-01-01',false,pg_temp.k(i+20)::text)#>>'{staff,0,days,0,pin}',false,
 jsonb_build_object('verb','submit','kind','work','start',32400,'end',32400+(i-3)*3600,'reason','研修'))
 from generate_series(4,6) i;
select public.close_attendance_period(:'office',pg_temp.k(20+i),'2025-12-31','2026-01-01',
 public.read_attendance_work(:'office','2025-12-31','2026-01-01',false,pg_temp.k(i+20)::text)#>>'{staff,0,period,pin}',gen_random_uuid())
 from generate_series(4,6) i;
select is((select count(*) from private.attendance_period_closes where organization_id=:'office'),3::bigint,'three signed single-day closes');
insert into private.attendance_v2_total_releases(release_id,organization_id,office_id,group_id,period_start,
 minimum_people,bindings,results,office_version,policy_id,approval_id,expires_at)
 select pg_temp.k(n),:'office',:'office',:'team','2025-12-01',2,
   array_agg(e.version order by staff_id),array_agg(c.result_version order by staff_id),:'office_version',
   gen_random_uuid(),gen_random_uuid(),now()+interval '1 hour'
 from (values(50,4),(50,5),(51,4),(51,6),(52,4)) t(n,i)
 join private.attendance_staff_settings e on e.staff_id=pg_temp.k(i+20)
 join private.attendance_period_closes c using(staff_id,organization_id) group by n;
insert into private.attendance_v2_total_authorities(release_id,holder_id,membership_id,role_name,staff_id,account_version,
 authority_version,decision_id,channel,expires_at,issuer_id,holder_identity,issuer_identity)
 select pg_temp.k(n),:'holder',pg_temp.k(12),'member',pg_temp.k(22),(:'subject'::jsonb->>'binding')::bigint,
 (:'subject'::jsonb->>'access')::bigint,gen_random_uuid(),channel,now()+interval '1 hour',pg_temp.k(1),:'subject',:'issuer'
 from generate_series(50,52) n cross join unnest(array['mcp','web','api','job','cache','export']) channel;
select private.attendance_v2_prepare_total(grant_version,kind)
 from private.attendance_v2_total_authorities cross join unnest(array['cache','export']) kind where channel='job';
select is((select count(*) from private.attendance_v2_total_artifacts),4::bigint,'no job materialization below the privacy threshold');
select is((select count(*) from private.attendance_v2_aggregate_attempts),0::bigint,'preparation never consumes disclosure history');

insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
 values(:'client','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values(gen_random_uuid(),:'holder',:'client','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
 select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where client_id=:'client';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values(:'sid',:'holder',:'client',clock_timestamp());
select jsonb_build_object('sub',:'holder','role','mcp_import','exp',4102444800,
  'client_id',:'client','session_id',:'sid') as oauth_context \gset
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
 values(:'office',:'holder',pg_temp.k(12),pg_temp.k(22)) returning grant_version as self_grant \gset

-- The existing private records of independently assigned requests, reviewer
-- action and publication triggers. Neither a request nor employment alone
-- is authority for a connector disclosure.
insert into private.attendance_v2_workflow_cases(ticket,organization_id,employer_id,worker_id,actor_id,reviewer,reviewer_staff,
 reviewer_assignment,reviewer_proof,actor_proof,grant_version,assignment_version,authority_id,source_version,purpose,
 effective_day,expires_at,office_version)
 select pg_temp.k(n),:'office',:'office',pg_temp.k(22),:'holder',pg_temp.k(3),pg_temp.k(23),
 (:'reviewer'::jsonb->>'employment')::bigint,:'reviewer',:'subject',:'self_grant',
 (:'subject'::jsonb->>'employment')::bigint,gen_random_uuid(),pg_temp.k(n+10),kind,:'today',
 now()+interval '1 hour',:'office_version' from (values(60,'leave_effect'),(61,'work_limit')) t(n,kind);
insert into private.attendance_v2_leave_lots(ticket,grant_revision,disclosure_id,leave_kind,carried,granted,
 consumed,valid_from,expires)
 values(pg_temp.k(60),pg_temp.k(80),gen_random_uuid(),'statutory',0,20,4,:'today',:'today'::date+364);
insert into private.attendance_v2_leave_rules(ticket,basis_id,leave_type_id,policy_version,hire_date,
 attendance_basis,entitlement_basis,full_day,half_day,hourly,requested_half_days,native_sources)
 values(pg_temp.k(60),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'2025-12-31',
  gen_random_uuid(),gen_random_uuid(),true,true,false,3,false);
insert into private.attendance_v2_leave_effect_requests values
 (pg_temp.k(70),gen_random_uuid(),pg_temp.k(80),gen_random_uuid(),gen_random_uuid(),16,0,28800,28800);
insert into private.attendance_v2_limit_periods values
 (pg_temp.k(61),pg_temp.k(81),1,gen_random_uuid(),:'today'::date-40,:'today'::date+40);
insert into private.attendance_v2_limit_rules(ticket,basis_id,history_from,history_until,history_complete,annual_start)
 values(pg_temp.k(61),gen_random_uuid(),:'today'::date-40,:'today'::date+40,true,date_trunc('year',now())::date);
insert into private.attendance_v2_work_limit_requests values
 (pg_temp.k(71),gen_random_uuid(),gen_random_uuid(),pg_temp.k(81),'{[0,3600)}','{[0,7200)}',9000,80);
insert into private.attendance_v2_shift_alternatives
 select pg_temp.k(61),i,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),array[pg_temp.k(82)],
 array[pg_temp.k(case i when 1 then 83 else 82 end)],array[pg_temp.k(84)],array[pg_temp.k(84)],
 '{[4000,8000)}'::int8multirange,'{[5000,7000)}'::int8multirange,i<>2,now()+interval '1 hour'
 from generate_series(1,3) i;
select pg_temp.actor(2);
insert into private.attendance_v2_workflow_events(ticket,actor_id,action) select pg_temp.k(n),:'holder','submit'
 from generate_series(60,61) n;
select is((select count(*) from private.attendance_v2_published_comparisons),0::bigint,'no publication for an unapproved request');
select pg_temp.actor(3);
insert into private.attendance_v2_workflow_events(ticket,actor_id,action) select pg_temp.k(n),pg_temp.k(3),'approve'
 from generate_series(60,61) n;
select is((select count(*) from private.attendance_v2_published_comparisons where office_version=:'office_version'),
 2::bigint,'real approval applies the typed proposals without a legacy mode row');

-- Approved non-personal setting, signed direct read authority and a
-- reviewed proposed change. No payroll candidate and no configuration grant.
insert into private.attendance_v2_setting_versions(organization_id,axis,target_id,item_key,covered_from,covered_until,
 rule_version,context_version,value_kind,allowed_layers,expected_candidates,expected_priorities)
 values(:'office','workplace',:'office','base-hourly-yen',:'today',:'today'::date+1,gen_random_uuid(),gen_random_uuid(),
 'integer',array['workplace'],1,0) returning version as rate_version \gset
insert into private.attendance_v2_setting_entries(organization_id,axis,target_id,item_key,version,revision_id,
 layer,source_id,effective_from,effective_until,behavior,value_integer)
 values(:'office','workplace',:'office','base-hourly-yen',:'rate_version',gen_random_uuid(),'workplace',gen_random_uuid(),
 :'today',:'today'::date+1,'set',1200);
update private.attendance_v2_setting_versions set sealed=true where version=:'rate_version';
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,office_version)
 values(:'office','workplace',:'office','base-hourly-yen',:'rate_version',:'office_version') returning head_version as rate_head \gset
insert into private.attendance_v2_rate_documents(resource_id,organization_id,office_id,document_id,revision,clause,
 effective_on,effective_until,reviewed_text,sample_hours,expected_head,approved_by,approval_id,expires_at)
 values(pg_temp.k(62),:'office',:'office',gen_random_uuid(),'v3','art4',:'today',:'today'::date+1,
 '基本時給を1300円に改定する。',8,:'rate_head',pg_temp.k(3),gen_random_uuid(),now()+interval '1 hour');
insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
 values(:'office',:'holder',pg_temp.k(12),'workplace',:'office','base-hourly-yen') returning grant_version as rate_grant \gset
insert into private.attendance_v2_office_grant_cases(organization_id,office_id,employer_id,office_version,
 binding_version,issuer_actor_id,issuer_person_id,issuer_assignment_version,issuer_identity,
 reviewer_actor_id,reviewer_staff_id,reviewer_person_id,reviewer_identity,
 target_actor_id,target_staff_id,target_person_id,target_identity,action,permission,target_record_id,
 scope_from,scope_until,valid_from,valid_until,recorded_at,expires_at,reason)
 values(:'office',:'office',:'office',:'office_version',:'rate_grant',pg_temp.k(1),pg_temp.k(21),
  (:'issuer'::jsonb->>'employment')::bigint,:'issuer',pg_temp.k(3),pg_temp.k(23),pg_temp.k(23),:'reviewer',
  :'holder',pg_temp.k(22),pg_temp.k(22),:'subject','issue','read-office-settings',pg_temp.k(62),
  :'today',:'today'::date+10,:'today',:'today'::date+10,clock_timestamp(),now()+interval '20 minutes','Fixture')
  returning case_id as rate_case \gset
insert into private.attendance_v2_office_grant_sources(case_id,organization_id,independent_basis_id,document_ref,
 document_fingerprint,reviewer_person_id,admitted_at,expires_at)
 values(:'rate_case',:'office',gen_random_uuid(),gen_random_uuid(),repeat('a',64),pg_temp.k(23),
  clock_timestamp(),now()+interval '10 minutes');
insert into private.attendance_v2_office_grant_confirmations
 select case_id,source_id,version,pg_temp.k(3),reviewer_person_id,clock_timestamp()
 from private.attendance_v2_office_grant_sources where case_id=:'rate_case';

select pg_temp.actor(2);
set local role authenticated;
select is(public.attendance_connector_choices(:'office',null,'list'),'[]'::jsonb,'source approval is not connector consent');
select is(public.has_attendance_total_access(:'office'),true,'separate web authority makes the total finder available');
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),'mcp'),null::jsonb,'no web access to the MCP channel');
reset role;
insert into private.attendance_v2_mcp_permits(permit_id,organization_id,actor_id,membership_id,membership_role,
 client_id,session_id,consent_at,purpose,resource_id,office_version,grant_version,actor_consent_id,authority_id,approved_by,expires_at)
 select pg_temp.k(n+100),:'office',:'holder',pg_temp.k(12),'member',:'client',:'sid',c.granted_at,
 kind,pg_temp.k(n),:'office_version',g,gen_random_uuid(),gen_random_uuid(),pg_temp.k(1),now()+interval '1 hour'
 from (
   select n,'aggregate' kind,grant_version g from generate_series(50,52) n
    join private.attendance_v2_total_authorities on release_id=pg_temp.k(n) and channel='mcp'
   union all select 60,'leave-plan',:'self_grant'
   union all select 61,'shift-alternative',:'self_grant'
   union all select 62,'rate-proposal',:'rate_grant'
 ) t cross join auth.oauth_consents c where c.client_id=:'client';
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office','leave-plan',pg_temp.k(60)),null::jsonb,
 'a reviewed object with independent permission still requires personal confirmation');
set local role authenticated;
select pg_temp.actor(2);
select is(jsonb_array_length(public.attendance_connector_choices(:'office',null,'list')),6,'all applicable invitations are visible to recipient');
select is(public.attendance_connector_choices(:'office',pg_temp.k(n+100),'confirm'),'{"state":"confirmed"}'::jsonb,
 'personal confirmation for object '||n) from unnest(array[50,51,52,60,61,62]) n;
reset role;
select is((select count(*) from private.attendance_v2_aggregate_attempts),0::bigint,'no aggregate release during consent');
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office','aggregate',pg_temp.k(50)),
 '{"totalSeconds":10800}'::jsonb,'only total seconds for the signed, current group');
select is(public.read_mcp_attendance_review(:'office','aggregate',pg_temp.k(52)),null::jsonb,'minimum group size cannot be bypassed');
select is(public.read_mcp_attendance_review(:'office','leave-plan',pg_temp.k(60)),
 '{"remainingHalfDays":14,"requestedHalfDays":3,"feasible":true}'::jsonb,'only reviewed personal leave proposal');
select is(public.read_mcp_attendance_review(:'office','shift-alternative',pg_temp.k(61)),
 '{"candidateIndex":3,"proposalOnly":true}'::jsonb,'qualified, covered, available and within limits, never a shift mutation');
select is(public.read_mcp_attendance_review(:'office','rate-proposal',pg_temp.k(62)),
 jsonb_build_object('status','preview','clause','art4','documentRevision','v3','settingsVersion',:'rate_head'::bigint,
  'effectiveOn',:'today','currentYen',1200,'proposedYen',1300,'trialYen',10400),'reviewed rate only, no personal pay or write');
select is(public.read_mcp_attendance_review(:'office','leave-plan',pg_temp.k(61)),null::jsonb,'purpose must match the exact resource');
select is(public.read_mcp_attendance_review(pg_temp.k(99),'rate-proposal',pg_temp.k(62)),null::jsonb,'office must match');
select set_config('request.jwt.claims',jsonb_set(:'oauth_context'::jsonb,'{session_id}',to_jsonb(gen_random_uuid()))::text,true) as claims \gset
select is(public.read_mcp_attendance_review(:'office','aggregate',pg_temp.k(50)),null::jsonb,'another OAuth session cannot reuse permission');
set local role authenticated;
select pg_temp.actor(2);
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),channel),'{"totalSeconds":10800}'::jsonb,
 'same immutable result, independent authority for '||channel)
 from unnest(array['web','api','cache','export']) channel;
select is(public.read_attendance_group_total(:'office',pg_temp.k(51),channel),null::jsonb,
 'one-person change is rejected across channels on '||channel)
 from unnest(array['web','api','cache','export']) channel;
select pg_temp.actor(1);
select is(public.has_attendance_total_access(:'office'),false,'office owner has no implicit read authority');
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),'web'),null::jsonb,'salary and attendance rights are not total grants');
select is(public.attendance_connector_choices(:'office',pg_temp.k(162),'stop'),null::jsonb,'only the holder can stop personal consent');
reset role;
select ok((select count(*)=5 and bool_and(cardinality(people)=0) from private.attendance_v2_aggregate_attempts
 where not allowed),'rejected groups never log member identities');
select ok(not exists(select from private.attendance_v2_office_controls where organization_id=:'office'),
 'no legacy office mode was created');
select ok(not exists(select from private.attendance_v2_rate_applications),'MCP did not apply reviewed changes');

savepoint corrected;
select pg_temp.actor(1);
select is(public.record_attendance_event(:'office',pg_temp.k(24),'2025-12-31',gen_random_uuid(),
 public.read_attendance_work(:'office','2025-12-31','2026-01-01',false,pg_temp.k(24)::text)#>>'{staff,0,days,0,pin}',false,
 '{"verb":"submit","kind":"work","start":54000,"end":54900,"reason":"追加研修"}')->>'status','applied','source corrected');
set local role authenticated;
select pg_temp.actor(2);
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),channel),null::jsonb,
 'on correction, even prepared totals are unavailable on '||channel)
 from unnest(array['web','api','cache','export']) channel;
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office','aggregate',pg_temp.k(50)),null::jsonb,'source correction invalidates a prior release');
rollback to corrected;

savepoint permission_change;
select pg_temp.actor(1);
select public.set_attendance_permissions(:'office',pg_temp.k(12),0,jsonb_build_array(
 jsonb_build_object('permission','payroll_read','scope','staff','targetId',pg_temp.k(24))));
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office',kind,pg_temp.k(n)),null::jsonb,
 'a web rights change cannot extend or revive the old grant for '||kind)
 from (values(50,'aggregate'),(60,'leave-plan'),(61,'shift-alternative'),(62,'rate-proposal')) t(n,kind);
set local role authenticated;
select pg_temp.actor(2);
select is(public.has_attendance_total_access(:'office'),false,'a changed holder generation cannot discover total access');
rollback to permission_change;

savepoint change_group;
select pg_temp.actor(1);
select public.set_attendance_staff(:'office',pg_temp.k(24),e.version,e.binding_revision,
 '2025-12-31',null,null,false,false,false,false)
 from private.attendance_employments(:'office',pg_temp.k(24)) e;
set local role authenticated;
select pg_temp.actor(2);
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),'export'),null::jsonb,'changed group scope never exposes a former member');
rollback to change_group;

savepoint revoked;
update auth.oauth_consents set revoked_at=clock_timestamp() where client_id=:'client';
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office','aggregate',pg_temp.k(50)),null::jsonb,'OAuth withdrawal prevents disclosure immediately');
set local role authenticated;
select pg_temp.actor(2);
select is(public.attendance_connector_choices(:'office',null,'list')#>>'{0,stopOnly}','true','confirmed decisions remain available for withdrawal');
select is(public.attendance_connector_choices(:'office',pg_temp.k(160),'stop'),'{"state":"stopped"}'::jsonb,'personal withdrawal requires no live connector');
rollback to revoked;

savepoint office_suspended;
select pg_temp.actor(1);
select public.set_attendance_office(:'office',:'office_version',false,false,true) as disabled \gset
set local role authenticated;
select pg_temp.actor(2);
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),'web'),null::jsonb,'no web aggregate while office is suspended');
select is(public.attendance_connector_choices(:'office',null,'list')#>>'{0,stopOnly}','true','stopped office still permits withdrawal');
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office',kind,pg_temp.k(n)),null::jsonb,
 'office suspension prevents access to '||kind)
 from (values(50,'aggregate'),(60,'leave-plan'),(61,'shift-alternative'),(62,'rate-proposal')) t(n,kind);
set local role authenticated;
select pg_temp.actor(1);
select public.set_attendance_office(:'office',:'disabled',true,false,true);
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office',kind,pg_temp.k(n)),null::jsonb,
 'reenabling an office does not reactivate old '||kind)
 from (values(50,'aggregate'),(60,'leave-plan'),(61,'shift-alternative'),(62,'rate-proposal')) t(n,kind);
rollback to office_suspended;

savepoint undo_grant;
update private.attendance_v2_self_read_grants set revoked_at=clock_timestamp() where actor_id=:'holder';
update private.attendance_v2_setting_view_grants set revoked_at=clock_timestamp() where actor_id=:'holder';
insert into private.attendance_v2_total_stops(grant_version,basis_id)
 select grant_version,gen_random_uuid() from private.attendance_v2_total_authorities where channel in ('mcp','job');
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office',kind,pg_temp.k(n)),null::jsonb,
 'grant revocation takes effect for '||kind)
 from (values(50,'aggregate'),(60,'leave-plan'),(61,'shift-alternative'),(62,'rate-proposal')) t(n,kind);
set local role authenticated;
select pg_temp.actor(2);
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),'cache'),null::jsonb,'revoked cache producer');
select is(public.read_attendance_group_total(:'office',pg_temp.k(50),'web'),'{"totalSeconds":10800}'::jsonb,
 'job and connector stops leave an independent approved web total intact');
rollback to undo_grant;

savepoint source_withdrawn;
insert into private.attendance_v2_office_grant_source_withdrawals(source_id,withdrawn_at,basis_id)
 select source_id,clock_timestamp(),gen_random_uuid() from private.attendance_v2_office_grant_sources where case_id=:'rate_case';
insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis) values(pg_temp.k(70),gen_random_uuid());
insert into private.attendance_v2_workflow_revocations(ticket) values(pg_temp.k(61));
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office',kind,pg_temp.k(n)),null::jsonb,
 'withdrawn independent source blocks '||kind)
 from (values(60,'leave-plan'),(61,'shift-alternative'),(62,'rate-proposal')) t(n,kind);
rollback to source_withdrawn;
set local role authenticated;
select pg_temp.actor(2);
select is(public.attendance_connector_choices(:'office',pg_temp.k(161),'stop'),'{"state":"stopped"}'::jsonb,
 'stop one purpose without losing other permissions');
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select is(public.read_mcp_attendance_review(:'office','shift-alternative',pg_temp.k(61)),null::jsonb,'personal withdrawal blocks a subsequent read');
select is(public.read_mcp_attendance_review(:'office','leave-plan',pg_temp.k(60))->>'remainingHalfDays','14','a different permission survives');
reset role;
select ok(not exists(select from pg_proc f join pg_namespace n on n.oid=f.pronamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) role_name
 where n.nspname='private' and f.proname in ('attendance_disclosure_identity','attendance_comparison_current',
 'attendance_comparison_review','attendance_comparison_disclosure','attendance_rate_disclosure','attendance_v2_rate_preview',
 'attendance_v2_total_authority','attendance_signed_total_authority','attendance_v2_total_snapshot',
 'attendance_signed_total_snapshot','attendance_reserve_total','attendance_v2_publish_total','attendance_disclosure')
 and has_function_privilege(role_name,f.oid,'execute')),'private source and release functions are never runtime capabilities');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) role_name
 cross join unnest(array['attendance_v2_mcp_permits','attendance_v2_total_releases','attendance_v2_total_authorities',
  'attendance_v2_published_comparisons','attendance_v2_rate_documents','attendance_v2_office_grant_confirmations',
  'attendance_v2_workflow_cases']) table_name
 where has_table_privilege(role_name,'private.'||table_name,'INSERT,UPDATE,DELETE,TRUNCATE')),
 'neither the office role nor connector can mint independent permissions or publications');
select * from finish();
rollback;
