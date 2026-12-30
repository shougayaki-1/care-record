-- #301 / #306. Separately approved straight-hour estimate for an employee's
-- Web disclosure. Intervals are complete payable seconds from period_start
-- (JST), not presence, legal time, the overtime rate, or inferred shift pay.
create table private.attendance_v2_hourly_outlooks(
 ticket uuid primary key references private.attendance_v2_pay_visibility(ticket),
 source_version uuid not null unique references private.attendance_v2_gross_lines_requests(source_version),
 disclosure_id uuid not null unique references private.attendance_v2_pay_visibility(disclosure_id),
 organization_id uuid not null, employer_id uuid not null, worker_id uuid not null, assignment_version bigint not null,
 close_revision uuid not null, rate_revision uuid not null,
 basis_id uuid not null unique, activation_id uuid not null references private.attendance_v2_own_payroll_visibility(basis_id),
 actual_revision uuid not null, schedule_revision uuid not null, hourly_revision uuid not null, allowance_revision uuid not null,
 period_start date not null, period_end date not null, as_of date not null,
 cutoff_second integer not null check(cutoff_second between 0 and 86399),
 actual int8multirange not null, planned int8multirange not null,
 hourly_yen integer not null check(hourly_yen between 1 and 1000000),
 allowance_yen bigint not null check(allowance_yen between 0 and 9007199254740991),
 recorded_at timestamptz not null default clock_timestamp() check(isfinite(recorded_at)),
 check(isfinite(period_start) and isfinite(period_end) and period_end>period_start and period_end-period_start<=31
   and as_of>=period_start and as_of<period_end),
 check(actual <@ int8multirange(int8range(0,(as_of-period_start)::bigint*86400+cutoff_second,'[)'))
   and planned <@ int8multirange(int8range(0,(period_end-period_start)::bigint*86400,'[)'))),
 check(basis_id<>activation_id and actual_revision<>schedule_revision and hourly_revision<>allowance_revision)
);
alter table private.attendance_v2_hourly_outlooks enable row level security;
alter table private.attendance_v2_hourly_outlooks force row level security;
revoke all on private.attendance_v2_hourly_outlooks from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_hourly_outlooks before update or delete or truncate on private.attendance_v2_hourly_outlooks
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_hourly_outlook_check()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
 perform 1 from private.attendance_v2_workflow_cases c
 join private.attendance_v2_pay_visibility v using(ticket)
 join private.attendance_v2_gross_lines_requests r using(source_version)
 where (c.ticket,c.source_version,c.purpose,v.disclosure_id,v.close_revision,v.rate_revision,
   c.organization_id,c.employer_id,c.worker_id,c.assignment_version,c.effective_day)
  =(new.ticket,new.source_version,'gross_lines',new.disclosure_id,new.close_revision,new.rate_revision,
    new.organization_id,new.employer_id,new.worker_id,new.assignment_version,new.as_of)
 and r.close_revision=v.close_revision and r.rate_revision=v.rate_revision and c.expires_at>clock_timestamp()
 for update of c;
 if not found or new.as_of::timestamp+new.cutoff_second*interval '1 second'>(clock_timestamp() at time zone 'Asia/Tokyo')
   or exists(select from private.attendance_v2_workflow_events where ticket=new.ticket)
   or exists(select from private.attendance_v2_workflow_evidence where ticket=new.ticket)
   or (select count(distinct id) from unnest(array[new.basis_id,new.activation_id,new.actual_revision,
    new.schedule_revision,new.hourly_revision,new.allowance_revision,new.ticket,new.source_version,new.disclosure_id,
    new.close_revision,new.rate_revision]) id)<>11
 then raise check_violation;end if;
 perform 1 from private.attendance_v2_office_controls where organization_id=new.organization_id for share;
 if not found or (select case when enabled then basis_id end from private.attendance_v2_own_payroll_visibility
    where organization_id=new.organization_id order by version desc limit 1) is distinct from new.activation_id
 then raise check_violation;end if;
 new.recorded_at:=clock_timestamp();
 return new;
end $$;
create trigger check_hourly_outlook before insert on private.attendance_v2_hourly_outlooks
 for each row execute function private.attendance_v2_hourly_outlook_check();

-- The immutable statement and estimate are released or withdrawn together.
-- Neither a general payroll privilege nor an MCP scope supplies this proof.
create function private.attendance_v2_bind_hourly_outlook()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare item private.attendance_v2_hourly_outlooks%rowtype; worked bigint; remaining bigint; future int8multirange;
begin
 if new.evidence ? 'outlook' then raise check_violation;end if;
 select * into item from private.attendance_v2_hourly_outlooks where ticket=new.ticket;
 if not found then return new;end if;
 if item.disclosure_id is distinct from new.disclosure_id or not exists(
   select from private.attendance_v2_workflow_cases c
   join private.attendance_v2_workflow_events b on b.ticket=c.ticket and b.action='approve' and b.actor_id=c.reviewer
   where c.ticket=new.ticket and c.purpose='gross_lines' and c.source_version=item.source_version
     and c.reviewer=auth.uid() and item.recorded_at<=b.recorded_at and c.actor_id<>auth.uid()
 ) then raise check_violation;end if;
 -- Stopping and restarting before approval also invalidates the old estimate.
 -- A missing authorization must not interrupt an independent statement.
 perform 1 from private.attendance_v2_office_controls where organization_id=item.organization_id for share;
 if not found or (select case when enabled then basis_id end from private.attendance_v2_own_payroll_visibility
    where organization_id=item.organization_id order by version desc limit 1) is distinct from item.activation_id
 then return new;end if;
 -- As in the work-limit projection, union before subtraction. Past unworked
 -- items also expire at the approved cut-off instant.
 future:=int8multirange(int8range((item.as_of-item.period_start)::bigint*86400+item.cutoff_second,
     (item.period_end-item.period_start)::bigint*86400,'[)'));
 select coalesce(sum(upper(i)-lower(i)),0) into worked from unnest(item.actual) i;
 select coalesce(sum(upper(i)-lower(i)),0) into remaining from unnest((item.planned-item.actual)*future) i;
 new.evidence:=new.evidence||jsonb_build_object('outlook',jsonb_build_object(
    'from',item.period_start,'through',item.period_end-1,'asOf',item.as_of,'second',item.cutoff_second,
    'worked',worked,'remaining',remaining,'hourly',item.hourly_yen,'allowance',item.allowance_yen));
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(item.organization_id,auth.uid(),'attendance_v2.outlook.publish','attendance_v2_workflow_case',new.ticket::text,'success');
 return new;
end $$;
create trigger bind_hourly_outlook before insert on private.attendance_v2_workflow_evidence
 for each row execute function private.attendance_v2_bind_hourly_outlook();
revoke all on function private.attendance_v2_bind_hourly_outlook(),private.attendance_v2_hourly_outlook_check()
 from public,anon,authenticated,service_role,mcp_import;
