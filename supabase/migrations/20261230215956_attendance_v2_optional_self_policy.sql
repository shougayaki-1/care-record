-- #291. Resolve the optional self-approval policy by its exact signature only
-- on self-first requests. Missing policy means no proof, even when installed alone.
create or replace function public.review_attendance_v2_duty_order(
 p_org uuid,p_order uuid,p_action text,p_expected_revision bigint,p_request uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_duty_orders%rowtype; s private.attendance_v2_manual_initial_submissions%rowtype;
 sig private.attendance_v2_duty_signatures%rowtype; t timestamptz; proof jsonb; own_path boolean;
 policy_name name;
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
    then return denied;end if;
   select p.proname into policy_name from pg_catalog.pg_proc p
    where p.oid=pg_catalog.to_regprocedure('private.attendance_v2_self_approval_policy(uuid,uuid,uuid,bigint,bigint,bigint,date,bigint,timestamptz)')
      and p.prokind='f' and p.prorettype='jsonb'::regtype and not p.proretset;
   if not found then return denied;end if;
   execute pg_catalog.format('select private.%I($1,$2,$3,$4,$5,$6,$7,$8,$9)',policy_name)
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
