-- #291 / #510. Resolve a single independent reviewer. The employee can
-- request a review, never nominate the reviewer or combine two scopes.
-- A grant's authority is checked also when the holder is not the caller.
create function private.attendance_v2_review_issuer(g private.attendance_v2_privilege_events,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare issuer private.attendance_v2_privilege_events; responsible private.attendance_v2_privilege_events;
begin
 if (private.attendance_v2_privilege_current_event(g.version,p_at)).version is distinct from g.version
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,
      g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
 then return false;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if issuer.kind='responsible' then responsible:=issuer;
 elsif issuer.kind='delegation' and private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,
   issuer.holder_actor_id,issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,p_at)
 then responsible:=private.attendance_v2_privilege_current_event(issuer.basis_version,p_at);
 end if;
 if responsible.version is null and exists(select from private.attendance_v2_privilege_events
   where version=g.basis_version and kind='delegation') then
   select d.* into strict responsible from private.attendance_v2_privilege_events r
     cross join lateral private.attendance_v2_privilege_current_event(r.basis_version,p_at) d
     where r.ratifies_grant_version=g.version and r.kind='ratification'
     and (private.attendance_v2_privilege_current_event(r.version,p_at)).version=r.version;
 end if;
 return responsible.kind='responsible' and responsible.organization_id=g.organization_id and responsible.employer_id=g.employer_id
   and private.attendance_v2_ordinary_active_member(g.organization_id,responsible.holder_actor_id,p_at)
   and private.attendance_v2_privilege_actor_is_current(responsible.employer_id,responsible.holder_staff_id,
     responsible.holder_actor_id,responsible.holder_person_id,responsible.holder_account_version,
     responsible.holder_authority_version,responsible.holder_incident_version,p_at);
exception when no_data_found or too_many_rows then return false;
end$$;

create function private.attendance_v2_workflow_reviewer(c private.attendance_v2_workflow_cases,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a record; proof jsonb; assignment bigint; today date:=(p_at at time zone 'Asia/Tokyo')::date;
 scope_start date:=case when c.purpose='work_limit' then date_trunc('month',c.effective_day::timestamp)::date else c.effective_day end;
 scope_end date:=case when c.purpose='work_limit' then (scope_start+interval '1 month')::date else c.effective_day+1 end;
begin
 if c.purpose not in ('leave_effect','visit_comparison','work_limit') or c.effective_day is null
    or not exists(select from private.attendance_v2_office_controls where
      (organization_id,state_version,mode)=(c.organization_id,c.mode_version,'formal'))
    or exists(select from private.attendance_v2_identity_incident_state(c.employer_id,c.worker_id,
      scope_start,scope_end,p_at) where blocked)
 then return null;end if;
 select g.holder_actor_id reviewer,g.holder_staff_id staff,b.version binding,g.version approve_grant,v.version view_grant
 into strict a
 from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_privilege_events g on g.binding_version=b.version
 join private.attendance_v2_privilege_events v on v.binding_version=b.version
   and (v.holder_actor_id,v.holder_staff_id,v.holder_person_id,v.subject_person_id)
      =(g.holder_actor_id,g.holder_staff_id,g.holder_person_id,g.subject_person_id)
 where (b.organization_id,b.employer_id,b.staff_id,b.assignment_version,b.binding_kind)
   =(c.organization_id,c.employer_id,c.worker_id,c.assignment_version,'worker')
   and b.payroll_version is null and b.active
   and (g.organization_id,g.employer_id,g.mode_version,g.kind,g.operation,g.relation)
      =(c.organization_id,c.employer_id,c.mode_version,'grant','attendance-approve','other')
   and (v.organization_id,v.employer_id,v.mode_version,v.kind,v.operation,v.relation)
      =(c.organization_id,c.employer_id,c.mode_version,'grant','attendance-view-detail','other')
   and g.active and v.active and g.recorded_at<=p_at and v.recorded_at<=p_at
   and g.subject_person_id::text=c.actor_proof->>'personId' and g.holder_person_id<>g.subject_person_id
   and g.holder_actor_id<>c.actor_id and g.holder_staff_id<>c.worker_id
   and scope_start>=greatest(g.scope_from,v.scope_from,b.valid_from)
   and scope_end<=least(g.scope_until,v.scope_until,b.valid_until)
   and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
   and private.attendance_v2_ordinary_active_member(c.organization_id,g.holder_actor_id,p_at)
   and private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,g.holder_staff_id,g.holder_actor_id,p_at,false) is not null
   and private.attendance_v2_review_issuer(g,p_at) and private.attendance_v2_review_issuer(v,p_at);
 assignment:=private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,a.staff,a.reviewer,p_at,false);
 proof:=private.resolve_attendance_v2_identity_person_at(c.employer_id,a.staff,a.reviewer,p_at);
 if assignment is null or proof is null then return null;end if;
 -- The actual reviewer always passes the existing session-bound #510 check.
 if auth.uid()=a.reviewer and (
    private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,a.view_grant,
      a.binding,'attendance-view-detail','other',scope_start,scope_end,c.mode_version,today) is null
   or private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,a.approve_grant,
      a.binding,'attendance-approve','other',scope_start,scope_end,c.mode_version,today) is null)
 then return null;end if;
 return jsonb_build_object('reviewer',a.reviewer,'staff',a.staff,'assignment',assignment,'proof',proof,
   'viewGrant',a.view_grant,'approveGrant',a.approve_grant,'binding',a.binding);
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_review_issuer(private.attendance_v2_privilege_events,timestamptz),
 private.attendance_v2_workflow_reviewer(private.attendance_v2_workflow_cases,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;


-- Never change a signed instruction. The new ticket receives a new mandate,
-- its own submission event and a single predecessor. No past decision,
-- disclosure permit, exception or signature is inherited.
create table private.attendance_v2_workflow_reissues (
 previous_ticket uuid primary key references private.attendance_v2_workflow_cases,
 ticket uuid not null unique references private.attendance_v2_workflow_cases,
 previous_submission uuid not null unique references private.attendance_v2_workflow_events,
 organization_id uuid not null references public.organizations,
 actor_id uuid not null references auth.users,
 reason text not null check(reason in ('expired','reviewer')),
 view_grant bigint not null references private.attendance_v2_privilege_events,
 approve_grant bigint not null references private.attendance_v2_privilege_events,
 extension_id uuid references private.attendance_v2_extension_proposals,
 recorded_at timestamptz not null default clock_timestamp(),
 check(previous_ticket<>ticket and view_grant<>approve_grant)
);
alter table private.attendance_v2_workflow_reissues enable row level security;
alter table private.attendance_v2_workflow_reissues force row level security;
revoke all on private.attendance_v2_workflow_reissues from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_reissues before update or delete or truncate on private.attendance_v2_workflow_reissues
 for each statement execute function private.attendance_v2_privilege_immutable();

-- Preserve the extension reason through the chain, and its original
-- withdrawal/expiry. A proposal's own lifetime is never extended.
create function private.attendance_v2_review_extension_current(c private.attendance_v2_workflow_cases,p_id uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select p_id is null or exists(
   select from private.attendance_v2_published_comparisons p
   join private.attendance_v2_extension_review_queue q using(decision_id)
   join private.attendance_v2_visit_comparison_requests x on x.source_version=c.source_version
   where p.decision_id=p_id and p.expires_at>clock_timestamp() and p.purpose='visit_extension'
    and q.destination='ancillary' and p.measures=array[x.provided,x.ancillary]::bigint[]
    and (p.organization_id,p.actor_id,p.worker_id,p.employer_id,p.assignment_version,p.grant_version,p.mode_version,p.effective_day)
      =(c.organization_id,c.actor_id,c.worker_id,c.employer_id,c.assignment_version,c.grant_version,c.mode_version,c.effective_day)
    and not exists(select from private.attendance_v2_comparison_withdrawals where decision_id=p_id)
    for share of p)
$$;

alter function private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases)
 rename to attendance_v2_workflow_before_reissue;
create function private.attendance_v2_workflow_current(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_workflow_reissues; a jsonb; t timestamptz:=clock_timestamp();
begin
 select * into r from private.attendance_v2_workflow_reissues where ticket=c.ticket;
 if found and c.purpose<>'leave_effect' then
   a:=private.attendance_v2_workflow_reviewer(c,t);
   if (a->>'reviewer',a->>'staff',a->>'assignment',a->>'viewGrant',a->>'approveGrant') is distinct from
      (c.reviewer::text,c.reviewer_staff::text,c.reviewer_assignment::text,r.view_grant::text,r.approve_grant::text)
      or private.attendance_v2_review_extension_current(c,r.extension_id) is not true
   then return false;end if;
   -- Only the authorization date is daily. Re-resolve every other account,
   -- assignment and incident pin using the ordinary authorization function.
   c.actor_proof:=jsonb_set(c.actor_proof,'{authorizationDate}',to_jsonb((t at time zone 'Asia/Tokyo')::date));
   c.reviewer_proof:=jsonb_set(c.reviewer_proof,'{authorizationDate}',to_jsonb((t at time zone 'Asia/Tokyo')::date));
 end if;
 return private.attendance_v2_workflow_before_reissue(c);
end$$;

-- A comparison prepared by payroll is deliberately never visible to its
-- subject before publication. It needs a fresh independent release, not
-- the worker's own resubmission. New leave applications have their own
-- source validator, provided by #299. Historical lots are not transferable.
create function private.attendance_v2_reissue_plan(c private.attendance_v2_workflow_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); a jsonb; actor jsonb; submission uuid; extension uuid; why text;
begin
 if c.actor_id is distinct from auth.uid() or c.purpose='gross_lines'
   or exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
   or exists(select from private.attendance_v2_workflow_applied where ticket=c.ticket)
   or exists(select from private.attendance_v2_workflow_events where ticket=c.ticket and action<>'submit')
   or exists(select from private.attendance_v2_comparison_intakes where source_version=c.source_version)
   or private.attendance_v2_workflow_current(c) is true then return null;end if;
 select event_id into submission from private.attendance_v2_workflow_events
   where ticket=c.ticket and action='submit' and actor_id=c.actor_id;
 if not found then return null;end if;
 actor:=private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,c.actor_id,t);
 if actor is null or actor-'authorizationDate' is distinct from c.actor_proof-'authorizationDate'
   or private.attendance_v2_ordinary_active_member(c.organization_id,c.actor_id,t) is not true
   or not exists(select from private.attendance_v2_self_read_grants g
     where (g.organization_id,g.actor_id,g.grant_version)=(c.organization_id,c.actor_id,c.grant_version) and g.revoked_at is null)
 then return null;end if;
 a:=private.attendance_v2_workflow_reviewer(c,t);
 if a is null then return null;end if;
 why:=case when c.expires_at<=t then 'expired' else 'reviewer' end;
 if c.purpose='leave_effect' then
   if to_regprocedure('private.attendance_v2_leave_reissue_current(private.attendance_v2_workflow_cases)') is null
      or to_regprocedure('private.attendance_v2_reissue_leave_application(uuid,uuid)') is null then return null;end if;
   if private.attendance_v2_leave_reissue_current(c) is not true then return null;end if;
 else
   -- Receipts posted after expiry might not be linked to the old ticket.
   -- Never adopt an obsolete request across a native change.
   if exists(select from private.attendance_v2_actual_change_receipts x where
     (x.organization_id,x.employer_id,x.worker_id)=(c.organization_id,c.employer_id,c.worker_id)
     and x.captured_at>=c.expires_at and (
       (c.purpose='visit_comparison' and x.work_date=c.effective_day and x.source_kind in ('visit-declaration','visit-review'))
       or (c.purpose='work_limit' and date_trunc('month',x.work_date::timestamp)=date_trunc('month',c.effective_day::timestamp))))
   then return null;end if;
   if c.purpose='visit_comparison' then
     extension:=coalesce((select decision_id from private.attendance_v2_extension_links where ticket=c.ticket),
       (select extension_id from private.attendance_v2_workflow_reissues where ticket=c.ticket));
     if private.attendance_v2_review_extension_current(c,extension) is not true then return null;end if;
   end if;
   -- Check the existing source with the proposed current participants.
   -- Only this transient row changes. No action is taken on the old case.
   c.actor_proof:=actor;c.reviewer:=(a->>'reviewer')::uuid;c.reviewer_staff:=(a->>'staff')::uuid;
   c.reviewer_proof:=a->'proof';c.reviewer_assignment:=(a->>'assignment')::bigint;
   c.expires_at:=t+interval '7 days';
   if private.attendance_v2_workflow_before_reissue(c) is not true then return null;end if;
 end if;
 return a||jsonb_build_object('actor',actor,'reason',why,'submission',submission,'extension',extension);
end$$;


-- List only the submitter's own unresolved applications. No figures,
-- reviewer identity, grant numbers or hidden case counts go to the client.
create function public.list_attendance_v2_workflow_reissues(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a jsonb; queue jsonb:='[]'::jsonb;
begin
 if p_org is null or current_setting('transaction_isolation')<>'read committed' or
    private.attendance_v2_privilege_session_at(clock_timestamp()) is not true or
    not exists(select from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null)
 then return null;end if;
 for c in select w.* from private.attendance_v2_workflow_cases w
   join private.attendance_v2_workflow_events s on s.ticket=w.ticket and s.action='submit'
   where w.organization_id=p_org and w.actor_id=auth.uid() and w.purpose<>'gross_lines'
     and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=w.ticket)
     and not exists(select from private.attendance_v2_workflow_events e where e.ticket=w.ticket and e.action<>'submit')
   order by w.employer_id,w.ticket
 loop
   perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
   perform 1 from private.attendance_v2_workflow_cases where ticket=c.ticket for share;
   perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o using(organization_id)
     where g.organization_id=p_org and g.actor_id=c.actor_id for share of g,o;
   a:=private.attendance_v2_reissue_plan(c);
   if a is null then continue;end if;
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
    values(p_org,auth.uid(),'attendance_v2.workflow.reissue_read','attendance_v2_workflow_case',c.ticket::text,'success');
   queue:=queue||jsonb_build_array(jsonb_build_object('ticket',c.ticket,'day',c.effective_day,'purpose',c.purpose,'reason',a->>'reason'));
   exit when jsonb_array_length(queue)=20;
 end loop;
 if private.attendance_v2_manual_revision_browser(p_org) is not true then raise serialization_failure;end if;
 return queue;
exception when serialization_failure or deadlock_detected then return null;
end$$;

create function public.reissue_attendance_v2_workflow(p_org uuid,p_ticket uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a jsonb; successor uuid; source uuid:=gen_random_uuid();
begin
 if p_org is null or p_ticket is null or current_setting('transaction_isolation')<>'read committed'
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into c from private.attendance_v2_workflow_cases
   where ticket=p_ticket and organization_id=p_org and actor_id=auth.uid() and purpose<>'gross_lines';
 if not found then return null;end if;
 -- Native changes, privilege issuance and normal approval serialize on
 -- employer, then case. Refresh the candidate after waiting for these locks.
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_workflow_cases where ticket=p_ticket for update;
 perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o using(organization_id)
   join public.staffs st on (st.organization_id,st.id,st.user_id)=(g.organization_id,g.staff_id,g.actor_id)
   where g.organization_id=p_org and g.actor_id=c.actor_id and g.grant_version=c.grant_version
     and g.revoked_at is null and o.state_version=c.mode_version and o.mode='formal' for share of g,o,st;
 if not found or private.attendance_v2_manual_revision_browser(p_org) is not true then return null;end if;
 select ticket into successor from private.attendance_v2_workflow_reissues
   where previous_ticket=c.ticket and actor_id=auth.uid() and organization_id=p_org;
 if found then
   if public.attendance_v2_workflow(p_org,successor,'read') is null then return null;end if;
   return jsonb_build_object('ticket',successor);
 end if;
 a:=private.attendance_v2_reissue_plan(c);
 if a is null then return null;end if;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id
   join public.organizations o on o.id=m.organization_id
   where m.organization_id=p_org and m.user_id in (c.actor_id,(a->>'reviewer')::uuid)
   order by m.user_id for share of m,u,o;
 if private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,
      (a->>'staff')::uuid,(a->>'reviewer')::uuid,clock_timestamp(),true) is distinct from (a->>'assignment')::bigint
   or private.attendance_v2_reissue_plan(c) is distinct from a then return null;end if;
 insert into private.attendance_v2_workflow_cases(organization_id,employer_id,worker_id,actor_id,reviewer,reviewer_staff,
    reviewer_assignment,reviewer_proof,actor_proof,grant_version,mode_version,assignment_version,
    authority_id,source_version,purpose,effective_day,expires_at)
 values(p_org,c.employer_id,c.worker_id,c.actor_id,(a->>'reviewer')::uuid,(a->>'staff')::uuid,
   (a->>'assignment')::bigint,a->'proof',a->'actor',c.grant_version,c.mode_version,c.assignment_version,
   gen_random_uuid(),source,c.purpose,c.effective_day,
   case when c.purpose='leave_effect' then greatest(clock_timestamp(),c.effective_day::timestamp at time zone 'Asia/Tokyo')+interval '31 days'
        else clock_timestamp()+interval '7 days' end)
 returning ticket into successor;
 insert into private.attendance_v2_workflow_reissues
    (previous_ticket,ticket,previous_submission,organization_id,actor_id,reason,view_grant,approve_grant,extension_id)
 values(c.ticket,successor,(a->>'submission')::uuid,p_org,auth.uid(),a->>'reason',
   (a->>'viewGrant')::bigint,(a->>'approveGrant')::bigint,(a->>'extension')::uuid);
 insert into private.attendance_v2_workflow_revocations(ticket) values(c.ticket);
 -- Retain source revision IDs, never the old output/extra disclosure grants.
 case c.purpose
   when 'leave_effect' then
     if private.attendance_v2_reissue_leave_application(c.ticket,successor) is not true then raise check_violation;end if;
   when 'visit_comparison' then
     insert into private.attendance_v2_visit_comparison_requests
       select source,provision_revision,claim_revision,burden_confirmation,ancillary_revision,provided,billed,confirmed_burden,ancillary
       from private.attendance_v2_visit_comparison_requests where source_version=c.source_version;
   when 'work_limit' then
     insert into private.attendance_v2_work_limit_requests
       select source,actual_revision,schedule_revision,target_revision,actual,planned,target_seconds,threshold
       from private.attendance_v2_work_limit_requests where source_version=c.source_version;
   else raise check_violation;
 end case;
 if not exists(select from private.attendance_v2_workflow_details old_detail
       join private.attendance_v2_workflow_details new_detail on old_detail.figures=new_detail.figures
       where old_detail.ticket=c.ticket and new_detail.ticket=successor)
    or public.attendance_v2_workflow(p_org,successor,'submit')->>'phase' is distinct from 'submit'
 then raise check_violation;end if;
 perform private.create_notification((a->>'reviewer')::uuid,p_org,'attendance.pending',null,null,successor);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.workflow.reissue','attendance_v2_workflow_case',successor::text,auth.jwt()->>'session_id','success');
 if public.attendance_v2_workflow(p_org,successor,'read')->>'phase' is distinct from 'submit'
   or private.attendance_v2_manual_revision_browser(p_org) is not true then raise serialization_failure;end if;
 return jsonb_build_object('ticket',successor);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected or no_data_found or too_many_rows
 then return null;
end$$;
revoke all on function private.attendance_v2_review_extension_current(private.attendance_v2_workflow_cases,uuid),
 private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases),
 private.attendance_v2_workflow_before_reissue(private.attendance_v2_workflow_cases),
 private.attendance_v2_reissue_plan(private.attendance_v2_workflow_cases),
 public.list_attendance_v2_workflow_reissues(uuid),public.reissue_attendance_v2_workflow(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_workflow_reissues(uuid),
 public.reissue_attendance_v2_workflow(uuid,uuid) to authenticated;
