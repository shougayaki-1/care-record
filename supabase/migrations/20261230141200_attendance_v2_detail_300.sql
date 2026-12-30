-- The agreement period and its measured months are a separate expressly
-- releasable input. Missing months stay absent.
create table private.attendance_v2_limit_periods (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 target_revision uuid not null, policy_version integer not null check(policy_version>0),
 disclosure_id uuid not null unique, valid_from date not null, valid_until date not null,
 check(isfinite(valid_from) and isfinite(valid_until) and valid_from<valid_until)
);
alter table private.attendance_v2_limit_periods enable row level security;
alter table private.attendance_v2_limit_periods force row level security;
revoke all on private.attendance_v2_limit_periods from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_limit_periods before update or delete or truncate on private.attendance_v2_limit_periods
 for each statement execute function private.attendance_v2_privilege_immutable();

create table private.attendance_v2_limit_months (
 ticket uuid not null references private.attendance_v2_limit_periods(ticket),
 month_start date not null check(isfinite(month_start) and extract(day from month_start)=1),
 overtime integer not null check(overtime between 0 and 2678400),
 holiday integer not null check(holiday between 0 and 2678400),
 primary key(ticket,month_start)
);
alter table private.attendance_v2_limit_months enable row level security;
alter table private.attendance_v2_limit_months force row level security;
revoke all on private.attendance_v2_limit_months from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_limit_months before update or delete or truncate on private.attendance_v2_limit_months
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_release_limit_history()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; r private.attendance_v2_limit_periods%rowtype; first_day date;
begin
 select * into c from private.attendance_v2_workflow_cases where source_version=new.source_version;
 if not found then return new;end if;
 first_day:=date_trunc('month',c.effective_day::timestamp)::date;
 select * into r from private.attendance_v2_limit_periods where ticket=c.ticket and target_revision=new.target_revision
  and valid_from<=first_day and first_day+interval '1 month'<=valid_until;
 if not found then return new;end if;
 insert into private.attendance_v2_workflow_evidence
 select c.ticket,r.disclosure_id,jsonb_build_object('policy',r.policy_version,'months',
  coalesce(jsonb_agg(jsonb_build_object('month',to_char(month_start,'YYYY-MM'),'overtimeSeconds',overtime,
   'holidaySeconds',holiday) order by month_start desc),'[]'::jsonb))
 from private.attendance_v2_limit_months where ticket=c.ticket and month_start>=first_day-interval '5 months'
  and month_start<=first_day and month_start>=r.valid_from;
 return new;
end$$;
revoke all on function private.attendance_v2_release_limit_history() from public,anon,authenticated,service_role,mcp_import;
create trigger release_limit_history after insert on private.attendance_v2_work_limit_sources
 for each row execute function private.attendance_v2_release_limit_history();
