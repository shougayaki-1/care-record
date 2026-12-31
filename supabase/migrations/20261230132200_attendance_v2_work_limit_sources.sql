-- #300 Attested inputs only, not a payroll, shift or billing write.
create table private.attendance_v2_work_limit_sources (
 source_version uuid primary key references private.attendance_v2_comparison_intakes(source_version),
 actual_revision uuid not null, schedule_revision uuid not null, target_revision uuid not null,
 actual int8multirange not null, planned int8multirange not null,
 target_seconds bigint not null check(target_seconds between 1 and 2678400),
 threshold integer not null check(threshold between 1 and 100),
 check(actual <@ '{[0,2678400)}'::int8multirange and planned <@ '{[0,2678400)}'::int8multirange)
);
alter table private.attendance_v2_work_limit_sources enable row level security;
alter table private.attendance_v2_work_limit_sources force row level security;
revoke all on private.attendance_v2_work_limit_sources from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_work_limit_sources before update or delete or truncate on private.attendance_v2_work_limit_sources
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_project_work_limit()
returns trigger language plpgsql security invoker set search_path='' as $$
declare worked bigint; remaining bigint;
begin
 select coalesce(sum(upper(s)-lower(s)),0) into worked from unnest(new.actual) s;
 select coalesce(sum(upper(s)-lower(s)),0) into remaining from unnest(new.planned-new.actual) s;
 if (worked+remaining)*100<new.target_seconds*new.threshold then return new;end if;
 perform private.attendance_v2_release_projection(new.source_version,'work_limit',array[worked,remaining,worked+remaining,new.target_seconds,new.threshold]::bigint[]);
 return new;
end$$;
revoke all on function private.attendance_v2_project_work_limit() from public,anon,authenticated,service_role,mcp_import;
create trigger project_work_limit after insert on private.attendance_v2_work_limit_sources
 for each row execute function private.attendance_v2_project_work_limit();
