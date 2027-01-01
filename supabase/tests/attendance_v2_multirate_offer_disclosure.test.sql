begin;
select no_plan();
-- The real #402 provider proves current payroll + time authority. Exercise
-- exact tuple matching separately without inserting fake identity/grant rows.
create function pg_temp.offer_scope() returns private.attendance_v2_multirate_offers language sql as $$
 select jsonb_populate_record(null::private.attendance_v2_multirate_offers,'{"offer_id":"a0000000-0000-4000-8000-000000000001","close_case_id":"a0000000-0000-4000-8000-000000000002","employer_id":"a0000000-0000-4000-8000-000000000003","office_id":"a0000000-0000-4000-8000-000000000004","staff_id":"a0000000-0000-4000-8000-000000000005","contract_id":"a0000000-0000-4000-8000-000000000006","binding_version":7,"payroll_version":8,"period_from":"2027-01-01","period_until":"2027-02-01","close_version":9}')
$$;
create function pg_temp.view_scope() returns jsonb language sql as $$
 select '{"caseId":"a0000000-0000-4000-8000-000000000002","employerId":"a0000000-0000-4000-8000-000000000003","officeId":"a0000000-0000-4000-8000-000000000004","staffId":"a0000000-0000-4000-8000-000000000005","contractId":"a0000000-0000-4000-8000-000000000006","bindingVersion":7,"payrollVersion":8,"periodStart":"2027-01-01","periodEndExclusive":"2027-02-01","sealVersion":9}'::jsonb
$$;
select ok(private.attendance_v2_multirate_offer_scope_matches(pg_temp.offer_scope(),pg_temp.view_scope()),'exact current candidate context tuple matches');
select ok(not private.attendance_v2_multirate_offer_scope_matches(pg_temp.offer_scope(),null),'no view context cannot match');
select ok(not private.attendance_v2_multirate_offer_scope_matches(pg_temp.offer_scope(),pg_temp.view_scope()-key),'missing exact scope: '||key) from jsonb_object_keys(pg_temp.view_scope()) key;
select ok(not private.attendance_v2_multirate_offer_scope_matches(pg_temp.offer_scope(),jsonb_set(pg_temp.view_scope(),array[key],'"mismatch"')),'changed exact scope: '||key) from jsonb_object_keys(pg_temp.view_scope()) key;
select is(private.attendance_v2_multirate_offer_view_context(null,null),null::jsonb,'no null bypass');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) r where has_function_privilege(r,'private.attendance_v2_multirate_offer_view_context(uuid,uuid)','execute') or has_function_privilege(r,'private.attendance_v2_multirate_offer_scope_matches(private.attendance_v2_multirate_offers,jsonb)','execute')),'private view and tuple helpers unavailable to runtime roles');
select ok(not exists(select 1 from unnest(array['anon','service_role','mcp_import']) r where has_function_privilege(r,'public.read_attendance_v2_multirate_offer(uuid,uuid)','execute') or (pg_catalog.to_regprocedure('public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text)') is not null)),'public RPC still authenticated only');
-- Wrapper regression ONLY: replace the two native authorities inside this
-- rolled-back synthetic test, not their real tables or claims. No assertion
-- of actual actor enrollment, dual grants, SQL lock wait or positive write.
create temp table disclosure_fixture(action_ready boolean,view_ready boolean,lose_view boolean,reads integer,view_proof text,view_expiry timestamptz);
insert into disclosure_fixture values(true,false,false,0,'synthetic-view-one','2099-01-01T00:00:00Z');
create or replace function private.attendance_v2_multirate_stage(p_org uuid,p_offer uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select case when action_ready then '{"status":"ready","stage":"propose","actionId":"a0000000-0000-4000-8000-000000000010","expiresAt":"2099-03-01T00:00:00Z","basisPin":"original-fixture","candidate":{"exactGross":306150},"contractBaselines":[123]}'::jsonb else null end from pg_temp.disclosure_fixture
$$;
create or replace function private.attendance_v2_multirate_offer_view_context(p_org uuid,p_offer uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare fixture record;
begin
 update pg_temp.disclosure_fixture set reads=reads+1 returning * into fixture;
 if not fixture.view_ready or (fixture.lose_view and fixture.reads>1) then return null;end if;
 return jsonb_build_object('expiresAt',fixture.view_expiry,'proof',fixture.view_proof);
end $$;
select is(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012'),'{"status":"held"}'::jsonb,'action-only response has no monetary or action fields');
select throws_ok($retired$select public.confirm_attendance_v2_multirate_stage('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012','a0000000-0000-4000-8000-000000000010','propose',null)$retired$,'42883',null,'retired RPC unavailable · action-only propose held before proof');
update disclosure_fixture set action_ready=false,view_ready=true,reads=0;
select is(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012'),'{"status":"denied"}'::jsonb,'reader-only without assignment denied');
update disclosure_fixture set action_ready=true,view_ready=true,reads=0;
select is(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012')->'candidate'->'exactGross','306150'::jsonb,'both native authorities permit unchanged candidate response (wrapper fixture)');
select is((public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012')->>'expiresAt')::timestamptz,'2099-01-01T00:00:00Z'::timestamptz,'shorter independent read authority deadline governs display');
select isnt(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012')->>'basisPin','original-fixture','visible action pin commits to the separate authority context');
create temp table prior_view_pin as select public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012')->>'basisPin' as pin;
update disclosure_fixture set view_proof='synthetic-view-replaced',reads=0;
select isnt(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012')->>'basisPin',(select pin from prior_view_pin),'re-granted view changes public action pin even when the original sealed money is identical');
update disclosure_fixture set view_expiry='2000-01-01T00:00:00Z',reads=0;
select is(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012'),'{"status":"held"}'::jsonb,'past independent expiry with live offer returns no amount');
update disclosure_fixture set view_expiry='2099-01-01T00:00:00Z',lose_view=true,reads=0;
select is(public.read_attendance_v2_multirate_offer('a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012'),'{"status":"held"}'::jsonb,'view authority changes during read, no monetary response');
select * from finish();
rollback;
