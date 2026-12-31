-- #291. A prior, independently issued, one-day instruction. No policy is
-- inferred from schedule, role, a V1 visit or the presence of a declaration.
-- A signed instruction is conditional on the exact *entire* interval vector.
create table private.attendance_v2_duty_orders(
 order_id uuid primary key, basis_id uuid not null unique,
 organization_id uuid not null, employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
 work_date date not null check(isfinite(work_date)), mode_version bigint not null, policy_version bigint not null
   references private.attendance_v2_ordinary_approval_policies,
 binding_version bigint not null references private.attendance_v2_privilege_bindings,
 selection_revision bigint not null, selection_head_version bigint not null,
 strategy text not null check(strategy in ('on-submit','exceptions','two-person','self-first')),
 approve_pin bigint not null references private.attendance_v2_privilege_events,
 view_pin bigint references private.attendance_v2_privilege_events,
 exception_pin bigint references private.attendance_v2_privilege_events,
 expected_intervals jsonb, recorded_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null check(isfinite(expires_at) and expires_at>recorded_at),
 unique(organization_id,employer_id,worker_id,work_date,mode_version),
 check(case when strategy='self-first' then view_pin is null and exception_pin is not null
       else view_pin is not null and approve_pin<>view_pin and exception_pin is null end),
 check(case when strategy in ('on-submit','exceptions')
       then expected_intervals is not null and private.attendance_v2_manual_initial_interval_seconds(work_date,expected_intervals) is not null
       else expected_intervals is null end)
);
create table private.attendance_v2_duty_signatures(
 order_id uuid primary key references private.attendance_v2_duty_orders,
 actor_id uuid not null, person_id uuid not null,
 source_revision bigint unique references private.attendance_v2_manual_initial_submissions,
 signed_at timestamptz not null, proof jsonb not null, request_id uuid not null unique
);
create table private.attendance_v2_duty_executions(
 order_id uuid primary key references private.attendance_v2_duty_signatures,
 source_revision bigint not null unique references private.attendance_v2_manual_initial_submissions,
 decision_version bigint not null unique references private.attendance_v2_manual_initial_reviews,
 path text not null check(path in ('submission','job','independent-review')),
 executed_at timestamptz not null default clock_timestamp()
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_duty_orders','attendance_v2_duty_signatures','attendance_v2_duty_executions'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('alter table private.%I force row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
   execute format('create trigger immutable_duty_order before update or delete or truncate on private.%I for each statement
      execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

-- Verify an already signed human decision when the author is not the session
-- actor. No impersonation and no delegation, alias or self exception for jobs.
create function private.attendance_v2_duty_signer(
 o private.attendance_v2_duty_orders,s private.attendance_v2_manual_initial_submissions
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz; g private.attendance_v2_privilege_events%rowtype;
 r private.attendance_v2_privilege_events%rowtype; subject uuid; signer uuid; a uuid;
begin
 if o.strategy='self-first' or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=o.employer_id for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls where (organization_id,mode,state_version)=(o.organization_id,'formal',o.mode_version) for share;
 if not found then return null;end if;
 select w.person_id into subject from private.attendance_v2_identity_staff w
 join private.attendance_v2_privilege_bindings b on (b.employer_id,b.staff_id)=(w.employer_id,w.staff_id)
 where (b.organization_id,b.employer_id,b.office_id,b.binding_kind,b.staff_id,b.version)
  =(o.organization_id,o.employer_id,o.office_id,'worker',o.worker_id,o.binding_version) and b.valid_from<=o.work_date and o.work_date<b.valid_until;
 if not found then return null;end if;
 perform 1 from auth.users u join public.organization_members m on m.user_id=u.id
 join public.organizations z on z.id=m.organization_id join private.attendance_v2_privilege_events e on e.holder_actor_id=u.id
 where m.organization_id=o.organization_id and e.version in
 (select unnest(array[q.version,q.basis_version]) from private.attendance_v2_privilege_events q where q.version in(o.approve_pin,o.view_pin))
 order by u.id for share of u,m,z;
 t:=clock_timestamp();
 if t<o.recorded_at or t>=o.expires_at or o.work_date>(t at time zone 'Asia/Tokyo')::date
   or not private.attendance_v2_privilege_binding_is_current(o.binding_version,t)
   or exists(select 1 from private.attendance_v2_identity_incident_state(o.employer_id,o.worker_id,o.work_date,o.work_date+1,t) i where i.blocked)
   or private.attendance_v2_ordinary_approval_policy(o.organization_id,o.employer_id,o.office_id,o.work_date,o.mode_version,t)
      is distinct from o.policy_version then return null;end if;
 if s.revision is not null and ((o.organization_id,o.employer_id,o.office_id,o.worker_id,o.work_date,o.mode_version,
   o.selection_revision,o.selection_head_version) is distinct from
  (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version,s.selection_revision,s.selection_head_version)
  or not private.attendance_v2_manual_review_binding_matches(s,o.binding_version,t)
  or not private.attendance_v2_manual_initial_origin_live(s,t)
  or private.attendance_v2_manual_review_competing(o.organization_id,s.legacy_staff_id,o.worker_id,o.work_date)
  or private.attendance_v2_manual_initial_interval_seconds(s.work_date,s.intervals) is distinct from s.provisional_worked_seconds
  or private.read_attendance_v2_manual_pending_candidate(o.organization_id,o.employer_id,o.worker_id,o.work_date,s.revision) is null)
 then return null;end if;
 for n in 1..2 loop
   g:=private.attendance_v2_privilege_current_event(case when n=1 then o.approve_pin else o.view_pin end,t);
   r:=private.attendance_v2_privilege_current_event(g.basis_version,t);
   if g.version is null or r.version is null or g.recorded_at>o.recorded_at
    or (g.organization_id,g.employer_id,g.binding_version,g.kind,g.operation,g.relation,g.subject_person_id,g.mode_version)
      is distinct from (o.organization_id,o.employer_id,o.binding_version,'grant'::text,
       case when n=1 then 'attendance-approve' else 'attendance-view-detail' end,'other'::text,subject,o.mode_version)
    or (r.organization_id,r.employer_id,r.kind,r.holder_person_id) is distinct from
      (o.organization_id,o.employer_id,'responsible'::text,g.issued_by_person_id)
    or g.holder_person_id in (subject,r.holder_person_id) or r.holder_person_id=subject
    or (s.actor_id is not null and s.actor_id in(g.holder_actor_id,r.holder_actor_id))
    or (n=2 and (g.holder_actor_id,g.holder_person_id) is distinct from (a,signer))
    or o.work_date<g.scope_from or o.work_date>=g.scope_until
    or not private.attendance_v2_ordinary_active_member(o.organization_id,g.holder_actor_id,t)
    or not private.attendance_v2_ordinary_active_member(o.organization_id,r.holder_actor_id,t)
    or not private.attendance_v2_privilege_actor_is_current(o.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,t)
    or not private.attendance_v2_privilege_actor_is_current(o.employer_id,r.holder_staff_id,r.holder_actor_id,r.holder_person_id,
      r.holder_account_version,r.holder_authority_version,r.holder_incident_version,t)
    or not exists(select 1 from private.attendance_v2_ordinary_approval_cases c
      join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id
      where c.case_id=g.decision_id and c.action='issue' and c.target_actor_id=g.holder_actor_id
        and c.worker_person_id=subject and c.operation=g.operation)
    then return null;end if;
   signer:=g.holder_person_id;a:=g.holder_actor_id;
 end loop;
 return signer;
end $$;

-- A single task is selected by its unguessable immutable order ID. A prior
-- exception can ONLY co-sign the additional step after the actual submission.
create function public.review_attendance_v2_duty_order(
 p_org uuid,p_order uuid,p_action text,p_expected_revision bigint,p_request uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_duty_orders%rowtype; s private.attendance_v2_manual_initial_submissions%rowtype;
 sig private.attendance_v2_duty_signatures%rowtype; t timestamptz; proof jsonb; own_path boolean;
 who uuid; kind text; z jsonb; revision bigint; label text; pending boolean;
 denied constant jsonb:='{"status":"unavailable"}'::jsonb;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
  or p_action is null or p_action not in('open','sign') then return denied;end if;
 select * into o from private.attendance_v2_duty_orders where order_id=p_order and organization_id=p_org;
 if not found then return denied;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=o.employer_id for no key update;
 select * into s from private.attendance_v2_manual_initial_submissions
 where (organization_id,employer_id,worker_id,work_date)=(p_org,o.employer_id,o.worker_id,o.work_date);
 select * into sig from private.attendance_v2_duty_signatures where order_id=o.order_id;
 pending:=o.strategy in ('two-person','self-first');
 if pending<>(s.revision is not null) or (pending and private.attendance_v2_manual_initial_reviewed(s)) then return denied;end if;
 revision:=s.revision;
 own_path:=o.strategy='self-first';
 t:=clock_timestamp();
 z:=private.resolve_attendance_v2_office_source_selection(p_org,o.employer_id,o.office_id,o.work_date,o.work_date+1,o.mode_version);
 if (z->>'sourceSelection',(z->>'selectionRevision')::bigint,(z->>'headVersion')::bigint)
   is distinct from ('manual'::text,o.selection_revision,o.selection_head_version)
   or t<o.recorded_at or t>=o.expires_at or private.attendance_v2_ordinary_approval_policy(p_org,o.employer_id,o.office_id,
     o.work_date,o.mode_version,t) is distinct from o.policy_version then return denied;end if;
 if own_path then
   if s.actor_id is distinct from auth.uid() or o.recorded_at>=s.confirmed_by_subject_at
    or (o.binding_version,o.mode_version,o.selection_revision,o.selection_head_version,o.office_id)
      is distinct from (s.binding_version,s.mode_version,s.selection_revision,s.selection_head_version,s.office_id)
    or private.read_attendance_v2_manual_pending_candidate(p_org,o.employer_id,o.worker_id,o.work_date,s.revision) is null
    or to_regprocedure('private.attendance_v2_self_approval_policy(uuid,uuid,uuid,bigint,bigint,bigint,date,bigint,timestamptz)') is null
    then return denied;end if;
   execute 'select private.attendance_v2_self_approval_policy($1,$2,$3,$4,$5,$6,$7,$8,$9)'
    into proof using p_org,o.employer_id,o.worker_id,o.binding_version,o.approve_pin,o.exception_pin,o.work_date,o.mode_version,s.confirmed_by_subject_at;
   who:=(proof->>'personId')::uuid;
   kind:='self-exception';
 else
   proof:=private.attendance_v2_manual_review_grants(p_org,o.employer_id,o.binding_version,o.work_date,o.mode_version);
   if proof is distinct from jsonb_build_object('viewGrantVersion',o.view_pin,'approveGrantVersion',o.approve_pin)
     then return denied;end if;
   who:=private.attendance_v2_duty_signer(o,s);
   kind:=case when pending then 'first-review' else 'conditional' end;
 end if;
 if proof is null or who is null then return denied;end if;
 select btrim(l.name) into label from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
 join public.staffs l on (l.organization_id,l.id)=(p_org,a.legacy_staff_id)
 where b.version=o.binding_version and l.archived_at is null and l.deleted_at is null for share of l;
 t:=clock_timestamp();
 if label is null or length(label) not between 1 and 120 or label ~ '[[:cntrl:]]'
   or not private.attendance_v2_manual_initial_session_at(t) or t>=o.expires_at then return denied;end if;
 if p_action='open' then return jsonb_build_object('status','ready','strategy',o.strategy,'workDate',o.work_date,'worker',label,
   'sourceRevision',revision,'intervals',coalesce(s.intervals,o.expected_intervals),'signed',sig.order_id is not null,
   'workedSeconds',private.attendance_v2_manual_initial_interval_seconds(o.work_date,coalesce(s.intervals,o.expected_intervals)),
   'policyVersion',o.policy_version,'basis',o.basis_id,'expiresAt',o.expires_at);end if;
 if p_request is null or p_expected_revision is distinct from revision then return denied;end if;
 if sig.order_id is not null then
   return case when (sig.request_id,sig.actor_id,sig.person_id,sig.proof,sig.source_revision)
    is not distinct from (p_request,auth.uid(),who,proof,revision) then '{"status":"signed"}'::jsonb else denied end;
 end if;
 insert into private.attendance_v2_duty_signatures values(p_order,auth.uid(),who,revision,t,proof,p_request);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_org,auth.uid(),'attendance_v2.duty.'||kind,'attendance_v2_duty_order',p_order::text,auth.jwt()->>'session_id',p_request::text,
 'success',jsonb_build_object('strategy',o.strategy,'revision',revision,'reasonDecisionId',proof->'reasonDecisionId','policyVersion',o.policy_version));
 if not private.attendance_v2_manual_initial_session_at(clock_timestamp()) or clock_timestamp()>=o.expires_at
   or (not own_path and private.attendance_v2_duty_signer(o,s) is distinct from who) then raise check_violation;end if;
 return '{"status":"signed"}'::jsonb;
exception when integrity_constraint_violation or deadlock_detected or serialization_failure then return denied;
end $$;
revoke all on function public.review_attendance_v2_duty_order(uuid,uuid,text,bigint,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_duty_order(uuid,uuid,text,bigint,uuid) to authenticated;

-- Also runs on the existing single, daily and monthly writers. An outstanding
-- second approval cannot be bypassed through a different screen.
create function private.attendance_v2_check_duty_stages()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_duty_orders%rowtype; sig private.attendance_v2_duty_signatures%rowtype;
 s private.attendance_v2_manual_initial_submissions%rowtype; e private.attendance_v2_privilege_events%rowtype;
 t timestamptz;
begin
 if new.state<>'approved' then return new;end if;
 select * into o from private.attendance_v2_duty_orders where (organization_id,employer_id,worker_id,work_date,mode_version)=
   (new.organization_id,new.employer_id,new.worker_id,new.work_date,new.mode_version) and strategy in ('two-person','self-first');
 if not found then return new;end if;
 select * into s from private.attendance_v2_manual_initial_submissions where revision=new.source_revision;
 select * into sig from private.attendance_v2_duty_signatures where order_id=o.order_id;
 t:=clock_timestamp();
 if sig.source_revision is distinct from new.source_revision or new.actor_id is distinct from auth.uid()
    or new.actor_id=sig.actor_id or new.actor_person_id=sig.person_id
    or (new.policy_version,new.office_id,new.selection_revision,new.selection_head_version)
       is distinct from (o.policy_version,o.office_id,o.selection_revision,o.selection_head_version)
    or t>=o.expires_at or sig.signed_at>=t or sig.signed_at<s.confirmed_by_subject_at
    then raise check_violation;end if;
 if o.strategy='two-person' then
   if private.attendance_v2_duty_signer(o,s) is distinct from sig.person_id then raise check_violation;end if;
 else
   -- Never exercise a self exception here. The independent second signer
   -- must see a prior actual first signature and live, unchanged authority.
   if sig.actor_id<>s.actor_id or (sig.proof->>'exceptionVersion')::bigint is distinct from o.exception_pin
      or (sig.proof->>'grantVersion')::bigint is distinct from o.approve_pin
      or not private.attendance_v2_privilege_binding_is_current(o.binding_version,t) then raise check_violation;end if;
   for e in select * from private.attendance_v2_privilege_events
     where version in (o.exception_pin,o.approve_pin,(sig.proof->>'issuerVersion')::bigint)
   loop
     if (private.attendance_v2_privilege_current_event(e.version,t)).version is distinct from e.version
       or not private.attendance_v2_ordinary_active_member(o.organization_id,e.holder_actor_id,t)
       or not private.attendance_v2_privilege_actor_is_current(o.employer_id,e.holder_staff_id,e.holder_actor_id,e.holder_person_id,
           e.holder_account_version,e.holder_authority_version,e.holder_incident_version,t)
       then raise check_violation;end if;
   end loop;
 end if;
 insert into private.attendance_v2_duty_executions(order_id,source_revision,decision_version,path)
 values(o.order_id,s.revision,new.version,'independent-review');
 return new;
end $$;
create trigger check_duty_stages after insert on private.attendance_v2_manual_initial_reviews
 for each row execute function private.attendance_v2_check_duty_stages();

create function private.attendance_v2_apply_duty_order(p_revision bigint,p_order uuid,p_path text)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype; o private.attendance_v2_duty_orders%rowtype;
 d private.attendance_v2_duty_signatures%rowtype; t timestamptz; v bigint;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_path is null or p_path not in ('submission','job')
  or auth.jwt()->>'client_id' is not null or (p_path='job' and auth.uid() is not null)
 then return 'held';end if;
 select * into o from private.attendance_v2_duty_orders where order_id=p_order and strategy in ('on-submit','exceptions');
 if not found then return 'held';end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=o.employer_id for no key update;
 select * into s from private.attendance_v2_manual_initial_submissions where revision=p_revision
  and (organization_id,employer_id,office_id,worker_id,work_date,mode_version)
    =(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.work_date,o.mode_version);
 if not found or (p_path='submission' and (auth.uid() is distinct from s.actor_id
    or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true)) then return 'held';end if;
 select * into d from private.attendance_v2_duty_signatures where order_id=p_order;
 if not found or d.source_revision is not null or d.actor_id=s.actor_id or d.signed_at>=s.confirmed_by_subject_at
   or d.proof is distinct from jsonb_build_object('viewGrantVersion',o.view_pin,'approveGrantVersion',o.approve_pin)
   or not exists(select 1 from private.attendance_v2_privilege_events g
       where g.version=o.approve_pin and g.holder_actor_id=d.actor_id and g.holder_person_id=d.person_id)
   or s.intervals is distinct from o.expected_intervals or private.attendance_v2_duty_signer(o,s) is distinct from d.person_id
   then return 'held';end if;
 if exists(select 1 from private.attendance_v2_duty_executions x where x.order_id=p_order and x.source_revision=s.revision)
   then return 'unchanged';end if;
 if private.attendance_v2_manual_initial_reviewed(s) then return 'held';end if;
 t:=clock_timestamp();
 -- The stage signer belongs to the previous human decision. The execution is
 -- attributed separately, without borrowing the submitting employee's session.
 insert into private.attendance_v2_manual_initial_reviews(source_revision,organization_id,employer_id,office_id,worker_id,work_date,
   mode_version,policy_version,view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,
   selection_revision,selection_head_version,state,reason,decided_at)
 values(s.revision,o.organization_id,o.employer_id,o.office_id,o.worker_id,o.work_date,o.mode_version,o.policy_version,
  o.view_pin,o.approve_pin,d.actor_id,p_order,d.person_id,s.selection_revision,s.selection_head_version,'approved',null,t)
 returning version into v;
 insert into private.attendance_v2_duty_executions(order_id,source_revision,decision_version,path)
 values(p_order,s.revision,v,p_path);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,request_id,outcome,details)
 values(o.organization_id,null,'attendance_v2.duty.execute','attendance_v2_duty_order',p_order::text,d.request_id::text,
   'success',jsonb_build_object('path',p_path,'revision',s.revision,'decisionVersion',v));
 if private.attendance_v2_duty_signer(o,s) is distinct from d.person_id or clock_timestamp()>=o.expires_at
  or (p_path='submission' and private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true)
  then raise check_violation;end if;
 return 'approved';
exception when integrity_constraint_violation or data_exception or deadlock_detected or serialization_failure then return 'held';
end $$;

create function private.attendance_v2_submit_with_duty_order()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare task uuid;
begin
 select order_id into task from private.attendance_v2_duty_orders where
  (organization_id,employer_id,worker_id,work_date,mode_version)=(new.organization_id,new.employer_id,new.worker_id,new.work_date,new.mode_version)
  and strategy in ('on-submit','exceptions');
 if found then perform private.attendance_v2_apply_duty_order(new.revision,task,'submission');end if;
 return new;
end $$;
create trigger submit_with_duty_order after insert on private.attendance_v2_manual_initial_submissions
 for each row execute function private.attendance_v2_submit_with_duty_order();
revoke all on function private.attendance_v2_duty_signer(private.attendance_v2_duty_orders,private.attendance_v2_manual_initial_submissions),
 private.attendance_v2_apply_duty_order(bigint,uuid,text),private.attendance_v2_submit_with_duty_order(),
 private.attendance_v2_check_duty_stages() from public,anon,authenticated,service_role,mcp_import;

create function public.list_attendance_v2_duty_orders(p_org uuid,p_day date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare k uuid; checked int:=0; card jsonb; out_rows jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or not private.is_session_active() or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 for k in select o.order_id from private.attendance_v2_duty_orders o
  join private.attendance_v2_privilege_events e on e.version=o.approve_pin and e.holder_actor_id=auth.uid()
  where o.organization_id=p_org and o.work_date=p_day and o.expires_at>clock_timestamp()
  order by o.employer_id,o.order_id limit 21
 loop
  checked:=checked+1;
  if checked>20 then return null;end if;
  card:=public.review_attendance_v2_duty_order(p_org,k,'open',null,null);
  if card->>'status'='ready' then
    out_rows:=out_rows||jsonb_build_object('orderId',k,'card',card);
  end if;
 end loop;
 if jsonb_array_length(out_rows)>20 or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return null;end if;
 return out_rows;
end $$;
revoke all on function public.list_attendance_v2_duty_orders(uuid,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_duty_orders(uuid,date) to authenticated;
