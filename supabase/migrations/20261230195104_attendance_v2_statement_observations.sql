-- A37. A receipt from independent, previously checked materials is never
-- produced by publication. It handles no money, and carries no bank data.
create table private.attendance_v2_statement_observations(
 ticket uuid primary key references private.attendance_v2_pay_visibility(ticket),
 source_version uuid not null unique references private.attendance_v2_gross_lines_requests(source_version),
 disclosure_id uuid not null unique references private.attendance_v2_pay_visibility(disclosure_id),
 close_revision uuid not null, basis_id uuid not null unique, decision_id uuid not null unique,
 result text not null check(result in ('confirmed','pending')),
 observed_at timestamptz not null check(isfinite(observed_at)),
 recorded_at timestamptz not null default clock_timestamp() check(isfinite(recorded_at) and recorded_at>=observed_at),
 check(basis_id<>decision_id and basis_id not in(ticket,source_version,disclosure_id,close_revision)
  and decision_id not in(ticket,source_version,disclosure_id,close_revision))
);
alter table private.attendance_v2_statement_observations enable row level security;
alter table private.attendance_v2_statement_observations force row level security;
revoke all on private.attendance_v2_statement_observations from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_statement_observations before update or delete or truncate on private.attendance_v2_statement_observations
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_statement_observation_check()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
 perform 1 from private.attendance_v2_workflow_cases c
 join private.attendance_v2_pay_visibility v using(ticket)
 join private.attendance_v2_gross_lines_requests r using(source_version)
 where (c.ticket,c.source_version,c.purpose,v.close_revision,v.disclosure_id)
  =(new.ticket,new.source_version,'gross_lines',new.close_revision,new.disclosure_id)
 and r.close_revision=v.close_revision and r.rate_revision=v.rate_revision and c.expires_at>clock_timestamp()
 for update of c;
 if not found or new.recorded_at>clock_timestamp()
   or exists(select from private.attendance_v2_workflow_events where ticket=new.ticket)
   or exists(select from private.attendance_v2_workflow_evidence where ticket=new.ticket)
 then raise check_violation;end if;
 return new;
end $$;
create trigger check_statement_observation before insert on private.attendance_v2_statement_observations
 for each row execute function private.attendance_v2_statement_observation_check();

create function private.attendance_v2_bind_statement_observation()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare item private.attendance_v2_statement_observations%rowtype;
begin
 if not exists(select from private.attendance_v2_workflow_cases where ticket=new.ticket and purpose='gross_lines')
 then return new;end if;
 if new.evidence?'settlement' then raise check_violation;end if;
 select * into item from private.attendance_v2_statement_observations where ticket=new.ticket;
 if not found then return new;end if;
 if item.disclosure_id is distinct from new.disclosure_id or not exists(
   select from private.attendance_v2_workflow_cases c
   join private.attendance_v2_workflow_events b on b.ticket=c.ticket and b.action='approve' and b.actor_id=c.reviewer
   where c.ticket=new.ticket and c.purpose='gross_lines' and c.source_version=item.source_version
     and c.reviewer=auth.uid() and item.recorded_at<=b.recorded_at and c.actor_id<>auth.uid()
 ) then raise check_violation;end if;
 new.evidence:=new.evidence||jsonb_build_object('settlement',jsonb_build_object(
  'status',item.result,'day',to_char(item.observed_at at time zone 'Asia/Tokyo','YYYY-MM-DD')));
 return new;
end $$;
create trigger bind_statement_observation before insert on private.attendance_v2_workflow_evidence
 for each row execute function private.attendance_v2_bind_statement_observation();
revoke all on function private.attendance_v2_bind_statement_observation(),private.attendance_v2_statement_observation_check()
 from public,anon,authenticated,service_role,mcp_import;
