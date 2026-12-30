-- #299. Each rule is independently admitted for one assigned application.
-- Missing evidence never becomes an entitlement, a zero or an inferred limit.
create table private.attendance_v2_leave_rules(
 ticket uuid primary key references private.attendance_v2_leave_lots,
 basis_id uuid not null unique, leave_type_id uuid not null,
 policy_version uuid not null, hire_date date not null check(isfinite(hire_date)),
 attendance_basis uuid not null, entitlement_basis uuid not null, duty_basis uuid,
 required_half_days int check(required_half_days>=0), credited_half_days int check(credited_half_days>=0),
 full_day boolean, half_day boolean, hourly boolean, requested_half_days int not null check(requested_half_days>0),
 custom_mandate uuid unique, native_sources boolean not null,
 previous_ticket uuid unique references private.attendance_v2_leave_rules,
 recorded_at timestamptz not null default clock_timestamp(),
 check((required_half_days is null)=(credited_half_days is null) and (required_half_days is null)=(duty_basis is null)),
 check(previous_ticket is distinct from ticket)
);
create table private.attendance_v2_custom_leave_types(
 employer_id uuid not null, leave_type_id uuid not null, policy_version uuid not null,
 created_for uuid not null unique references private.attendance_v2_leave_rules,
 label text not null check(btrim(label)=label and length(label) between 1 and 48 and label !~ '[[:cntrl:]]'),
 actor_id uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(employer_id,leave_type_id,policy_version)
);
create table private.attendance_v2_leave_adoptions(
 source_version uuid primary key references private.attendance_v2_leave_effect_sources,
 schedule_version bigint not null references private.attendance_v2_schedule_versions,
 selection_id uuid not null references private.attendance_v2_payroll_source_selections,
 adopted_at timestamptz not null default clock_timestamp()
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_leave_rules','attendance_v2_custom_leave_types','attendance_v2_leave_adoptions'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('alter table private.%I force row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
   execute format('create trigger immutable_leave_policy before update or delete or truncate on private.%I for each statement
     execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

-- Exact current bindings. A full day's leave covers the entire confirmed
-- schedule once. No fictitious attendance and no edit of the original shift.
create function private.attendance_v2_leave_native_version(
 c private.attendance_v2_workflow_cases,s private.attendance_v2_leave_effect_sources
) returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_source_offers%rowtype; p private.attendance_v2_schedule_proposals%rowtype;
 v bigint; sh jsonb; pay jsonb; seconds bigint; employment bigint;
begin
 select * into o from private.attendance_v2_payroll_source_offers where offer_id=s.payroll_revision and mode_version=c.mode_version;
 select * into p from private.attendance_v2_schedule_proposals
 where (proposal_id,organization_id,employer_id,office_id,worker_id,work_date,mode_version)
  =(s.schedule_revision,c.organization_id,c.employer_id,o.office_id,c.worker_id,c.effective_day,c.mode_version);
 if p.proposal_id is null or s.worked<>0 or o.source_kind is distinct from 'internal' then return null;end if;
 select version into v from private.attendance_v2_schedule_versions where proposal_id=p.proposal_id;
 select employment_version into employment from private.attendance_v2_privilege_bindings
 where version=p.binding_version and assignment_version=c.assignment_version;
 if v is null or employment is null then return null;end if;
 sh:=private.resolve_attendance_v2_confirmed_schedule_range(c.organization_id,c.employer_id,o.office_id,c.worker_id,
   c.assignment_version,employment,c.effective_day,c.effective_day+1,c.mode_version,jsonb_build_array(jsonb_build_object('day',c.effective_day,'version',v)));
 if sh is null and auth.role()='mcp_import' and c.actor_id=auth.uid() and private.is_mcp_oauth_active() then
   -- A connector has no browser session. Re-read the same pinned schedule
   -- using the authorized worker mapping, without disclosing its intervals.
   select private.attendance_v2_complete_schedule_snapshot(c.organization_id,c.employer_id,o.office_id,c.worker_id,
     w.person_id,c.assignment_version,employment,a.legacy_staff_id,c.effective_day,c.effective_day+1,c.mode_version) into sh
   from private.attendance_v2_identity_revisions a join private.attendance_v2_identity_staff w
    on (w.employer_id,w.staff_id)=(a.employer_id,a.staff_id)
   where a.version=c.assignment_version and a.kind='assignment' and w.staff_id=c.worker_id and a.organization_id=c.organization_id;
   if sh->'versionPins' is distinct from jsonb_build_array(jsonb_build_object('day',c.effective_day,'version',v)) then return null;end if;
 elsif sh->>'status' is distinct from 'complete' then return null;end if;
 select sum((x->>'endSecond')::bigint-(x->>'startSecond')::bigint) into seconds
   from jsonb_array_elements(sh->'days'->0->'intervals') x;
 if seconds is distinct from s.scheduled::bigint then return null;end if;
 pay:=private.resolve_attendance_v2_payroll_contract_source(c.organization_id,c.employer_id,o.office_id,c.worker_id,
   o.binding_version,o.payroll_version,o.contract_id,c.effective_day,c.effective_day+1,o.offer_id);
 if pay->>'selectionId' is distinct from o.offer_id::text or pay->>'sourceKind' is distinct from 'internal' then return null;end if;
 return v;
end $$;

create function private.attendance_v2_leave_adopt()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; l private.attendance_v2_leave_lots%rowtype;
 r private.attendance_v2_leave_rules%rowtype; v bigint;
begin
 select * into c from private.attendance_v2_workflow_cases where source_version=new.source_version and purpose='leave_effect';
 select * into r from private.attendance_v2_leave_rules where ticket=c.ticket;
 if not found then return new;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 select * into strict l from private.attendance_v2_leave_lots where ticket=c.ticket;
 if r.full_day is not true or r.hire_date>l.valid_from or r.recorded_at>clock_timestamp()
  or (l.leave_kind='custom' and not exists(select from private.attendance_v2_custom_leave_types x
       where (x.employer_id,x.leave_type_id,x.policy_version)=(c.employer_id,r.leave_type_id,r.policy_version)))
  or (l.leave_kind='statutory' and r.custom_mandate is not null)
  or exists(select from private.attendance_v2_leave_effect_sources s
   join private.attendance_v2_workflow_cases a on a.source_version=s.source_version
   where (a.employer_id,a.worker_id,a.effective_day)=(c.employer_id,c.worker_id,c.effective_day)
   and a.ticket<>c.ticket and not exists(select from private.attendance_v2_comparison_cancellations z where z.source_version=s.source_version))
  or (r.previous_ticket is not null and not exists(select 1 from private.attendance_v2_workflow_cases a
      join private.attendance_v2_comparison_cancellations z on z.source_version=a.source_version
      where (a.ticket,a.employer_id,a.worker_id,a.organization_id,a.effective_day)
            =(r.previous_ticket,c.employer_id,c.worker_id,c.organization_id,c.effective_day)))
  then raise check_violation;end if;
 -- A grant revision is a single balance. Even concurrent applications
 -- for different dates cannot draw twice from the same prior snapshot.
 if exists(select from private.attendance_v2_leave_effect_sources y
    join private.attendance_v2_workflow_cases k on k.source_version=y.source_version
    where k.employer_id=c.employer_id and k.worker_id=c.worker_id and y.grant_revision=new.grant_revision
      and y.source_version<>new.source_version and not exists(
       select from private.attendance_v2_comparison_cancellations a where a.source_version=y.source_version))
   then raise check_violation;end if;
 if r.native_sources then
   v:=private.attendance_v2_leave_native_version(c,new);
   if v is null then raise check_violation;end if;
   insert into private.attendance_v2_leave_adoptions(source_version,schedule_version,selection_id)
    values(new.source_version,v,new.payroll_revision);
 end if;
 return new;
end $$;
create trigger check_leave_adoption after insert on private.attendance_v2_leave_effect_sources
 for each row execute function private.attendance_v2_leave_adopt();

-- The projection is recomputed from the three immutable postings and
-- reversals. It cannot increment any downstream counters on a read or retry.
create function private.attendance_v2_leave_plan(c private.attendance_v2_workflow_cases,p_asof date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_leave_rules%rowtype; l private.attendance_v2_leave_lots%rowtype;
 s private.attendance_v2_leave_effect_sources%rowtype; x text; b bigint; sched bigint; paid bigint;
 required_left integer; expired boolean; current_balance bigint; adopted boolean:=false; v bigint;
begin
 select * into r from private.attendance_v2_leave_rules where ticket=c.ticket;
 if not found or r.recorded_at>clock_timestamp() or p_asof is null or not isfinite(p_asof) then return null;end if;
 select * into l from private.attendance_v2_leave_lots where ticket=c.ticket;
 select * into s from private.attendance_v2_leave_effect_sources where source_version=c.source_version;
 if not found or l.grant_revision<>s.grant_revision or l.valid_from>p_asof or c.effective_day>p_asof or
    c.purpose<>'leave_effect' or r.full_day is not true or s.worked<>0 or
    not exists(select from private.attendance_v2_published_comparisons q where
      (q.decision_id,q.actor_id,q.organization_id,q.employer_id,q.worker_id,q.mode_version,q.grant_version,q.purpose)
       =(c.ticket,c.actor_id,c.organization_id,c.employer_id,c.worker_id,c.mode_version,c.grant_version,c.purpose)
      and q.recorded_at<=clock_timestamp() and q.expires_at>clock_timestamp()
      and not exists(select from private.attendance_v2_comparison_withdrawals w where w.decision_id=q.decision_id))
   or exists(select from private.attendance_v2_comparison_cancellations where source_version=s.source_version)
   or exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
 then return null;end if;
 select label into x from private.attendance_v2_custom_leave_types where
   (employer_id,leave_type_id,policy_version)=(c.employer_id,r.leave_type_id,r.policy_version);
 if l.leave_kind='custom' and x is null then return null;end if;
 select sum(delta) filter(where destination='balance'),sum(delta) filter(where destination='schedule'),
   sum(delta) filter(where destination='payroll') into b,sched,paid
 from private.attendance_v2_leave_postings where source_version=s.source_version;
 if (b,sched,paid) is distinct from (-2::bigint,s.scheduled::bigint,s.paid::bigint) then return null;end if;
 if r.native_sources then
  select a.schedule_version into v from private.attendance_v2_leave_adoptions a
   where (a.source_version,a.selection_id)=(s.source_version,s.payroll_revision);
  if v is null or v is distinct from private.attendance_v2_leave_native_version(c,s) then return null;end if;
  adopted:=true;
 end if;
 expired:=p_asof>=l.expires;
 current_balance:=case when expired then 0 else s.prior_half_days+b end;
 if l.obligation_due is not null and r.required_half_days is not null then
   required_left:=greatest(0,r.required_half_days-r.credited_half_days-case when c.effective_day<=l.obligation_due then 2 else 0 end);
 end if;
 return jsonb_build_object('label',case when l.leave_kind='custom' then x else '年次有給休暇' end,
   'remainingHalfDays',current_balance,'requestedHalfDays',r.requested_half_days,
   'feasible',not expired and current_balance>=r.requested_half_days and
      (r.requested_half_days%2=0 or r.half_day is true),
   'expired',expired,'requiredLeft',required_left,'due',l.obligation_due,
   'pastDue',case when required_left is not null then required_left>0 and p_asof>l.obligation_due end,
   'fullDay',r.full_day,'halfDay',r.half_day,'hourly',r.hourly,'native',adopted,
   'scheduledSeconds',sched,'paidSeconds',paid,'workedSeconds',s.worked);
end $$;

-- A custom type can be named by a specifically mandated reviewer only.
-- The browser cannot set the entitlement, unit, carry, obligation or expiry.
create function public.attendance_v2_leave_terms(p_org uuid,p_ticket uuid,p_action text,p_label text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; r private.attendance_v2_leave_rules%rowtype;
 l private.attendance_v2_leave_lots%rowtype; name text; eligible boolean; task jsonb; res jsonb;
begin
 if p_action is null or p_action not in ('read','name') then return null;end if;
 task:=public.attendance_v2_workflow(p_org,p_ticket,'read');
 if task->>'purpose' is distinct from 'leave_effect' or task->>'phase' in ('cancel','reject') then return null;end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=p_ticket;
 select * into r from private.attendance_v2_leave_rules where ticket=p_ticket;
 if not found or r.recorded_at>clock_timestamp() then return null;end if;
 select * into strict l from private.attendance_v2_leave_lots where ticket=p_ticket;
 select label into name from private.attendance_v2_custom_leave_types
  where (employer_id,leave_type_id,policy_version)=(c.employer_id,r.leave_type_id,r.policy_version);
 eligible:=l.leave_kind='custom' and name is null and r.custom_mandate is not null and c.reviewer=auth.uid() and task->>'phase'='submit';
 if p_action='name' then
   if eligible is not true or p_label is null or length(btrim(p_label)) not between 1 and 48 or p_label ~ '[[:cntrl:]]' then return null;end if;
   insert into private.attendance_v2_custom_leave_types values(c.employer_id,r.leave_type_id,r.policy_version,p_ticket,btrim(p_label),auth.uid(),clock_timestamp());
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
    values(p_org,auth.uid(),'attendance_v2.leave.create','attendance_v2_leave_type',r.leave_type_id::text,auth.jwt()->>'session_id','success');
   res:='{"status":"created"}'::jsonb;
 elsif task->>'phase'='approve' then
   res:=private.attendance_v2_leave_plan(c,(clock_timestamp() at time zone 'Asia/Tokyo')::date);
 else
   res:=jsonb_build_object('status','terms','canName',eligible,'label',case when l.leave_kind='custom' then name else '年次有給休暇' end,
     'fullDay',r.full_day,'halfDay',r.half_day,'hourly',r.hourly,'expires',l.expires,'due',l.obligation_due);
 end if;
 if private.attendance_v2_workflow_current(c) is not true then raise check_violation;end if;
 return res;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected or no_data_found then return null;
end $$;
revoke all on function private.attendance_v2_leave_native_version(private.attendance_v2_workflow_cases,private.attendance_v2_leave_effect_sources),
 private.attendance_v2_leave_adopt(),private.attendance_v2_leave_plan(private.attendance_v2_workflow_cases,date),
 public.attendance_v2_leave_terms(uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_leave_terms(uuid,uuid,text,text) to authenticated;

-- #299 Only the authorized #286 connector path may read the separately released personal plan.
create function private.attendance_v2_connector_leave(
 p_org uuid,p_actor uuid,p_resource uuid,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_published_comparisons%rowtype; staff uuid; person record; c private.attendance_v2_workflow_cases%rowtype; result jsonb;
begin
 if auth.role() is distinct from 'mcp_import' or p_actor is distinct from auth.uid()
   or private.is_mcp_oauth_active() is not true or current_setting('transaction_isolation')<>'read committed'
   then return null;end if;
 select * into r from private.attendance_v2_published_comparisons
 where (decision_id,organization_id,actor_id,mode_version,grant_version,purpose)=
  (p_resource,p_org,p_actor,p_mode,p_grant,'leave_effect')
  and cardinality(measures)=4 and recorded_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found or exists(select from private.attendance_v2_comparison_withdrawals where decision_id=r.decision_id)
  then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for share;
 if not found then return null;end if;
 select g.staff_id into staff from private.attendance_v2_self_read_grants g
 join private.attendance_v2_office_controls office on office.organization_id=g.organization_id
 join public.organization_members m on (m.id,m.organization_id,m.user_id)=(g.membership_id,g.organization_id,g.actor_id)
 join public.staffs s on (s.id,s.organization_id,s.user_id)=(g.staff_id,g.organization_id,g.actor_id)
 where (g.organization_id,g.actor_id,g.grant_version,office.state_version)=(p_org,p_actor,p_grant,p_mode)
   and g.revoked_at is null and office.mode='formal' and s.deleted_at is null and s.archived_at is null
 for share of g,office,m,s;
 if not found then return null;end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,staff,p_actor,r.effective_day,clock_timestamp());
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
  is distinct from (r.employer_id,r.worker_id,r.assignment_version) or r.expires_at<=clock_timestamp()
  then return null;end if;
 select * into c from private.attendance_v2_workflow_cases where ticket=p_resource
   and (organization_id,actor_id,employer_id,worker_id,grant_version,mode_version,purpose,assignment_version,source_version)
   =(p_org,p_actor,r.employer_id,r.worker_id,p_grant,p_mode,r.purpose,r.assignment_version,r.source_version)
   and expires_at>clock_timestamp();
 if not found or exists(select 1 from private.attendance_v2_workflow_revocations where ticket=c.ticket)
    or not private.attendance_v2_ordinary_active_member(p_org,p_actor,clock_timestamp())
    or private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,p_actor,clock_timestamp()) is distinct from c.actor_proof
   then return null;end if;
 result:=private.attendance_v2_leave_plan(c,(clock_timestamp() at time zone 'Asia/Tokyo')::date);
 if result is null then return null;end if;
 return jsonb_build_object('remainingHalfDays',result->'remainingHalfDays','requestedHalfDays',result->'requestedHalfDays',
   'feasible',result->'feasible');
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_connector_leave(uuid,uuid,uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
