-- A private intake decision ties one approved ledger version to one explicit
-- self-disclosure. No browser, service or MCP role may attest either input.
create table private.attendance_v2_comparison_intakes (
 decision_id uuid primary key,
 organization_id uuid not null references public.organizations(id),
 actor_id uuid not null references auth.users(id),
 employer_id uuid not null, worker_id uuid not null, assignment_version bigint not null,
 mode_version bigint not null, grant_version bigint not null,
 purpose text not null, source_version uuid not null unique,
 effective_day date not null check(isfinite(effective_day)),
 expires_at timestamptz not null check(isfinite(expires_at)),
 approval_basis uuid not null unique,
 check(approval_basis<>decision_id and approval_basis<>source_version and source_version<>decision_id)
);
create table private.attendance_v2_comparison_cancellations (
 source_version uuid primary key references private.attendance_v2_comparison_intakes(source_version),
 cancellation_basis uuid not null unique, recorded_at timestamptz not null default clock_timestamp()
);

create function private.attendance_v2_release_projection(p_version uuid,p_purpose text,p_measures bigint[])
returns void language plpgsql security invoker set search_path='' as $$
declare i private.attendance_v2_comparison_intakes%rowtype; person record; staff uuid;
begin
 select * into strict i from private.attendance_v2_comparison_intakes where source_version=p_version and purpose=p_purpose for update;
 if exists(select from private.attendance_v2_comparison_cancellations where source_version=p_version)
  or i.expires_at<=clock_timestamp() then raise exception 'inactive comparison';end if;
 select g.staff_id into strict staff from private.attendance_v2_self_read_grants g
 join private.attendance_v2_office_controls c using(organization_id)
 where (g.organization_id,g.actor_id,g.grant_version,c.state_version,c.mode)=
 (i.organization_id,i.actor_id,i.grant_version,i.mode_version,'formal') for share of g,c;
 select * into strict person from private.attendance_v2_actual_source_person_day(i.organization_id,staff,i.actor_id,i.effective_day,clock_timestamp());
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
   is distinct from (i.employer_id,i.worker_id,i.assignment_version) then raise exception 'invalid assignment';end if;
 insert into private.attendance_v2_published_comparisons(decision_id,organization_id,actor_id,employer_id,worker_id,
 assignment_version,mode_version,grant_version,purpose,source_version,effective_day,measures,expires_at)
 values(i.decision_id,i.organization_id,i.actor_id,i.employer_id,i.worker_id,i.assignment_version,i.mode_version,
 i.grant_version,i.purpose,i.source_version,i.effective_day,p_measures,i.expires_at);
end$$;
create function private.attendance_v2_cancel_projection()
returns trigger language plpgsql security invoker set search_path='' as $$
declare i private.attendance_v2_comparison_intakes%rowtype;
begin
 select * into strict i from private.attendance_v2_comparison_intakes where source_version=new.source_version for update;
 if new.cancellation_basis in (i.approval_basis,i.decision_id,i.source_version) then raise exception 'invalid cancellation';end if;
 insert into private.attendance_v2_comparison_withdrawals(decision_id)
 select decision_id from private.attendance_v2_published_comparisons
 where decision_id=i.decision_id and source_version=i.source_version on conflict do nothing;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(i.organization_id,auth.uid(),'attendance_v2.comparison.cancel','attendance_v2_comparison',i.decision_id::text,'success');
 return new;
end$$;
create trigger cancel_projection after insert on private.attendance_v2_comparison_cancellations
 for each row execute function private.attendance_v2_cancel_projection();
revoke all on function private.attendance_v2_release_projection(uuid,text,bigint[]),private.attendance_v2_cancel_projection()
 from public,anon,authenticated,service_role,mcp_import;
alter table private.attendance_v2_comparison_intakes enable row level security;
alter table private.attendance_v2_comparison_intakes force row level security;
revoke all on private.attendance_v2_comparison_intakes from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_comparison_intakes before update or delete or truncate on private.attendance_v2_comparison_intakes
 for each statement execute function private.attendance_v2_privilege_immutable();
alter table private.attendance_v2_comparison_cancellations enable row level security;
alter table private.attendance_v2_comparison_cancellations force row level security;
revoke all on private.attendance_v2_comparison_cancellations from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_comparison_cancellations before update or delete or truncate on private.attendance_v2_comparison_cancellations
 for each statement execute function private.attendance_v2_privilege_immutable();
