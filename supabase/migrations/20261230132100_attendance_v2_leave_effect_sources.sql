-- #299 Attested inputs only, not a payroll, shift or billing write.
create table private.attendance_v2_leave_effect_sources (
 source_version uuid primary key references private.attendance_v2_comparison_intakes(source_version),
 application_id uuid not null unique, grant_revision uuid not null, schedule_revision uuid not null, payroll_revision uuid not null,
 prior_half_days integer not null check(prior_half_days>=2), worked integer not null check(worked=0),
 scheduled integer not null check(scheduled between 1 and 86400), paid integer not null check(paid between 0 and 86400)
);
alter table private.attendance_v2_leave_effect_sources enable row level security;
alter table private.attendance_v2_leave_effect_sources force row level security;
revoke all on private.attendance_v2_leave_effect_sources from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_leave_effect_sources before update or delete or truncate on private.attendance_v2_leave_effect_sources
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_project_leave_effect()
returns trigger language plpgsql security invoker set search_path='' as $$

begin

 perform private.attendance_v2_release_projection(new.source_version,'leave_effect',array[new.prior_half_days-2,new.worked,new.scheduled,new.paid]::bigint[]);
 return new;
end$$;
revoke all on function private.attendance_v2_project_leave_effect() from public,anon,authenticated,service_role,mcp_import;
create trigger project_leave_effect after insert on private.attendance_v2_leave_effect_sources
 for each row execute function private.attendance_v2_project_leave_effect();
create table private.attendance_v2_leave_postings (
 source_version uuid not null references private.attendance_v2_leave_effect_sources(source_version),
 destination text not null check(destination in ('balance','schedule','payroll')),
 reversal boolean not null, revision uuid not null, delta integer not null,
 primary key(source_version,destination,reversal)
);
alter table private.attendance_v2_leave_postings enable row level security;
alter table private.attendance_v2_leave_postings force row level security;
revoke all on private.attendance_v2_leave_postings from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_leave_postings before update or delete or truncate on private.attendance_v2_leave_postings
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_post_leave()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_table_name='attendance_v2_leave_effect_sources' then
  insert into private.attendance_v2_leave_postings values
   (new.source_version,'balance',false,new.grant_revision,-2),
   (new.source_version,'schedule',false,new.schedule_revision,new.scheduled),
   (new.source_version,'payroll',false,new.payroll_revision,new.paid);
 else
  insert into private.attendance_v2_leave_postings
   select source_version,destination,true,revision,-delta from private.attendance_v2_leave_postings
    where source_version=new.source_version and not reversal;
 end if;
 return new;
end$$;
revoke all on function private.attendance_v2_post_leave() from public,anon,authenticated,service_role,mcp_import;
create trigger post_leave after insert on private.attendance_v2_leave_effect_sources
 for each row execute function private.attendance_v2_post_leave();
create trigger reverse_leave after insert on private.attendance_v2_comparison_cancellations
 for each row execute function private.attendance_v2_post_leave();
