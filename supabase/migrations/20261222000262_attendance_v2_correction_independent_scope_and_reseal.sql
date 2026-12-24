-- Follow-up #565 reviewed #291/#292 scope. Existing installed migration bytes
-- stay unchanged. Reconcile historical origin separately from current action;
-- keep current identity, source/setting, dedicated role and employer locking.
create function private.attendance_v2_manual_binding_equivalent(p_a bigint,p_b bigint)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_privilege_bindings a
    join private.attendance_v2_privilege_bindings b
      on (a.organization_id,a.employer_id,a.office_id,a.binding_kind,a.staff_id,a.group_id,a.assignment_version,a.employment_version,a.payroll_version)
        is not distinct from (b.organization_id,b.employer_id,b.office_id,b.binding_kind,b.staff_id,b.group_id,b.assignment_version,b.employment_version,b.payroll_version)
    where (a.version,b.version,a.binding_kind)=(p_a,p_b,'worker'))
$$;

-- Re-read the actual immutable issuance as of the original authenticated
-- submission, not as a current grant. A subsequent expiry or revocation of
-- just this initial operation does not retroactively invalidate its evidence.
create function private.attendance_v2_manual_initial_origin(s private.attendance_v2_manual_initial_submissions)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(
    select 1 from private.attendance_v2_privilege_events g
    join private.attendance_v2_manual_grant_cases c on c.decision_id=g.decision_id
    join private.attendance_v2_manual_grant_reviews k on k.decision_id=c.decision_id
    join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
    join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
    join private.attendance_v2_privilege_events i on i.version=g.basis_version
    where (g.version,g.organization_id,g.employer_id,g.holder_staff_id,g.holder_actor_id,g.binding_version,g.mode_version,g.kind,g.operation,g.relation)
      =(s.grant_version,s.organization_id,s.employer_id,s.worker_id,s.actor_id,s.binding_version,s.mode_version,'grant','attendance-submit-own-initial','own')
      and g.active and g.replaces_version is null and g.holder_person_id=g.subject_person_id
      and (g.holder_account_version,g.holder_authority_version,g.holder_incident_version)
        is not distinct from ((s.person_pins->>'account')::bigint,(s.person_pins->>'authority')::bigint,(s.person_pins->>'incident')::bigint)
      and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind,b.assignment_version,b.employment_version)
        =(s.organization_id,s.employer_id,s.office_id,s.worker_id,'worker',(s.person_pins->>'assignment')::bigint,(s.person_pins->>'employment')::bigint)
      and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.legacy_staff_id,c.target_actor_id,c.responsible_version,c.mode_version,c.action_kind,c.scope_from,c.scope_until)
        =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.legacy_staff_id,s.actor_id,g.basis_version,s.mode_version,'issue',g.scope_from,g.scope_until)
      and (d.organization_id,d.employer_id,d.binding_version,d.actor_id,d.target_actor_id,d.target_person_id,d.operation,d.relation,d.action,d.independent_source_id)
        =(s.organization_id,s.employer_id,s.binding_version,c.responsible_actor_id,s.actor_id,g.holder_person_id,g.operation,g.relation,'issue',c.source_evidence_id)
      and (k.signer_actor_id,i.organization_id,i.employer_id,i.holder_actor_id,i.kind)
        =(c.signer_actor_id,s.organization_id,s.employer_id,c.responsible_actor_id,'responsible')
      and i.active and g.issued_by_person_id=i.holder_person_id
      and c.recorded_at<=k.reviewed_at and k.reviewed_at<=g.recorded_at and g.recorded_at<c.expires_at
      and s.confirmed_by_subject_at>=g.recorded_at and s.confirmed_by_subject_at>=i.recorded_at
      and s.work_date>=g.scope_from and s.work_date<g.scope_until
      and (s.confirmed_by_subject_at at time zone 'Asia/Tokyo')::date>=greatest(g.valid_from,i.valid_from,b.valid_from)
      and (s.confirmed_by_subject_at at time zone 'Asia/Tokyo')::date<least(g.valid_until,i.valid_until,b.valid_until)
      and not exists(select 1 from private.attendance_v2_privilege_events later
        where later.replaces_version in(g.version,i.version) and later.recorded_at<=s.confirmed_by_subject_at)
      and b.active -- Original writer rechecked the binding at the exact submission; bindings have ledger versions, not event timestamps.
      and not exists(select 1 from private.attendance_v2_privilege_bindings later
        where later.replaces_version=b.version and later.version<g.version)
  )
$$;

-- Exact original #214 live checks, also called by first-decision
-- writer before and after its insert/audit so crossing midnight cannot
-- turn a newly written decision into a historical authorization bypass.
create function private.attendance_v2_manual_initial_origin_live(s private.attendance_v2_manual_initial_submissions,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
begin
  if p_at is null or s.revision is null or not private.attendance_v2_privilege_binding_is_current(s.binding_version,p_at)
    then return false; end if;
  g:=private.attendance_v2_privilege_current_event(s.grant_version,p_at);
  issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
  if g.kind is distinct from 'grant' or g.operation is distinct from 'attendance-submit-own-initial'
    or (g.organization_id,g.employer_id,g.holder_staff_id,g.holder_actor_id,g.binding_version)
      is distinct from (s.organization_id,s.employer_id,s.worker_id,s.actor_id,s.binding_version)
    or issuer.kind is distinct from 'responsible'
    or not private.attendance_v2_privilege_actor_is_current(s.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,issuer.holder_person_id,
      issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,p_at)
  then return false; end if;
  return true;
end $$;

-- The historic fallback is only for an exact immutable first review.
-- An unreviewed submission still needs the original current grant, issuer
-- and binding; no new initial-approval policy is introduced here.
create function private.attendance_v2_manual_initial_reviewed(s private.attendance_v2_manual_initial_submissions)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_manual_initial_reviews d
    where (d.source_revision,d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version,d.selection_revision,d.selection_head_version)
      =(s.revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version,s.selection_revision,s.selection_head_version)
      and d.state in ('approved','remanded'))
$$;

create function private.attendance_v2_manual_review_binding_matches(s private.attendance_v2_manual_initial_submissions,p_binding bigint,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(s.binding_version=p_binding or (
    not private.attendance_v2_privilege_binding_is_current(s.binding_version,p_at)
    and private.attendance_v2_manual_initial_reviewed(s)
    and private.attendance_v2_manual_binding_equivalent(s.binding_version,p_binding)),false)
$$;

-- Unlocked preliminary lookup only: the caller must lock the selected
-- canonical employer, run the full current action authorization, recheck this
-- exact source, and fail closed if more than one live candidate is possible.
create function private.attendance_v2_manual_revision_own_source(p_org uuid,p_day date)
returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare at_now timestamptz:=pg_catalog.clock_timestamp(); n bigint; source_pin bigint;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not private.attendance_v2_manual_initial_session_at(at_now) then return null; end if;
  select count(distinct s.revision),min(s.revision) into n,source_pin
    from private.attendance_v2_manual_initial_submissions s
    join private.attendance_v2_privilege_events g on
      (s.organization_id,s.employer_id,s.actor_id,s.worker_id)=(g.organization_id,g.employer_id,g.holder_actor_id,g.holder_staff_id)
    where (s.organization_id,s.actor_id,s.work_date)=(p_org,auth.uid(),p_day)
      and g.kind='grant' and g.relation='own' and g.operation='attendance-request-own-correction'
      and s.work_date>=g.scope_from and s.work_date<g.scope_until
      and (private.attendance_v2_privilege_current_event(g.version,at_now)).version=g.version
      and private.attendance_v2_manual_binding_equivalent(s.binding_version,g.binding_version);
  return case when n=1 then source_pin end;
end $$;

-- The explicit one-day reopen pins the complete revised monthly manifest.
-- Until the immutable reseal completes, reject any new revision in this
-- same canonical month under the same employer lock. Existing unrelated
-- workers/months remain editable; old records never change.
create function private.attendance_v2_manual_reseal_in_progress(s private.attendance_v2_manual_initial_submissions)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_month_reopen_events e
    join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
    where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.mode_version)
      =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.mode_version)
      and s.work_date>=e.period_start and s.work_date<e.period_end_exclusive)
$$;

create or replace function private.read_attendance_v2_manual_pending_candidate(
  p_org uuid,p_employer uuid,p_worker uuid,p_day date,p_revision bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_manual_initial_submissions%rowtype; current_person record; office jsonb; selected jsonb; t timestamptz;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  select * into r from private.attendance_v2_manual_initial_submissions s where
    (s.organization_id,s.employer_id,s.worker_id,s.work_date,s.revision)=(p_org,p_employer,p_worker,p_day,p_revision);
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' and c.state_version=r.mode_version for share;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  select * into current_person from private.attendance_v2_actual_source_person_day(p_org,r.legacy_staff_id,r.actor_id,p_day,t);
  if not found or (current_person.employer_id,current_person.worker_id,current_person.version_pins-'authorizationDate')
    is distinct from (p_employer,p_worker,r.person_pins-'authorizationDate')
    or not exists(select 1 from public.staffs s join public.organizations o on o.id=s.organization_id and o.deleted_at is null
      join public.organization_members m on (m.organization_id,m.user_id)=(s.organization_id,s.user_id)
      where (s.id,s.organization_id,s.user_id)=(r.legacy_staff_id,p_org,r.actor_id) and s.archived_at is null and s.deleted_at is null)
  then return null; end if;
  if private.attendance_v2_manual_initial_reviewed(r) then
    if not private.attendance_v2_manual_initial_origin(r) then return null; end if;
  else
    -- Preserve #214 live initial-review prerequisites until an exact
    -- immutable initial decision exists.
    if not private.attendance_v2_manual_initial_origin_live(r,t) then return null; end if;
  end if;
  office:=private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1);
  selected:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,r.office_id,p_day,p_day+1,r.mode_version);
  if (office->>'officeId', (office->>'bindingVersion')::bigint, selected->>'sourceSelection',
      (selected->>'selectionRevision')::bigint,(selected->>'headVersion')::bigint)
    is distinct from (r.office_id::text,r.office_binding_version,'manual',r.selection_revision,r.selection_head_version)
  then return null; end if;
  return pg_catalog.jsonb_build_object('kind','manual','state',r.state,'organizationId',p_org,'officeId',r.office_id,
    'employerId',p_employer,'workerId',p_worker,'workDate',p_day,'sourceRevision',r.revision,
    'selectionRevision',r.selection_revision,'intervals',r.intervals,'provisionalWorkedSeconds',r.provisional_worked_seconds);
end;
$$;

create or replace function private.attendance_v2_manual_review_grants(p_org uuid,p_employer uuid,p_binding bigint,p_day date,p_mode bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare now_at timestamptz; today date; view_pin bigint; approve_pin bigint; n bigint; bind_low bigint; bind_high bigint; a_pin jsonb; v_pin jsonb;
begin
  if p_day is null or p_day not between date '0001-01-01' and date '9999-12-30'
    or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c
    where (c.organization_id,c.state_version,c.mode)=(p_org,p_mode,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from auth.users u where u.id=auth.uid() for share;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where (m.organization_id,m.user_id)=(p_org,auth.uid()) and o.deleted_at is null for share of m,o;
  now_at:=pg_catalog.clock_timestamp(); today:=(now_at at time zone 'Asia/Tokyo')::date;
  if p_day>today or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),now_at) then return null; end if;
  select count(*),min(g.version) filter(where g.operation='attendance-view-detail'),
    min(g.version) filter(where g.operation='attendance-approve'),min(g.binding_version),max(g.binding_version) into n,view_pin,approve_pin,bind_low,bind_high
  from private.attendance_v2_privilege_events g
  join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id and c.action='issue'
  join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id
  where (g.organization_id,g.employer_id,g.holder_actor_id,g.relation,g.kind)=(p_org,p_employer,auth.uid(),'other','grant')
    and (g.binding_version=p_binding or exists(
      select 1 from private.attendance_v2_manual_initial_submissions src
      where (src.organization_id,src.employer_id,src.binding_version,src.work_date,src.mode_version)
        =(p_org,p_employer,p_binding,p_day,p_mode)
        and private.attendance_v2_manual_review_binding_matches(src,g.binding_version,now_at)))
    and g.operation in ('attendance-view-detail','attendance-approve') and g.scope_from<=p_day and g.scope_until>p_day
    and (private.attendance_v2_privilege_current_event(g.version,now_at)).version=g.version;
  if n<>2 or view_pin is null or approve_pin is null or bind_low is distinct from bind_high then return null; end if;
  v_pin:=private.attendance_v2_privilege_read_candidate(p_org,p_employer,view_pin,bind_low,'attendance-view-detail','other',p_day,p_day+1,p_mode,today);
  a_pin:=private.attendance_v2_privilege_read_candidate(p_org,p_employer,approve_pin,bind_low,'attendance-approve','other',p_day,p_day+1,p_mode,today);
  if v_pin is null or a_pin is null or (v_pin->'actorAccountVersion',v_pin->'actorAuthorityVersion') is distinct from
    (a_pin->'actorAccountVersion',a_pin->'actorAuthorityVersion') then return null; end if;
  now_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(now_at) or (now_at at time zone 'Asia/Tokyo')::date is distinct from today
    or (private.attendance_v2_privilege_current_event(view_pin,now_at)).version is distinct from view_pin
    or (private.attendance_v2_privilege_current_event(approve_pin,now_at)).version is distinct from approve_pin then return null; end if;
  return pg_catalog.jsonb_build_object('viewGrantVersion',view_pin,'approveGrantVersion',approve_pin);
end $$;

create or replace function public.list_attendance_v2_manual_review_queue(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare scope_row record; c uuid; mode_pin bigint; state jsonb; scopes jsonb; output jsonb:='[]'::jsonb; permission_found boolean:=false;
  checked integer:=0; authorization_day date:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date; d constant jsonb:='{"status":"denied"}'::jsonb; h constant jsonb:='{"status":"held"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
    or p_work_date is null or p_work_date not between date '0001-01-01' and least(date '9999-12-30',authorization_day)
    then return d; end if;
  -- Freeze the candidate set and lock its employers before mode/session.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(g) order by g.employer_id,g.binding_version),'[]'::jsonb) into scopes
    from (select distinct e.employer_id,e.binding_version from private.attendance_v2_privilege_events e
      where e.organization_id=p_organization_id and e.holder_actor_id=auth.uid()
        and e.operation='attendance-view-detail' and e.relation='other' and e.active
        and p_work_date>=e.scope_from and p_work_date<e.scope_until
        and (private.attendance_v2_privilege_current_event(e.version,pg_catalog.clock_timestamp())).version=e.version
      order by e.employer_id,e.binding_version limit 22) g;
  for scope_row in select distinct x.employer_id from pg_catalog.jsonb_to_recordset(scopes) as x(employer_id uuid,binding_version bigint)
    order by x.employer_id loop
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=scope_row.employer_id for share;
  end loop;
  select state_version into mode_pin from private.attendance_v2_office_controls where organization_id=p_organization_id and mode='formal' for share;
  if mode_pin is null then return d; end if;
  for scope_row in select * from pg_catalog.jsonb_to_recordset(scopes) as x(employer_id uuid,binding_version bigint) loop
    checked:=checked+1;
    if checked>21 then return case when permission_found then h else d end; end if;
    if private.attendance_v2_manual_review_grants(p_organization_id,scope_row.employer_id,scope_row.binding_version,p_work_date,mode_pin) is null
      then continue; end if;
    permission_found:=true;
    select s.receipt_id into c from private.attendance_v2_manual_initial_submissions s where
      (s.organization_id,s.employer_id,s.work_date)=(p_organization_id,scope_row.employer_id,p_work_date)
      and private.attendance_v2_manual_review_binding_matches(s,scope_row.binding_version,pg_catalog.clock_timestamp());
    if c is null then continue; end if;
    state:=private.attendance_v2_manual_review_state(p_organization_id,c);
    if state->>'status' is distinct from 'ready' then return h; end if;
    if pg_catalog.jsonb_array_length(output)=20 then return h; end if;
    output:=output||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'caseId',state->'caseId','workDate',state->'workDate','workerLabel',state->'workerLabel'));
  end loop;
  if not permission_found or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    or authorization_day is distinct from (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date then return d; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',output);
exception when serialization_failure or deadlock_detected then return h;
end $$;

-- Replacing only the first-decision boundary avoids changing the meaning
-- of a completed correction/read. Retain #216's full original writer and
-- roll back decision and audit inside its original exception subtransaction
-- if the initial grant/issuer/binding expires before the final confirmation.
create or replace function public.write_attendance_v2_manual_review_day(
  p_organization_id uuid,p_case_id uuid,p_source_revision bigint,p_view_grant_version bigint,p_approve_grant_version bigint,
  p_mode_version bigint,p_policy_version bigint,p_request_id uuid,p_operation text,
  p_expected_decision_version bigint default null,p_reason text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype; d private.attendance_v2_manual_initial_reviews%rowtype;
  prior private.attendance_v2_manual_initial_reviews%rowtype; state jsonb; finish jsonb; actor_person uuid; decision_state text; decision_at timestamptz;
  denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb; changed constant jsonb:='{"status":"changed"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.is_session_active() then return denied; end if;
  select * into s from private.attendance_v2_manual_initial_submissions a where (a.organization_id,a.receipt_id)=(p_organization_id,p_case_id);
  if not found then return denied; end if;
  -- Same exclusive employer boundary as downstream sealing and policy/grant publication.
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for no key update;
  if not found then return denied; end if;
  state:=private.attendance_v2_manual_review_state(p_organization_id,p_case_id);
  if state->>'status'='denied' then return denied; end if;
  if state->>'status' is distinct from 'ready' or p_request_id is null or p_operation is null or p_operation not in ('approve','remand')
    or (p_operation='approve' and p_reason is not null)
    or (p_operation='remand' and (p_reason is null or p_reason<>btrim(p_reason) or char_length(p_reason) not between 1 and 500 or p_reason ~ '[[:cntrl:]]'))
    then return held; end if;
  if not private.attendance_v2_manual_initial_origin_live(s,pg_catalog.clock_timestamp()) then return held; end if;
  if ((state->>'sourceRevision')::bigint,(state->>'viewGrantVersion')::bigint,(state->>'approveGrantVersion')::bigint,
      (state->>'modeVersion')::bigint,(state->>'policyVersion')::bigint)
    is distinct from (p_source_revision,p_view_grant_version,p_approve_grant_version,p_mode_version,p_policy_version) then return changed; end if;
  decision_state:=case when p_operation='approve' then 'approved' else 'remanded' end;
  select * into prior from private.attendance_v2_manual_initial_reviews x
    where (x.organization_id,x.actor_id,x.request_id)=(p_organization_id,auth.uid(),p_request_id);
  if found then
    if (prior.source_revision,prior.mode_version,prior.policy_version,prior.view_grant_version,prior.approve_grant_version,prior.state,prior.reason,
        prior.version,p_expected_decision_version) is distinct from
      (p_source_revision,p_mode_version,p_policy_version,p_view_grant_version,p_approve_grant_version,decision_state,p_reason,
        (state->>'decisionVersion')::bigint,null::bigint) then return changed; end if;
    return pg_catalog.jsonb_build_object('status','confirmed','decisionState',prior.state,'decisionVersion',prior.version);
  end if;
  if (state->>'decisionVersion')::bigint is distinct from p_expected_decision_version then return changed; end if;
  -- Initial disposition is irreversible here. An amendment goes through
  -- existing #202 review and never overwrites this historical event.
  if p_expected_decision_version is not null or exists(select 1 from private.attendance_v2_close_heads h
    where h.organization_id=p_organization_id and h.staff_id in(s.worker_id,s.legacy_staff_id)
      and h.close_kind='attendance' and h.period_start<=s.work_date and h.period_end_exclusive>s.work_date
      and h.last_sealed_result_version is not null) then return held; end if;
  decision_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_origin_live(s,decision_at)
    or private.attendance_v2_ordinary_approval_policy(p_organization_id,s.employer_id,s.office_id,s.work_date,p_mode_version,decision_at)
    is distinct from p_policy_version then return held; end if;
  select g.holder_person_id into strict actor_person from private.attendance_v2_privilege_events g where g.version=p_approve_grant_version;
  insert into private.attendance_v2_manual_initial_reviews(source_revision,organization_id,employer_id,office_id,worker_id,work_date,
    mode_version,policy_version,view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,
    selection_revision,selection_head_version,state,reason,decided_at)
  values(s.revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,p_mode_version,p_policy_version,
    p_view_grant_version,p_approve_grant_version,auth.uid(),p_request_id,actor_person,s.selection_revision,s.selection_head_version,
    decision_state,p_reason,decision_at) returning * into d;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.manual_initial.'||p_operation,'attendance_v2_initial_candidate',p_case_id::text,
    auth.jwt()->>'session_id',p_request_id::text,'success',pg_catalog.jsonb_build_object('decisionVersion',d.version));
  finish:=private.attendance_v2_manual_review_state(p_organization_id,p_case_id);
  if not private.attendance_v2_manual_initial_origin_live(s,pg_catalog.clock_timestamp())
    or (finish->>'decisionVersion')::bigint is distinct from d.version or
    (finish-array['decisionVersion','approvalVersion','decisionState','reason']) is distinct from (state-array['decisionVersion','approvalVersion','decisionState','reason'])
    then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','confirmed','decisionState',d.state,'decisionVersion',d.version);
exception when integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

create or replace function private.attendance_v2_manual_revision_own(
  s private.attendance_v2_manual_initial_submissions
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb; grant_pin bigint; current_binding bigint; n bigint; today date;
begin
  if s.actor_id is distinct from auth.uid() then return null; end if;
  if private.read_attendance_v2_manual_pending_candidate(s.organization_id,s.employer_id,s.worker_id,s.work_date,s.revision) is null
    then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  select count(*),min(g.version),min(g.binding_version) into n,grant_pin,current_binding from private.attendance_v2_privilege_events g
    where (g.organization_id,g.employer_id,g.holder_actor_id,g.operation,g.relation,g.kind)
      =(s.organization_id,s.employer_id,auth.uid(),'attendance-request-own-correction','own','grant')
      and private.attendance_v2_manual_binding_equivalent(s.binding_version,g.binding_version)
      and g.active and s.work_date>=g.scope_from and s.work_date<g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version);
  if n<>1 then return null; end if;
  proof:=private.attendance_v2_privilege_read_candidate(s.organization_id,s.employer_id,grant_pin,current_binding,
    'attendance-request-own-correction','own',s.work_date,s.work_date+1,s.mode_version,today);
  if proof is null then return null; end if;
  return pg_catalog.jsonb_build_object('grantVersion',grant_pin,'bindingVersion',current_binding);
end $$;

create or replace function private.attendance_v2_manual_revision_state(p_org uuid,p_day date,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype;
  baseline private.attendance_v2_manual_initial_reviews%rowtype;
  tip private.attendance_v2_manual_revision_events%rowtype;
  draft private.attendance_v2_manual_revision_events%rowtype;
  approved private.attendance_v2_manual_revision_events%rowtype;
  scope_pin jsonb; reviewer jsonb; owner boolean:=p_case is null; policy bigint; state text; today date; reseal_in_progress boolean;
  denied constant jsonb:='{"status":"denied"}'::jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if (p_day is null)=owner or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then return denied; end if;
  if owner then
    -- Identify a single current dedicated correction grant and exact
    -- immutable original receipt, independently of first-entry permission.
    select * into s from private.attendance_v2_manual_initial_submissions x
      where x.revision=private.attendance_v2_manual_revision_own_source(p_org,p_day);
  else
    select * into s from private.attendance_v2_manual_initial_submissions x where (x.organization_id,x.receipt_id)=(p_org,p_case);
  end if;
  if not found then return denied; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for share;
  end if;
  if not found or not private.attendance_v2_manual_revision_browser(p_org) then return denied; end if;
  if owner then
    if private.attendance_v2_manual_revision_own_source(p_org,p_day) is distinct from s.revision then return denied; end if;
    scope_pin:=private.attendance_v2_manual_revision_own(s);
  else
    reviewer:=private.attendance_v2_manual_review_state(p_org,p_case);
    if reviewer->>'status' is distinct from 'ready' then return denied; end if;
    scope_pin:=pg_catalog.jsonb_build_object('viewGrantVersion',reviewer->'viewGrantVersion','approveGrantVersion',reviewer->'approveGrantVersion');
  end if;
  if scope_pin is null then return denied; end if;
  select * into baseline from private.attendance_v2_manual_initial_reviews x where x.source_revision=s.revision;
  if not found or private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,s.worker_id,s.work_date)
    or private.read_attendance_v2_manual_pending_candidate(p_org,s.employer_id,s.worker_id,s.work_date,s.revision) is null
    or baseline.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
      p_org,s.employer_id,s.office_id,s.work_date,s.mode_version,baseline.decided_at) then return held; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  policy:=private.attendance_v2_ordinary_approval_policy(p_org,s.employer_id,s.office_id,s.work_date,s.mode_version,pg_catalog.clock_timestamp());
  if policy is null then return held; end if;
  select * into tip from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision order by x.version desc limit 1;
  select * into draft from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision
    and x.action='submit' order by x.version desc limit 1;
  select * into approved from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision
    and x.action='approve' order by x.version desc limit 1;
  if not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today
    or (case when owner then private.attendance_v2_manual_revision_own(s) is distinct from scope_pin
      else private.attendance_v2_manual_review_state(p_org,p_case) is distinct from reviewer end) then return denied; end if;
  reseal_in_progress:=private.attendance_v2_manual_reseal_in_progress(s);
  state:=case tip.action when 'submit' then 'pending' when 'approve' then 'approved' when 'remand' then 'remanded'
    when 'withdraw' then 'withdrawn' else baseline.state end;
  return pg_catalog.jsonb_build_object('status','ready','workDate',s.work_date,'state',state,
    'caseId',s.receipt_id,'sourceRevision',s.revision,'modeVersion',s.mode_version,'policyVersion',policy,
    'version',coalesce(tip.version,baseline.version),'scope',scope_pin,
    'previousApprovedSeconds',case when approved.version is not null then (select k.worked_seconds
      from private.attendance_v2_manual_revision_events k where k.version=approved.previous_version)
      when baseline.state='approved' then s.provisional_worked_seconds end,
    'proposedSeconds',case when tip.action in ('submit','remand') then draft.worked_seconds end,
    'intervals',case when tip.action in ('submit','remand','approve') then draft.intervals
      when approved.version is not null then (select k.intervals from private.attendance_v2_manual_revision_events k where k.version=approved.previous_version)
      else s.intervals end,
    'reason',case when tip.action in ('remand','withdraw') then tip.reason when tip.action='submit' then draft.reason
      when tip.version is null and baseline.state='remanded' then baseline.reason end,
    'canSubmit',owner and state<>'pending' and not reseal_in_progress,'canWithdraw',owner and tip.action is not distinct from 'submit',
    'canReview',not owner and tip.action is not distinct from 'submit' and not reseal_in_progress,
    'heldForReseal',reseal_in_progress,
    'workerLabel',case when not owner then reviewer->>'workerLabel' end);
end $$;

create or replace function public.write_attendance_v2_manual_revision(
  p_organization_id uuid,p_expected jsonb,p_request_id uuid,p_action text,
  p_work_date date default null,p_case_id uuid default null,p_reason text default null,
  p_intervals jsonb default null,p_confirm_complete boolean default false
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare state jsonb; finish jsonb; s private.attendance_v2_manual_initial_submissions%rowtype;
  base_version bigint; tip_version bigint; seconds integer; v bigint; prior private.attendance_v2_manual_revision_events%rowtype;
  pin jsonb; live_after jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
  changed constant jsonb:='{"status":"changed"}'::jsonb;
begin
  if p_request_id is null or p_action is null or p_action not in ('submit','withdraw','approve','remand')
    or (p_case_id is null) is distinct from (p_action in ('submit','withdraw'))
    or (p_action='submit') is distinct from (p_intervals is not null)
    or (p_action='submit') is distinct from (p_confirm_complete is true)
    or (p_action='approve') is distinct from (p_reason is null)
    or (p_reason is not null and (p_reason<>pg_catalog.btrim(p_reason) or char_length(p_reason) not between 1 and 500
      or octet_length(p_reason)>2000 or p_reason ~ '[[:cntrl:]]')) then return held; end if;
  -- Lookup by own scope before locking exclusively: a shared-to-exclusive
  -- upgrade would deadlock with a concurrent correction in that employer.
  if p_case_id is null then
    select x.* into s from private.attendance_v2_manual_initial_submissions x
      where x.revision=private.attendance_v2_manual_revision_own_source(p_organization_id,p_work_date);
  else
    select x.* into s from private.attendance_v2_manual_initial_submissions x where
      (x.organization_id,x.receipt_id)=(p_organization_id,p_case_id);
  end if;
  if not found or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for no key update;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  state:=private.attendance_v2_manual_revision_state(p_organization_id,p_work_date,p_case_id,false);
  if state->>'status' is distinct from 'ready' then return state; end if;
  pin:=pg_catalog.jsonb_build_object('version',state->'version','sourceRevision',state->'sourceRevision',
    'modeVersion',state->'modeVersion','policyVersion',state->'policyVersion','scope',state->'scope');
  if state->>'sourceRevision' is distinct from s.revision::text then return changed; end if;
  select r.version into strict base_version from private.attendance_v2_manual_initial_reviews r where r.source_revision=s.revision;
  select x.version into tip_version from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision order by x.version desc limit 1;
  select * into prior from private.attendance_v2_manual_revision_events x where
    (x.organization_id,x.actor_id,x.request_id)=(p_organization_id,auth.uid(),p_request_id);
  if found then
    if (prior.version,prior.action,prior.reason,prior.intervals,prior.initial_revision) is distinct from
      (tip_version,p_action,p_reason,p_intervals,s.revision)
      or p_expected is distinct from (pin||pg_catalog.jsonb_build_object('version',coalesce(prior.previous_version,base_version)))
      or prior.actor_scope is distinct from state->'scope'
      or prior.policy_version is distinct from (state->>'policyVersion')::bigint then return changed; end if;
    return pg_catalog.jsonb_build_object('status','confirmed','action',p_action,'version',prior.version);
  end if;
  if pin is distinct from p_expected then return changed; end if;
  if (p_action='submit' and state->'canSubmit' is distinct from 'true'::jsonb)
    or (p_action='withdraw' and state->'canWithdraw' is distinct from 'true'::jsonb)
    or (p_action in ('remand','approve') and state->'canReview' is distinct from 'true'::jsonb) then return changed; end if;
  if p_action='submit' then
    seconds:=private.attendance_v2_manual_initial_interval_seconds(s.work_date,p_intervals);
    if seconds is null or (state->>'state'='approved' and p_intervals is not distinct from state->'intervals') then return held; end if;
  end if;
  insert into private.attendance_v2_manual_revision_events(initial_revision,initial_review_version,previous_version,
    organization_id,actor_id,request_id,action,reason,intervals,worked_seconds,mode_version,policy_version,actor_scope,recorded_at)
  values(s.revision,base_version,tip_version,p_organization_id,auth.uid(),p_request_id,
    p_action,p_reason,p_intervals,seconds,s.mode_version,(state->>'policyVersion')::bigint,state->'scope',pg_catalog.clock_timestamp())
    returning version into v;
  finish:=private.attendance_v2_manual_revision_state(p_organization_id,p_work_date,p_case_id,false);
  live_after:=pg_catalog.jsonb_build_object('version',state->'version','sourceRevision',finish->'sourceRevision',
    'modeVersion',finish->'modeVersion','policyVersion',finish->'policyVersion','scope',finish->'scope');
  if finish->>'status' is distinct from 'ready' or finish->>'version' is distinct from v::text or live_after is distinct from pin
    then raise check_violation; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.manual_revision.'||p_action,'attendance_v2_manual_revision',s.receipt_id::text,
    auth.jwt()->>'session_id',p_request_id::text,'success',pg_catalog.jsonb_build_object('version',v,'priorVersion',coalesce(tip_version,base_version)));
  return pg_catalog.jsonb_build_object('status','confirmed','action',p_action,'version',v);
exception when data_exception or check_violation or unique_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

create or replace function public.prepare_attendance_v2_month_reseal(p_organization_id uuid,p_prior_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  e private.attendance_v2_month_reopen_events%rowtype; scope_pin jsonb; new_case uuid; t timestamptz;
  old_days jsonb; manifest jsonb; changed_day jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return held; end if;
  select * into c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_organization_id,p_prior_case_id);
  if not found then return held; end if;
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=c.employer_id for no key update;
  if not found then return held; end if;
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-finalize');
  if scope_pin is null then return held; end if;
  select x.* into e from private.attendance_v2_month_reopen_events x
    join private.attendance_v2_month_close_artifacts a on a.result_version=x.prior_result_version
    where a.case_id=c.case_id;
  if not found then return held; end if;
  perform 1 from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive,x.state,x.head_version)
    =(p_organization_id,c.worker_id,'attendance',c.period_start,e.period_end_exclusive,'reopened',e.reopened_head_version);
  if not found then return held; end if;
  select x.days into old_days from private.attendance_v2_month_close_artifacts x where x.result_version=e.prior_result_version;
  manifest:=private.attendance_v2_month_close_manifest(c);
  changed_day:=private.attendance_v2_single_reseal_day(old_days,manifest->'days');
  if manifest->>'missingDays' is distinct from '0' or changed_day is null
    or changed_day->'current'->>'day' is distinct from e.corrected_work_date::text
    or changed_day->'current'->>'approvedRevision' is distinct from e.approval_version::text then return held; end if;
  t:=pg_catalog.clock_timestamp();
  select x.case_id into new_case from private.attendance_v2_month_close_cases x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.binding_version,x.mode_version,x.operator_id,x.read_grant,x.finalize_grant)
      =(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,c.binding_version,c.mode_version,auth.uid(),
        (scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint)
      and x.expires_at>t and x.recorded_at>=e.reopened_at order by x.recorded_at desc limit 1;
  if new_case is null then
    new_case:=private.record_attendance_v2_month_close_case(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,
      (scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint,c.office_label,t+interval '25 minutes');
    if new_case is null then return held; end if;
    -- The protected #221 intake event remains as historical custody. Record
    -- the actual browser principal/session separately for each new reseal.
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
      values(p_organization_id,auth.uid(),'attendance_v2.month_close.reseal_prepared','attendance_v2_month_close_case',
        new_case::text,auth.jwt()->>'session_id',new_case::text,'success',
        pg_catalog.jsonb_build_object('priorCaseId',c.case_id,'reopenReference',e.reference_id));
  end if;
  if private.attendance_v2_month_revision_scope(c,'attendance-finalize') is distinct from scope_pin then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',new_case);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

-- A navigation capability is independent of admission to any particular day.
-- It returns only a boolean from today's real dedicated grants, not historical
-- record existence, names, case IDs or a guessed owner role.
create function public.read_attendance_v2_own_correction_admission(p_organization_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare at_now timestamptz:=pg_catalog.clock_timestamp(); today date:=(at_now at time zone 'Asia/Tokyo')::date;
  scopes jsonb; item record; mode_pin bigint; chosen_day date; proof jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not private.attendance_v2_manual_initial_session_at(at_now) then return false; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.employer_id,q.version),'[]'::jsonb)
    into scopes from (select g.employer_id,g.version,g.binding_version,g.scope_from,g.scope_until
      from private.attendance_v2_privilege_events g where g.organization_id=p_organization_id and g.holder_actor_id=auth.uid()
        and g.kind='grant' and g.operation='attendance-request-own-correction' and g.relation='own' and g.scope_from<=today
        and (private.attendance_v2_privilege_current_event(g.version,at_now)).version=g.version
      order by g.employer_id,g.version limit 33) q;
  if pg_catalog.jsonb_array_length(scopes)>32 then return false; end if;
  for item in select distinct x.employer_id from pg_catalog.jsonb_to_recordset(scopes)
    as x(employer_id uuid,version bigint,binding_version bigint,scope_from date,scope_until date) order by x.employer_id loop
    perform 1 from private.attendance_v2_identity_employers x where x.employer_id=item.employer_id for share;
  end loop;
  select c.state_version into mode_pin from private.attendance_v2_office_controls c
    where c.organization_id=p_organization_id and c.mode='formal' for share;
  if mode_pin is null or not private.attendance_v2_manual_revision_browser(p_organization_id) then return false; end if;
  for item in select * from pg_catalog.jsonb_to_recordset(scopes)
    as x(employer_id uuid,version bigint,binding_version bigint,scope_from date,scope_until date) loop
    chosen_day:=least(today,item.scope_until-1);
    if chosen_day not between date '1000-01-01' and date '9999-12-30' or chosen_day<item.scope_from then continue; end if;
    proof:=private.attendance_v2_privilege_read_candidate(p_organization_id,item.employer_id,item.version,item.binding_version,
      'attendance-request-own-correction','own',chosen_day,chosen_day+1,mode_pin,today);
    if proof is not null and (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date=today
      and private.attendance_v2_manual_revision_browser(p_organization_id)
      and private.attendance_v2_privilege_read_candidate(p_organization_id,item.employer_id,item.version,item.binding_version,
        'attendance-request-own-correction','own',chosen_day,chosen_day+1,mode_pin,today) is not distinct from proof then return true; end if;
  end loop;
  return false;
exception when data_exception or serialization_failure or deadlock_detected then return false;
end $$;

revoke all on function private.attendance_v2_manual_binding_equivalent(bigint,bigint),
  private.attendance_v2_manual_initial_origin(private.attendance_v2_manual_initial_submissions),
  private.attendance_v2_manual_initial_origin_live(private.attendance_v2_manual_initial_submissions,timestamptz),
  private.attendance_v2_manual_initial_reviewed(private.attendance_v2_manual_initial_submissions),
  private.attendance_v2_manual_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz),
  private.attendance_v2_manual_revision_own_source(uuid,date),
  private.attendance_v2_manual_reseal_in_progress(private.attendance_v2_manual_initial_submissions),
  public.read_attendance_v2_own_correction_admission(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_correction_admission(uuid) to authenticated;
