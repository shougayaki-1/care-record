-- An employer-authorized, single-use mandate. Neither user can choose the
-- other participant, change the source, or transfer a permit between cases.
create table private.attendance_v2_workflow_cases (
 ticket uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 employer_id uuid not null, worker_id uuid not null,
 actor_id uuid not null references auth.users(id), reviewer uuid not null references auth.users(id),
 reviewer_staff uuid not null, reviewer_assignment bigint not null, reviewer_proof jsonb not null, actor_proof jsonb not null,
 grant_version bigint not null, mode_version bigint not null, assignment_version bigint not null,
 authority_id uuid not null unique, source_version uuid not null unique,
 purpose text not null check(purpose in ('leave_effect','work_limit','visit_comparison','gross_lines')),
 effective_day date not null check(isfinite(effective_day)),
 expires_at timestamptz not null check(isfinite(expires_at)),
 check(actor_id<>reviewer and worker_id<>reviewer_staff and authority_id<>source_version),
 check(reviewer_proof->>'personId' is not null and actor_proof->>'personId' is not null
  and reviewer_proof->>'personId'<>actor_proof->>'personId')
);
create index attendance_v2_workflow_own on private.attendance_v2_workflow_cases(organization_id,actor_id,expires_at);
create index attendance_v2_workflow_review on private.attendance_v2_workflow_cases(organization_id,reviewer,expires_at);

create table private.attendance_v2_workflow_events (
 event_id uuid primary key default gen_random_uuid(),
 ticket uuid not null references private.attendance_v2_workflow_cases(ticket),
 actor_id uuid not null references auth.users(id),
 action text not null check(action in ('submit','approve','reject','cancel')),
 recorded_at timestamptz not null default clock_timestamp(), unique(ticket,action)
);
create unique index attendance_v2_workflow_decision on private.attendance_v2_workflow_events(ticket)
 where action in ('approve','reject');

create table private.attendance_v2_workflow_details (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 figures bigint[] not null check(cardinality(figures) between 1 and 16 and array_position(figures,null) is null and 0<=all(figures))
);
create table private.attendance_v2_workflow_revocations (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 recorded_at timestamptz not null default clock_timestamp()
);

create function private.attendance_v2_workflow_current(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); staff uuid; x record;
begin
 if c.expires_at<=t or auth.uid() is null or auth.uid() not in (c.actor_id,c.reviewer)
  or private.attendance_v2_privilege_session_at(t) is not true
  or not exists(select from public.profiles where id=auth.uid() and last_organization_id=c.organization_id and deleted_at is null)
  or exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
  or not exists(select from private.attendance_v2_workflow_details where ticket=c.ticket)
  or private.attendance_v2_ordinary_active_member(c.organization_id,c.reviewer,t) is not true
  or private.attendance_v2_ordinary_active_member(c.organization_id,c.actor_id,t) is not true
  or private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.reviewer_staff,c.reviewer,t,false) is distinct from c.reviewer_assignment
  or private.resolve_attendance_v2_identity_person_at(c.employer_id,c.reviewer_staff,c.reviewer,t) is distinct from c.reviewer_proof
  or private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,c.actor_id,t) is distinct from c.actor_proof
  then return false;end if;
 select s.id into strict staff from private.attendance_v2_self_read_grants g
  join public.staffs s on (s.organization_id,s.id,s.user_id)=(g.organization_id,g.staff_id,g.actor_id)
  join public.organization_members m on (m.id,m.organization_id,m.user_id)=(g.membership_id,g.organization_id,g.actor_id)
  join private.attendance_v2_office_controls o on o.organization_id=g.organization_id
  where (g.organization_id,g.actor_id,g.grant_version,o.state_version,o.mode)=(c.organization_id,c.actor_id,c.grant_version,c.mode_version,'formal')
   and g.revoked_at is null and s.deleted_at is null and s.archived_at is null;
 select * into strict x from private.attendance_v2_actual_source_person_day(c.organization_id,staff,c.actor_id,c.effective_day,t);
 return (x.employer_id,x.worker_id,(x.version_pins->>'assignment')::bigint)
   is not distinct from (c.employer_id,c.worker_id,c.assignment_version);
exception when no_data_found or too_many_rows then return false;
end$$;

-- Only trusted per-domain writers may handle approval. A missing domain
-- handler must not leave an approval without a corresponding source.
create table private.attendance_v2_workflow_applied (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 approval uuid not null unique references private.attendance_v2_workflow_events(event_id)
);
create function public.attendance_v2_workflow(p_org uuid,p_ticket uuid,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; phase text; own boolean; event uuid;
begin
 if p_action is null or p_action not in ('read','submit','approve','reject','cancel')
   or current_setting('transaction_isolation')<>'read committed'
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into c from private.attendance_v2_workflow_cases where ticket=p_ticket and organization_id=p_org
  and auth.uid() in (actor_id,reviewer) for update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o on o.organization_id=g.organization_id
  where g.organization_id=p_org and g.actor_id=c.actor_id for share of g,o;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id
  where m.organization_id=p_org and m.user_id in (c.reviewer,c.actor_id) order by m.user_id for share of m,u;
 if private.attendance_v2_workflow_current(c) is not true then return null;end if;
 own:=auth.uid()=c.actor_id;
 select coalesce(max(case action when 'cancel' then 4 when 'reject' then 3 when 'approve' then 2 else 1 end),0)::text
  into phase from private.attendance_v2_workflow_events where ticket=c.ticket;
 phase:=case phase when '4' then 'cancel' when '3' then 'reject' when '2' then 'approve' when '1' then 'submit'
  when '0' then case when c.purpose='gross_lines' then 'prepared' else 'draft' end end;
 if (phase='draft' and not own) or (own and c.purpose='gross_lines') then return null;end if;
 if p_action<>'read' then
  if not ((own and phase='draft' and p_action='submit')
   or (not own and phase in ('prepared','submit') and p_action in ('approve','reject'))
   or (not own and phase='approve' and p_action='cancel')) then return null;end if;
  insert into private.attendance_v2_workflow_events(ticket,actor_id,action)
   values(c.ticket,auth.uid(),p_action) returning event_id into event;
  if p_action='approve' and not exists(select from private.attendance_v2_workflow_applied where ticket=c.ticket and approval=event)
    then raise exception 'missing source';end if;
  if p_action='cancel' then
   insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis) values(c.source_version,event);
  end if;
  phase:=p_action;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.workflow.'||p_action,'attendance_v2_workflow_case',c.ticket::text,'success');
 if private.attendance_v2_workflow_current(c) is not true then raise exception using errcode='40001',message='authorization changed';end if;
 return jsonb_build_object('day',c.effective_day,'purpose',c.purpose,'phase',phase,'own',own,'figures',(select figures from private.attendance_v2_workflow_details where ticket=c.ticket));
end$$;

create function public.list_attendance_v2_workflow(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record; item jsonb; rows_json jsonb:='[]'::jsonb; deadline timestamptz:='infinity'::timestamptz;
begin
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 for r in select ticket,expires_at from private.attendance_v2_workflow_cases
  where organization_id=p_org and auth.uid() in (actor_id,reviewer) and expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_workflow_events e where e.ticket=attendance_v2_workflow_cases.ticket and e.action in ('reject','cancel'))
  order by ticket limit 20
 loop
  item:=public.attendance_v2_workflow(p_org,r.ticket,'read');
  if item is not null then
   rows_json:=rows_json||jsonb_build_array((item-'figures')||jsonb_build_object('ticket',r.ticket));
   deadline:=least(deadline,r.expires_at);
  end if;
 end loop;
 if deadline<=clock_timestamp() or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 return rows_json;
end$$;
revoke all on function private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases),
 public.attendance_v2_workflow(uuid,uuid,text),public.list_attendance_v2_workflow(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_workflow(uuid,uuid,text),public.list_attendance_v2_workflow(uuid) to authenticated;
alter table private.attendance_v2_workflow_cases enable row level security;
alter table private.attendance_v2_workflow_cases force row level security;
revoke all on private.attendance_v2_workflow_cases from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_cases before update or delete or truncate on private.attendance_v2_workflow_cases
 for each statement execute function private.attendance_v2_privilege_immutable();
alter table private.attendance_v2_workflow_events enable row level security;
alter table private.attendance_v2_workflow_events force row level security;
revoke all on private.attendance_v2_workflow_events from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_events before update or delete or truncate on private.attendance_v2_workflow_events
 for each statement execute function private.attendance_v2_privilege_immutable();
alter table private.attendance_v2_workflow_applied enable row level security;
alter table private.attendance_v2_workflow_applied force row level security;
revoke all on private.attendance_v2_workflow_applied from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_applied before update or delete or truncate on private.attendance_v2_workflow_applied
 for each statement execute function private.attendance_v2_privilege_immutable();
alter table private.attendance_v2_workflow_details enable row level security;
alter table private.attendance_v2_workflow_details force row level security;
revoke all on private.attendance_v2_workflow_details from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_details before update or delete or truncate on private.attendance_v2_workflow_details
 for each statement execute function private.attendance_v2_privilege_immutable();
alter table private.attendance_v2_workflow_revocations enable row level security;
alter table private.attendance_v2_workflow_revocations force row level security;
revoke all on private.attendance_v2_workflow_revocations from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_revocations before update or delete or truncate on private.attendance_v2_workflow_revocations
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_withdraw_workflow()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype;
begin
 select * into strict c from private.attendance_v2_workflow_cases where ticket=new.ticket for update;
 insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis)
  select source_version,gen_random_uuid() from private.attendance_v2_comparison_intakes
  where source_version=c.source_version on conflict do nothing;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(c.organization_id,auth.uid(),'attendance_v2.workflow.withdraw','attendance_v2_workflow_case',c.ticket::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_withdraw_workflow() from public,anon,authenticated,service_role,mcp_import;
create trigger withdraw_workflow after insert on private.attendance_v2_workflow_revocations
 for each row execute function private.attendance_v2_withdraw_workflow();
