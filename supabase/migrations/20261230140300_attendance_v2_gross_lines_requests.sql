-- #301 No client-supplied totals. The typed proposal and approved source
-- have the same column contract. Only the latter triggers publication.
create table private.attendance_v2_gross_lines_requests (
 like private.attendance_v2_gross_lines_sources including constraints,
 primary key(source_version),
 foreign key(source_version) references private.attendance_v2_workflow_cases(source_version)
);
alter table private.attendance_v2_gross_lines_requests enable row level security;
alter table private.attendance_v2_gross_lines_requests force row level security;
revoke all on private.attendance_v2_gross_lines_requests from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_gross_lines_requests before update or delete or truncate on private.attendance_v2_gross_lines_requests
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_prepare_gross_lines()
returns trigger language plpgsql security invoker set search_path='' as $$
declare target uuid;
begin
 select ticket into strict target from private.attendance_v2_workflow_cases
  where source_version=new.source_version and purpose='gross_lines';
 insert into private.attendance_v2_workflow_details values(target,array[new.base_yen,new.qualification_yen,cardinality(new.visits),new.visit_rate,new.overtime_seconds,new.hour_rate,cardinality(new.nights),new.night_rate,new.travel_yen]::bigint[]);
 return new;
end$$;
create trigger prepare_gross_lines after insert on private.attendance_v2_gross_lines_requests
 for each row execute function private.attendance_v2_prepare_gross_lines();

create function private.attendance_v2_approve_gross_lines()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype;
begin
 select * into strict c from private.attendance_v2_workflow_cases where ticket=new.ticket;
 if c.purpose<>'gross_lines' then return new;end if;
 if c.reviewer<>new.actor_id or c.reviewer is distinct from auth.uid()
  or private.attendance_v2_workflow_current(c) is not true then raise exception 'invalid review';end if;
 insert into private.attendance_v2_comparison_intakes(decision_id,organization_id,actor_id,employer_id,worker_id,
  assignment_version,mode_version,grant_version,purpose,source_version,effective_day,expires_at,approval_basis)
 values(c.ticket,c.organization_id,c.actor_id,c.employer_id,c.worker_id,c.assignment_version,c.mode_version,
  c.grant_version,c.purpose,c.source_version,c.effective_day,c.expires_at,new.event_id);
 insert into private.attendance_v2_gross_lines_sources
  select * from private.attendance_v2_gross_lines_requests where source_version=c.source_version;
 if not found then raise exception 'missing request';end if;
 insert into private.attendance_v2_workflow_applied values(c.ticket,new.event_id);
 return new;
end$$;
revoke all on function private.attendance_v2_prepare_gross_lines(),private.attendance_v2_approve_gross_lines()
 from public,anon,authenticated,service_role,mcp_import;
create trigger approve_gross_lines after insert on private.attendance_v2_workflow_events
 for each row when (new.action='approve') execute function private.attendance_v2_approve_gross_lines();
