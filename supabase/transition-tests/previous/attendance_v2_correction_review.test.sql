begin;
select plan(77);
create temporary table correction_fixture (name text primary key, value text) on commit drop;
grant select,insert,update on correction_fixture to authenticated;

create function pg_temp.x(n integer) returns uuid language sql immutable as $$
  select ('62000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.actor(n integer) returns text language sql as $$
  select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.x(n),'role','authenticated',
    'session_id','synthetic-correction-'||n)::text,true)
$$;
create function pg_temp.set_read(p_name text,p_kind text,p_case integer default 30) returns void language sql as $$
  insert into correction_fixture values(p_name, public.read_attendance_v2_correction(pg_temp.x(p_case),p_kind)::text)
  on conflict(name) do update set value=excluded.value
$$;
create function pg_temp.val(p_name text) returns jsonb language sql stable as $$
  select value::jsonb from correction_fixture where name=p_name
$$;
create function pg_temp.apply(p_ctx text,p_request integer,p_action text,p_candidate integer default null,
  p_reason text default null,p_target integer default 30) returns jsonb language sql as $$
  select public.write_attendance_v2_correction(pg_temp.x(p_target),p_action,
    (j->>'expectedRevision')::bigint,(j->>'modeVersion')::bigint,(j->>'controlVersion')::bigint,
    (j->>'assignmentVersion')::bigint,
    (j->>case p_action when 'approve' then 'approveGrantVersion'
        when 'remand' then 'remandGrantVersion' else 'grantVersion' end)::bigint,
    (j->>'viewGrantVersion')::bigint,pg_temp.x(p_request),pg_temp.x(p_candidate),p_reason)
  from (select pg_temp.val(p_ctx) j) b
$$;

-- The initialized schema revokes default PUBLIC function execution. These
-- helpers exist only in this session and in this rolled-back fixture; grant
-- exactly what the substituted authenticated fixture needs, not application ACLs.
grant execute on function pg_temp.x(integer) to authenticated;
grant execute on function pg_temp.actor(integer) to authenticated;
grant execute on function pg_temp.set_read(text,text,integer) to authenticated;
grant execute on function pg_temp.val(text) to authenticated;
grant execute on function pg_temp.apply(text,integer,text,integer,text,integer) to authenticated;

insert into auth.users (id,aud,role,email,created_at,updated_at) values
  (pg_temp.x(1),'authenticated','authenticated','synthetic-a@example.test',now(),now()),
  (pg_temp.x(2),'authenticated','authenticated','synthetic-b@example.test',now(),now()),
  (pg_temp.x(3),'authenticated','authenticated','synthetic-c@example.test',now(),now()),
  (pg_temp.x(4),'authenticated','authenticated','synthetic-d@example.test',now(),now());
insert into public.organizations(id,name) values
  (pg_temp.x(10),'synthetic correction workspace'),
  (pg_temp.x(16),'synthetic separate workspace');
insert into public.organization_members(id,organization_id,user_id,role) values
  (pg_temp.x(11),pg_temp.x(10),pg_temp.x(1),'member'),
  (pg_temp.x(12),pg_temp.x(10),pg_temp.x(2),'member'),
  (pg_temp.x(13),pg_temp.x(10),pg_temp.x(3),'owner'),
  (pg_temp.x(14),pg_temp.x(10),pg_temp.x(4),'member'),
  (pg_temp.x(15),pg_temp.x(16),pg_temp.x(1),'member');
insert into public.staffs(id,organization_id,user_id,name) values
  (pg_temp.x(20),pg_temp.x(10),pg_temp.x(1),'Synthetic Worker A'),
  (pg_temp.x(21),pg_temp.x(10),pg_temp.x(3),'Synthetic Worker C'),
  (pg_temp.x(22),pg_temp.x(16),pg_temp.x(1),'Synthetic Worker B in separate workspace');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select 'synthetic-hash-'||n,'synthetic-correction-'||n,pg_temp.x(n),now(),now()+interval '1 hour'
from generate_series(1,3) n;

insert into private.attendance_v2_office_controls(organization_id,mode) values
  (pg_temp.x(10),'formal'),(pg_temp.x(16),'formal');
insert into private.attendance_v2_correction_controls(organization_id) values(pg_temp.x(10)),(pg_temp.x(16));
-- Only the isolated fixture plays the role of the not-yet-integrated publisher.
insert into private.attendance_v2_correction_subject_bindings(organization_id,staff_id,subject_actor_id,publisher_revision,active)
values (pg_temp.x(10),pg_temp.x(20),pg_temp.x(1),pg_temp.x(45),true),
       (pg_temp.x(10),pg_temp.x(21),pg_temp.x(3),pg_temp.x(45),true),
       (pg_temp.x(16),pg_temp.x(22),pg_temp.x(1),pg_temp.x(45),true);
insert into private.attendance_v2_correction_cases(review_key,organization_id,staff_id,subject_actor_id,assignment_version,
  work_date,input_revision,rule_revision)
select pg_temp.x(t.k),b.organization_id,b.staff_id,b.subject_actor_id,b.state_version,'2026-12-20',pg_temp.x(40),pg_temp.x(41)
from (values (30,20),(31,21),(34,22)) t(k,s)
join private.attendance_v2_correction_subject_bindings b on b.staff_id=pg_temp.x(t.s);
insert into private.attendance_v2_correction_cases(review_key,organization_id,staff_id,subject_actor_id,assignment_version,
  work_date,input_revision,rule_revision)
values (pg_temp.x(29),pg_temp.x(10),pg_temp.x(20),pg_temp.x(1),90000001,'2026-12-18',pg_temp.x(40),pg_temp.x(41));
insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete) values
  (pg_temp.x(30),pg_temp.x(50),pg_temp.x(40),pg_temp.x(41),7200,true),
  (pg_temp.x(30),pg_temp.x(51),pg_temp.x(40),pg_temp.x(41),3600,true),
  (pg_temp.x(30),pg_temp.x(52),pg_temp.x(40),pg_temp.x(41),3000,false),
  (pg_temp.x(30),pg_temp.x(53),pg_temp.x(40),pg_temp.x(41),1800,true);
insert into private.attendance_v2_correction_grants(organization_id,actor_id,membership_id,staff_id,assignment_version,operation)
select pg_temp.x(10),pg_temp.x(a),pg_temp.x(m),pg_temp.x(20),b.state_version,op
from (values (1,11,'request-own-correction'),(1,11,'view-review'),(1,11,'approve'),(1,11,'remand'),
  (2,12,'view-review'),(2,12,'approve'),(2,12,'remand')) t(a,m,op)
cross join private.attendance_v2_correction_subject_bindings b where b.staff_id=pg_temp.x(20);

select ok(not has_function_privilege('anon','public.read_attendance_v2_correction(uuid,text)','execute'),'no anon review read');
select ok(not has_function_privilege('service_role','public.write_attendance_v2_correction(uuid,text,bigint,bigint,bigint,bigint,bigint,bigint,uuid,uuid,text)','execute'),'no service writer');
select ok(not has_table_privilege('authenticated','private.attendance_v2_correction_events','insert'),'event rows are not directly writable');
-- Resolve the exact schema, relation kind and runtime role from PostgreSQL catalogs.
-- A missing target must fail this assertion, not pass as a privilege denial.
select ok((
  select count(*) = 1
     and bool_and(not pg_catalog.has_table_privilege(runtime_role.oid, grants_table.oid, 'SELECT'))
  from pg_catalog.pg_class grants_table
  join pg_catalog.pg_namespace target_schema on target_schema.oid = grants_table.relnamespace
  cross join pg_catalog.pg_roles runtime_role
  where target_schema.nspname = 'private'
    and grants_table.relname = 'attendance_v2_correction_grants'
    and grants_table.relkind = 'r'
    and runtime_role.rolname = 'authenticated'
), 'grants are not directly visible');
select ok((
  select count(*) = 1
     and bool_and(not pg_catalog.has_function_privilege(runtime_role.oid, owner_state.oid, 'EXECUTE'))
  from pg_catalog.pg_proc owner_state
  join pg_catalog.pg_namespace target_schema on target_schema.oid = owner_state.pronamespace
  cross join pg_catalog.pg_roles runtime_role
  where target_schema.nspname = 'private'
    and owner_state.proname = 'attendance_v2_correction_owner_state'
    and owner_state.pronargs = 1
    and runtime_role.rolname = 'authenticated'
), 'owner status helper requires the constrained public reader');
select ok(not has_table_privilege('authenticated','private.attendance_v2_correction_subject_bindings','insert,update')
  and not has_table_privilege('service_role','private.attendance_v2_correction_subject_bindings','insert,update'),
  'no runtime writer can create or renew the assignment attestation');
set local role authenticated;
do $$begin perform pg_temp.actor(1); end$$;
select is(public.read_attendance_v2_correction(pg_temp.x(30),'own'), null::jsonb,'default OFF despite existing formal read mode and grant');
reset role;
update private.attendance_v2_correction_controls set enabled=true
where organization_id in (pg_temp.x(10),pg_temp.x(16));

set local role authenticated;
do $$begin perform pg_temp.actor(3); end$$;
select is(public.read_attendance_v2_correction(pg_temp.x(30),'review'),null::jsonb,'legacy owner is not review authorization');
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('owner0','own'); end$$;
select is(pg_temp.val('owner0')->>'kind','own','owner can obtain explicit request context');
select is(pg_temp.val('owner0')->>'applicationState','not-submitted','owner sees no application before submitting');
select is(public.read_attendance_v2_correction(pg_temp.x(29),'own'),null::jsonb,
  'formal V1 plus same active membership and grant cannot activate a case with no attested assignment binding');
select is(jsonb_array_length(pg_temp.val('owner0')->'candidates'),3,'owner selector presents only complete, exact prepared candidates');
select is(public.read_attendance_v2_correction(pg_temp.x(31),'own'),null::jsonb,'owner cannot obtain another target');
select is(public.read_attendance_v2_correction(pg_temp.x(34),'own'),null::jsonb,
  'even the same worker and active member at another office needs that office grant');
select is(pg_temp.apply('owner0',60,'request-own-correction',50,'A synthetic request')->>'status','confirmed','owner submits first exact candidate');
select is(pg_temp.apply('owner0',60,'request-own-correction',50,'A synthetic request')->>'status','confirmed','identical replay returns one receipt');
select is(pg_temp.apply('owner0',60,'request-own-correction',50,'Changed synthetic reason')->>'status','changed','same key different reason rejected');
select is(public.read_attendance_v2_correction(pg_temp.x(30),'review'),null::jsonb,'self review denied despite explicit test grants');
do $$begin perform pg_temp.set_read('owner_pending','own'); end$$;
select is(pg_temp.val('owner_pending')->>'applicationState','pending','same owner readback explicitly reports a pending request');
select is(jsonb_array_length(pg_temp.val('owner_pending')->'candidates'),0,'pending request has no replacement candidates on readback');
select ok(not (pg_temp.val('owner_pending') ?| array['reason','actorId','organizationId','approvedSeconds','candidateKey']),
  'owner readback does not reveal event identities, reasons or approved totals');
select is(pg_temp.apply('owner_pending',72,'request-own-correction',51,'Synthetic alternate choice')->>'status','changed',
  'a second valid candidate cannot replace a live request under the current case version');
reset role;
select is((select count(*) from private.attendance_v2_correction_events),1::bigint,'one application after replay');
select is((select count(*) from public.audit_events where resource_id=pg_temp.x(30)::text),1::bigint,'one unified audit after replay');
select ok((select reason is null and details='{}'::jsonb from public.audit_events where request_id=pg_temp.x(60)::text),'business reason not repeated in audit');

set local role authenticated;
do $$begin perform pg_temp.actor(2); perform pg_temp.set_read('review0','review'); end$$;
select is(pg_temp.val('review0')->>'proposedSeconds','7200','authorized reviewer reads exact active candidate');
select is(pg_temp.apply('review0',61,'approve',null,null,31),null::jsonb,'no cross-target approval');
select is(pg_temp.apply('review0',61,'approve')->>'status','confirmed','different authorized reviewer approves');
select is(pg_temp.apply('review0',61,'approve')->>'status','confirmed','approved replay confirms exact receipt alone');
reset role;
select is((select count(*) from public.audit_events where request_id=pg_temp.x(61)::text),1::bigint,'one approval audit');

set local role authenticated;
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('owner1','own'); end$$;
select is(pg_temp.val('owner1')->>'applicationState','approved','owner readback reports the actual review decision');
select is(jsonb_array_length(pg_temp.val('owner1')->'candidates'),2,'applied candidate is not offered for a repeat application');
select is(pg_temp.apply('owner1',69,'request-own-correction',50,'Synthetic repeat attempt')->>'status','changed',
  'already submitted candidate cannot get a second request even after approval');
select is(pg_temp.apply('owner1',62,'request-own-correction',51,'A synthetic decrease')->>'status','confirmed','second proposal does not replace approved value');
do $$begin perform pg_temp.actor(2); perform pg_temp.set_read('review1','review'); end$$;
select is(pg_temp.val('review1')->>'previousApprovedSeconds','7200','old approved value stays visible separately');
select is(pg_temp.val('review1')->>'proposedSeconds','3600','decrease is pending, not adopted');
select is(pg_temp.apply('review1',63,'remand',null,E'\t'),null::jsonb,'remand requires nonblank reason');
reset role;

-- Block only this fixture request at audit insertion; business event+head+key must roll back together.
create function pg_temp.reject_fixture_audit() returns trigger language plpgsql as $$
begin
  if new.request_id=pg_temp.x(64)::text then raise exception 'synthetic_audit_failure'; end if;
  return new;
end$$;
create trigger aaa_synthetic_correction_audit_failure before insert on public.audit_events
for each row execute function pg_temp.reject_fixture_audit();
set local role authenticated;
select throws_ok($$select pg_temp.apply('review1',64,'approve')$$,'P0001','synthetic_audit_failure','audit failure rolls back execution');
reset role;
select is((select count(*) from private.attendance_v2_correction_events where request_id=pg_temp.x(64)),0::bigint,'no event or reserved key persisted after audit failure');
set local role authenticated;
select is(pg_temp.apply('review1',63,'remand',null,'Synthetic review needed')->>'status','confirmed','remand remains possible against old pending case after rollback');
reset role;
select is((select c.worked_seconds from private.attendance_v2_correction_cases k
 join private.attendance_v2_correction_events e on (k.review_key,k.approval_event)=(e.review_key,e.event_key)
 join private.attendance_v2_correction_candidates c on (c.review_key,c.candidate_key)=(e.review_key,e.candidate_key)
 where k.review_key=pg_temp.x(30)),7200::bigint,'remand preserves prior approved version');

select throws_ok($$update private.attendance_v2_correction_events set reason='changed' where request_id=pg_temp.x(60)$$,
  '23514','attendance_v2_correction_evidence_immutable','event history cannot change');
select throws_ok($$update private.attendance_v2_correction_candidates set worked_seconds=1 where candidate_key=pg_temp.x(50)$$,
  '23514','attendance_v2_correction_evidence_immutable','approved candidate quantity cannot change');
set local role authenticated;
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('owner2','own'); end$$;
select is(pg_temp.val('owner2')->>'applicationState','returned','owner readback reports remand without altering prior approval');
select is(pg_temp.apply('owner2',65,'request-own-correction',52,'Synthetic incomplete evidence')->>'status','changed','even direct authenticated RPC will not accept incomplete owned evidence');
select is(pg_temp.apply('owner2',66,'request-own-correction',53,'Synthetic anchored request')->>'status','confirmed','complete selectable evidence is accepted');
select is(pg_temp.apply('owner2',66,'request-own-correction',53,'Synthetic anchored request')->>'status','confirmed','exact still-current request replay has one result');
reset role;
select is((select count(*) from public.audit_events where request_id=pg_temp.x(65)::text),0::bigint,'rejected incomplete request has no audit event');
-- Even a trusted same-value source re-assertion rotates case freshness and invalidates the saved receipt.
update private.attendance_v2_correction_cases set input_revision=input_revision where review_key=pg_temp.x(30);
set local role authenticated;
select is(pg_temp.apply('owner2',66,'request-own-correction',53,'Synthetic anchored request')->>'status','changed','case generation change defeats replay after same facts return');
do $$begin perform pg_temp.actor(2); perform pg_temp.set_read('review2','review'); end$$;
select is(pg_temp.val('review2')->>'evidence','complete','review sees explicitly complete evidence in the current case');
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('before_addition','own'); end$$;
reset role;
select throws_ok($$insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete)
  values (pg_temp.x(30),pg_temp.x(56),pg_temp.x(57),pg_temp.x(41),4000,true)$$,
  '23514','attendance_v2_correction_candidate_not_current','trusted producers also cannot publish a stale-source candidate');
insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete)
values (pg_temp.x(30),pg_temp.x(54),pg_temp.x(40),pg_temp.x(41),5400,true),
       (pg_temp.x(30),pg_temp.x(55),pg_temp.x(40),pg_temp.x(41),5400,true);
set local role authenticated;
do $$begin perform pg_temp.set_read('added_pending','own'); end$$;
select isnt(pg_temp.val('added_pending')->>'expectedRevision',pg_temp.val('before_addition')->>'expectedRevision','candidate arrival rotates the same case generation');
select is(pg_temp.val('added_pending')->>'applicationState','pending','candidate arrival does not resolve or replace the pending request');
select is(pg_temp.apply('before_addition',67,'request-own-correction',54,'Synthetic stale page')->>'status','changed','a page before candidate addition cannot submit');
do $$begin perform pg_temp.actor(2); end$$;
select is(pg_temp.apply('review2',70,'approve')->>'status','changed','candidate publisher invalidates a stale manager page too');
do $$begin perform pg_temp.set_read('review3','review'); end$$;
select is(pg_temp.apply('review3',73,'remand',null,'Synthetic follow-up review')->>'status','confirmed',
  'the explicit current review can return the active request');
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('ambiguous','own'); end$$;
select is(jsonb_array_length(pg_temp.val('ambiguous')->'candidates'),0,'identical display quantities do not offer an ambiguous owner choice after review');
select is(pg_temp.apply('ambiguous',68,'request-own-correction',54,'Synthetic ambiguous choice')->>'status','changed','direct writer rejects a current but indistinguishable candidate');
reset role;
insert into private.attendance_v2_correction_cases(review_key,organization_id,staff_id,subject_actor_id,assignment_version,
  work_date,input_revision,rule_revision)
select pg_temp.x(32),b.organization_id,b.staff_id,b.subject_actor_id,b.state_version,'2026-12-19',pg_temp.x(40),pg_temp.x(41)
from private.attendance_v2_correction_subject_bindings b where b.staff_id=pg_temp.x(20);
insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete)
select pg_temp.x(32),pg_temp.x(n),pg_temp.x(40),pg_temp.x(41),n*60,true from generate_series(100,120) n;
set local role authenticated;
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('capped','own',32); end$$;
select is(jsonb_array_length(pg_temp.val('capped')->'candidates'),0,'overlimit set is never shown as a partial selection');
select is(pg_temp.apply('capped',71,'request-own-correction',100,'Synthetic over-limit choice',32)->>'status','changed','direct writer refuses even a valid candidate from an over-limit set');
reset role;
-- The same still-authorized owner and reviewer on a different case, with a
-- real input head change. Do not treat a same-value freshness bump as this case.
insert into private.attendance_v2_correction_cases(review_key,organization_id,staff_id,subject_actor_id,assignment_version,
  work_date,input_revision,rule_revision)
select pg_temp.x(35),b.organization_id,b.staff_id,b.subject_actor_id,b.state_version,'2026-12-17',pg_temp.x(40),pg_temp.x(41)
from private.attendance_v2_correction_subject_bindings b where b.staff_id=pg_temp.x(20);
insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete)
values (pg_temp.x(35),pg_temp.x(150),pg_temp.x(40),pg_temp.x(41),3300,true);
set local role authenticated;
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('owner_before_source_change','own',35); end$$;
select is(pg_temp.apply('owner_before_source_change',74,'request-own-correction',150,'Synthetic prior-source request',35)->>'status',
  'confirmed','owner files against the original input source');
do $$begin perform pg_temp.actor(2); perform pg_temp.set_read('review_before_source_change','review',35); end$$;
reset role;
update private.attendance_v2_correction_cases set input_revision=pg_temp.x(58) where review_key=pg_temp.x(35);
insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete)
values (pg_temp.x(35),pg_temp.x(151),pg_temp.x(58),pg_temp.x(41),3900,true);
set local role authenticated;
do $$begin perform pg_temp.actor(2); perform pg_temp.set_read('review_after_source_change','review',35); end$$;
select is(pg_temp.val('review_after_source_change')->>'evidence','source-changed','review distinguishes a changed source from incomplete current evidence');
select ok(pg_temp.val('review_after_source_change')->'approveGrantVersion'='null'::jsonb
  and pg_temp.val('review_after_source_change')->'remandGrantVersion'='null'::jsonb,
  'review offers neither operation while the original source has changed');
-- Existing reviewer grants remain valid; the writer evaluates the source again
-- when asked with the latest case revision and the same scope.
insert into correction_fixture(name,value)
select 'review_after_change_current_context',
  (pg_temp.val('review_before_source_change') || pg_catalog.jsonb_build_object(
    'expectedRevision',pg_temp.val('review_after_source_change')->>'expectedRevision'))::text;
select is(pg_temp.apply('review_after_change_current_context',75,'approve',null,null,35)->>'status','changed',
  'current reviewer cannot approve a request based on superseded source');
select is(pg_temp.apply('review_after_change_current_context',76,'remand',null,'Synthetic current review',35)->>'status','changed',
  'current reviewer cannot remand as though the source were current');
do $$begin perform pg_temp.actor(1); perform pg_temp.set_read('owner_after_source_change','own',35); end$$;
select is(pg_temp.val('owner_after_source_change')->>'applicationState','pending','changing the source does not resolve the owner request');
select is(jsonb_array_length(pg_temp.val('owner_after_source_change')->'candidates'),0,
  'a genuine new-source candidate remains unavailable while the old request is pending');
reset role;
select is((select count(*) from private.attendance_v2_correction_events where review_key=pg_temp.x(35)),1::bigint,
  'source change leaves exactly the original application in immutable history');
select is((select count(*) from public.audit_events where resource_id=pg_temp.x(35)::text),1::bigint,
  'no second write or audit accompanies stale-source review');

update public.user_session_activity set revoked_at=now() where user_id=pg_temp.x(1);
set local role authenticated;
select is(public.read_attendance_v2_correction(pg_temp.x(30),'own'),null::jsonb,'revoked session cannot get owner context');
reset role;
update public.user_session_activity set revoked_at=null where user_id=pg_temp.x(1);
set local role authenticated;
do $$begin perform pg_temp.actor(2); end$$;
reset role;

update private.attendance_v2_correction_grants set revoked_at=now()
 where actor_id=pg_temp.x(2) and operation='view-review';
set local role authenticated;
select is(pg_temp.apply('review1',63,'remand',null,'Synthetic review needed'),null::jsonb,'revoked viewers cannot receive old successful receipt');
reset role;
-- Re-link away, un-enroll, then re-link the same user with a new attestation.
-- The V1 fields can return to their previous values; the approved published
-- assignment generation may not. A separate member with no other staff link
-- preserves the active-user uniqueness constraint. No actual publisher is installed.
update public.staffs set user_id=pg_temp.x(4) where id=pg_temp.x(20);
set local role authenticated;
do $$begin perform pg_temp.actor(1); end$$;
select is(public.read_attendance_v2_correction(pg_temp.x(30),'own'),null::jsonb,'stale published binding cannot override the live staff user');
reset role;
update private.attendance_v2_correction_subject_bindings set active=false where staff_id=pg_temp.x(20);
update public.staffs set user_id=pg_temp.x(1) where id=pg_temp.x(20);
update private.attendance_v2_correction_subject_bindings set active=true,publisher_revision=pg_temp.x(46) where staff_id=pg_temp.x(20);
set local role authenticated;
select is(public.read_attendance_v2_correction(pg_temp.x(30),'own'),null::jsonb,'same user after re-link cannot recover old case generation');
select is(pg_temp.apply('owner2',66,'request-own-correction',53,'Synthetic anchored request'),null::jsonb,'after re-link old owner receipt is no longer retrievable');
reset role;
insert into private.attendance_v2_correction_cases(review_key,organization_id,staff_id,subject_actor_id,assignment_version,
  work_date,input_revision,rule_revision)
select pg_temp.x(33),b.organization_id,b.staff_id,b.subject_actor_id,b.state_version,'2026-12-20',pg_temp.x(40),pg_temp.x(41)
from private.attendance_v2_correction_subject_bindings b where b.staff_id=pg_temp.x(20);
set local role authenticated;
select is(public.read_attendance_v2_correction(pg_temp.x(33),'own'),null::jsonb,'new assignment does not inherit old grant epoch');
reset role;
update private.attendance_v2_correction_grants g set assignment_version=b.state_version
from private.attendance_v2_correction_subject_bindings b where b.staff_id=pg_temp.x(20)
  and (g.organization_id,g.staff_id)=(b.organization_id,b.staff_id) and g.actor_id=pg_temp.x(1) and g.operation='request-own-correction';
set local role authenticated;
select is(public.read_attendance_v2_correction(pg_temp.x(33),'own')->>'kind','own','new case needs explicit grant for its exact assignment epoch');
reset role;
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.x(10);
set local role authenticated;
do $$begin perform pg_temp.actor(1); end$$;
select is(public.read_attendance_v2_correction(pg_temp.x(33),'own'),null::jsonb,'emergency stop denies owner correction context');
reset role;
set constraints all immediate;
select * from finish();
rollback;
