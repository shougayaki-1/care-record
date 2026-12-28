begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_temp;
select no_plan();
create function pg_temp.x(n integer) returns uuid language sql immutable as $$
 select ('e5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into public.organizations(id,name) values(pg_temp.x(1),'Synthetic external result dependency');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.x(1),'formal');
create function pg_temp.p(effect_kind text,lo date,hi date,worker_id integer default 4)
returns jsonb language sql volatile as $$
 select private.attendance_v2_dependency_snapshot(pg_temp.x(1),pg_temp.x(2),pg_temp.x(3),pg_temp.x(worker_id),lo,hi,effect_kind)
$$;
-- Same input values before/after event, only actual dependency receipt differs.
create function pg_temp.verification_pin() returns text language sql volatile as $$
 select private.attendance_v2_month_close_hash(jsonb_build_array(
 pg_temp.p('time','2026-11-29','2027-01-03')->'pin',pg_temp.p('payroll','2026-12-01','2027-01-01')->'pin'))
$$;
select set_config('qa.external_dep_before',pg_temp.verification_pin(),true);
select private.attendance_v2_capture_dependency_change('actual','external-dep-neighbor',pg_temp.x(1),pg_temp.x(2),pg_temp.x(3),pg_temp.x(5),'2026-12-14','2026-12-15','time');
select is(pg_temp.verification_pin(),current_setting('qa.external_dep_before'),'unrelated worker event leaves external canonical dependency pin unchanged');
select private.attendance_v2_capture_dependency_change('payroll-value','external-dep-later',pg_temp.x(1),pg_temp.x(2),pg_temp.x(3),pg_temp.x(4),'2027-01-01','2027-02-01','payroll');
select is(pg_temp.verification_pin(),current_setting('qa.external_dep_before'),'outside salary period payroll-only event does not affect adjacent time window');
select private.attendance_v2_capture_dependency_change('actual','external-dep-carry-in',pg_temp.x(1),pg_temp.x(2),pg_temp.x(3),pg_temp.x(4),'2026-11-30','2026-12-01','time');
select isnt(pg_temp.verification_pin(),current_setting('qa.external_dep_before'),'carry-in time event invalidates same arithmetic external reviewed snapshot');
select set_config('qa.external_dep_before',pg_temp.verification_pin(),true);
select private.attendance_v2_capture_dependency_change('payroll-value','external-dep-payroll',pg_temp.x(1),pg_temp.x(2),pg_temp.x(3),pg_temp.x(4),'2026-12-01','2027-01-01','payroll');
select isnt(pg_temp.verification_pin(),current_setting('qa.external_dep_before'),'same value payroll event invalidates canonical reviewed snapshot');
select * from finish();
rollback;
