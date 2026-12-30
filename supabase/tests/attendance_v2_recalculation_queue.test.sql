-- #455. Metadata-only streams over the real #480 -> #54001 receipt bridge.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('45530000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.target(w int, e text default 'time') returns uuid language sql volatile as $$
 select private.attendance_v2_recalc_register(pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(w),
   'payroll-period','2028-02-01','2028-03-01','2028-01-30','2028-03-05',e)
$$;
insert into public.organizations(id,name) values(pg_temp.k(1),'Synthetic recalculation');
select is(pg_temp.target(61),null::uuid,'no stream when disabled');
insert into private.attendance_v2_office_controls(organization_id,mode,state_version)
 values(pg_temp.k(1),'comparison',1);
create temp table targets as select w,pg_temp.target(w) id from generate_series(61,70) w;
create function pg_temp.step(who int,op text,lease uuid default null,delay_ms integer default null)
 returns jsonb language sql volatile as $$
 select private.attendance_v2_recalc_step((select id from targets where w=who),op,lease,null,delay_ms)
$$;
select ok((select count(distinct id)=10 and bool_and(pg_temp.target(w)=id) from targets),
 'rebuilding the catalog after lost notification is idempotent');
select ok((select bool_and(pg_temp.step(w,'sweep')->>'status'='queued') from targets),
 'sweep discovers 10 missing first deliveries');
create temp table leases as select w,pg_temp.step(w,'claim',null,30000) j from targets;
select ok((select bool_and(j->>'status'='claimed') from leases),'claim one lease per target');
select is(pg_temp.step(61,'claim',null,30000)->>'status','running','second worker cannot claim an active lease');
select ok(not (pg_temp.step(61,'inspect') ?| array['basis','lease','worker','digest']),'inspection excludes private payloads');
select ok((select bool_and(pg_temp.step(w,'observed',(j->>'lease')::uuid)->>'status'='observed') from leases where w<>61),
 'nine unrelated observations complete');
select private.attendance_v2_capture_actual_change('manual-revision','455-batch-'||n,
 pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),'2028-01-30',1) from generate_series(1,50) n;
select is(pg_temp.step(61,'inspect')->>'status','stale','adjacent-week source has changed without any job delivery');
select is(pg_temp.step(61,'sweep')->>'status','running','sweep preserves the live lease after the first burst');
select is(pg_temp.step(61,'claim',null,30000)->>'status','running','receipt changes do not open a second execution slot');
select private.attendance_v2_capture_actual_change('manual-revision','455-newer',
 pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),'2028-02-12',1);
select is(pg_temp.step(61,'failed',pg_catalog.gen_random_uuid(),1)->>'status','stale','unrelated completion cannot release the slot');
select is(pg_temp.step(61,'claim',null,30000)->>'status','running','more receipts coalesce behind the same lease');
select is((select count(*)::int from private.attendance_v2_recalc_events e join targets t on t.id=e.target_id
 where t.w=61),2,'the original queue and running lease are the only events until acknowledgement');
select is(pg_temp.step(61,'observed',(select (j->>'lease')::uuid from leases where w=61))->>'status','stale',
 'old calculation cannot complete against a changed receipt set');
select ok((select bool_and(pg_temp.step(w,'sweep')->>'status'='observed') from targets where w<>61),
 'nine observations remain current');
select is(pg_temp.step(61,'sweep')->>'status','queued','only the latest basis is waiting after stale completion');
select is((select count(*)::int from private.attendance_v2_recalc_events where status='queued'),11,
 'no additional enqueue per receipt or duplicate sweep');
create temp table retry as select pg_temp.step(61,'claim',null,30000) j;
select is((select j->>'basis' from retry),
 (select private.attendance_v2_recalc_basis(x)->>'pin' from private.attendance_v2_recalc_targets x
   join targets t on t.id=x.target_id where t.w=61),'the new owner claims the latest complete snapshot');
select is(pg_temp.step(61,'failed',(select (j->>'lease')::uuid from retry),2)->>'status','failed','transient work failure persists');
select pg_sleep(0.005);
create temp table crashed as select pg_temp.step(61,'claim',null,2) j;
select is((select j->>'attempt' from crashed),'2','retry counts survive new consumers');
select pg_sleep(0.005);
select is(pg_temp.step(61,'observed',(select (j->>'lease')::uuid from crashed))->>'status','stale',
 'a dead consumer cannot complete on an expired lease');
create temp table recovered as select pg_temp.step(61,'claim',null,30000) j;
select is((select j->>'attempt' from recovered),'3','expired lease can be taken over');
select is(pg_temp.step(61,'observed',(select (j->>'lease')::uuid from recovered))->>'status','observed','final snapshot matches');
select is(pg_temp.step(61,'observed',(select (j->>'lease')::uuid from recovered))->>'status','stale','replay is not a fresh observation');
select ok((select count(*)=10 from private.attendance_v2_recalc_events where status='observed'),'no duplicate observations');

create temp table salary as select pg_temp.target(61,'payroll') id;
select is(private.attendance_v2_recalc_step((select id from salary),'sweep')->>'status','queued','separate salary scope');
select private.attendance_v2_capture_dependency_change('payroll-rate','455-next-rate',pg_temp.k(1),pg_temp.k(21),
 pg_temp.k(41),pg_temp.k(61),'2028-03-01','2028-03-02','payroll');
select is(private.attendance_v2_recalc_step((select id from salary),'inspect')->>'status','queued',
 'a rate in the adjacent time-only window has no effect');
select private.attendance_v2_capture_dependency_change('payroll-rate','455-new-rate',pg_temp.k(1),pg_temp.k(21),
 pg_temp.k(41),pg_temp.k(61),'2028-02-10','2028-02-11','payroll');
select is(private.attendance_v2_recalc_step((select id from salary),'inspect')->>'status','stale','rate affects salary');
select is(pg_temp.step(61,'inspect')->>'status','observed','rate leaves time intact');
create temp table stopped as select private.attendance_v2_recalc_step((select id from salary),'claim',null,null,30000) j;
update private.attendance_v2_office_controls set mode='normal-stop' where organization_id=pg_temp.k(1);
select is(pg_temp.step(61,'claim',null,30000)->>'status','unavailable','normal stop prevents delivery');
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.k(1);
select is(private.attendance_v2_recalc_step((select id from salary),'observed',
 (select (j->>'lease')::uuid from stopped))->>'status','unavailable','emergency stop blocks completion');
update private.attendance_v2_office_controls set mode='formal' where organization_id=pg_temp.k(1);
select is(private.attendance_v2_recalc_step((select id from salary),'observed',
 (select (j->>'lease')::uuid from stopped))->>'status','stale','old generation cannot be replayed after restart');
select is(pg_temp.step(61,'sweep')->>'status','queued','new generation reconciles prior work');
create temp table unresolved as select pg_temp.step(61,'claim',null,30000) j;
select is(pg_temp.step(61,'held',(select (j->>'lease')::uuid from unresolved))->>'status','held','incomplete input is not a transient failure');
select is(pg_temp.step(61,'claim',null,30000)->>'status','held','delivery alone does not clear missing evidence');
select is(pg_temp.step(61,'sweep')->>'status','queued','periodic sweep revisits coverage');
create temp table abandoned as select pg_temp.step(61,'claim',null,2) j;
select private.attendance_v2_capture_actual_change('manual-revision','455-after-abandon',
 pg_temp.k(1),pg_temp.k(21),pg_temp.k(41),pg_temp.k(61),'2028-02-13',1);
select pg_sleep(0.005);
create temp table reassigned as select pg_temp.step(61,'claim',null,30000) j;
select ok((select a.j->>'status'='claimed' and b.j->>'status'='claimed'
  and a.j->>'basis'<>b.j->>'basis' and b.j->>'attempt'='1' from abandoned a,reassigned b),
 'expiry unlocks a changed basis even if the original worker never returns');
select is(pg_temp.step(61,'observed',(select (j->>'lease')::uuid from abandoned))->>'status','stale',
 'a delayed acknowledgement cannot replace the new execution');
select is(pg_temp.step(61,'observed',(select (j->>'lease')::uuid from reassigned))->>'status','observed',
 'the replacement alone may complete');
select is(private.attendance_v2_recalc_sweep(pg_temp.k(1),null,10)->>'count','0','an empty catalog is not a fabricated seal');
select ok((select count(*)=2 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class
 where oid in ('private.attendance_v2_recalc_targets'::regclass,'private.attendance_v2_recalc_events'::regclass)),
 'both streams enforce RLS');
select ok(not exists (
 select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_recalc_dispatch(uuid,bigint,uuid,integer)','execute')
), 'internal dispatch has no application or import privileges');
create function pg_temp.dispatch(size int, generation bigint default null) returns jsonb language sql volatile as $$
 select private.attendance_v2_recalc_dispatch(organization_id,coalesce(generation,state_version),null,size)
 from private.attendance_v2_office_controls where organization_id=pg_temp.k(1)
$$;
select ok(pg_temp.dispatch(20) @> '{"status":"scanned","count":0,"after":null,"due":[]}',
 'metadata-only targets are not dispatchable as sealed cases');
select ok(pg_temp.dispatch(0)=pg_temp.dispatch(21) and pg_temp.dispatch(0)='{"status":"unavailable"}',
 'oversized and empty dispatch pages rejected');
select is(pg_temp.dispatch(1,1)->>'status','unavailable','cannot replay an earlier generation');
update private.attendance_v2_office_controls set mode='normal-stop' where organization_id=pg_temp.k(1);
select is(pg_temp.dispatch(1)->>'status','unavailable','normal stop blocks scanning');
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.k(1);
select is(pg_temp.dispatch(1)->>'status','unavailable','emergency stop blocks scanning');
select * from finish();
rollback;
