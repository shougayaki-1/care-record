-- #292. Also hold the interval from the V1 commit to the first V2
-- correction. Do not advertise a previously prepared or newly issuable
-- ticket on the strength of a reopened head alone.
create or replace function private.attendance_v2_month_reopen_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  old private.attendance_v2_month_close_artifacts%rowtype; h private.attendance_v2_close_heads%rowtype;
  ev private.attendance_v2_month_reopen_events%rowtype;
  scope_pin jsonb; decision_id uuid; decisions uuid[]:=array[]::uuid[];
  ready jsonb; manifest jsonb; changes jsonb; changed_day jsonb; summary jsonb; worker_label text;
begin
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_org,p_case);
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if scope_pin is null then return null; end if;
  select x.* into old from private.attendance_v2_month_close_artifacts x where x.case_id=c.case_id;
  if not found then return null; end if;
  select x.* into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
    =(p_org,c.worker_id,'attendance',c.period_start,old.period_end_exclusive);
  if not found or h.last_sealed_result_version<>old.result_version then return '{"status":"historical"}'::jsonb; end if;
  if h.state='reopened' then
    select * into ev from private.attendance_v2_month_reopen_events x where x.reopened_head_version=h.head_version and x.prior_result_version=old.result_version;
    if not found or private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin then return null; end if;
    if p_write then perform private.attendance_v2_dependency_lock(p_org); end if;
    manifest:=private.attendance_v2_month_close_manifest(c);
    if manifest->>'missingDays' is distinct from '0' then return '{"status":"held"}'::jsonb; end if;
    changes:=private.attendance_v2_reseal_changes(old.days,manifest->'days');
    if changes is null then return '{"status":"held"}'::jsonb; end if;
    if private.attendance_v2_reseal_changes_match(changes,ev) is true
      and private.attendance_v2_recovery_current(ev,null) is true
    then return pg_catalog.jsonb_build_object('status','reopened','periodStart',c.period_start,'referenceId',ev.reference_id); end if;
    decision_id:=(private.attendance_v2_recovery_proposal(ev,changes)->>'decisionId')::uuid;
    if decision_id is null then return '{"status":"held"}'::jsonb; end if;
    ready:=pg_catalog.jsonb_build_object('recovery',true,'decisionId',decision_id,
      'changes',private.attendance_v2_reseal_summary(changes));
  else
    if h.state<>'finalized' or (h.active_result_version,h.head_version) is distinct from (old.result_version,old.head_version)
      then return null; end if;
    manifest:=private.attendance_v2_month_close_manifest(c);
    if manifest->>'missingDays' is distinct from '0' then return '{"status":"held"}'::jsonb; end if;
    changes:=private.attendance_v2_reseal_changes(old.days,manifest->'days');
    if changes is null or (pg_catalog.jsonb_array_length(changes)>1
      and private.attendance_v2_reseal_legacy_reserved(old.result_version))
    then return '{"status":"held"}'::jsonb; end if;
    for changed_day in select x.d from pg_catalog.jsonb_array_elements(changes) x(d) loop
      decision_id:=private.attendance_v2_reseal_decision(c,changed_day,old.sealed_at);
      if decision_id is null or decision_id=any(decisions) then return '{"status":"held"}'::jsonb; end if;
      decisions:=pg_catalog.array_append(decisions,decision_id);
    end loop;
    summary:=private.attendance_v2_reseal_summary(changes);
    if pg_catalog.cardinality(decisions)=1 then
      ready:=(summary->0)||pg_catalog.jsonb_build_object('decisionId',decisions[1]);
    else
      -- A separate reauthentication target for this precise decision set.
      -- Neither an old single-day proof nor a subset can authorize it.
      decision_id:=extensions.uuid_generate_v5(c.case_id,private.attendance_v2_month_close_hash(
        pg_catalog.jsonb_build_array('month-reopen',h.head_version,decisions,changes)));
      ready:=pg_catalog.jsonb_build_object('changes',summary,'decisionId',decision_id);
    end if;
  end if;
  select pg_catalog.btrim(s.name) into worker_label from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(p_org,ar.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null for share of s;
  if worker_label is null or char_length(worker_label) not between 1 and 100 or worker_label ~ '[[:cntrl:]]' then return null; end if;
  if private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin then return null; end if;
  return ready||pg_catalog.jsonb_build_object('status','ready','periodStart',c.period_start,'officeLabel',c.office_label,
    'workerLabel',worker_label,'reviewId',c.case_id,'headVersion',h.head_version,'resultVersion',old.result_version,
    'canReauthenticateWithPassword',public.current_user_has_password(),
    'pin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,h.head_version,scope_pin,ready,manifest)));
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.attendance_v2_month_revision_queue_page(p_org uuid,p_period_start date,p_after_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  reopening private.attendance_v2_month_reopen_events%rowtype;
  old_days jsonb; manifest jsonb; changes jsonb;
  k record; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; role_name text; opts jsonb:='[]'::jsonb;
  admitted integer:=0; authorized boolean:=false; finish date; today date; worker_label text;
  cursor_employer uuid; cursor_state text; last_admitted uuid; next_case uuid;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01' or extract(day from p_period_start)<>1
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  finish:=(p_period_start+interval '1 month')::date;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  if finish>today then return null; end if;

  -- A cursor is valid only for a currently authorized case in this exact
  -- workspace/month. Never accept arbitrary org/employer ordering markers.
  if p_after_case_id is not null then
    select x.* into c from private.attendance_v2_month_close_cases x
      where (x.organization_id,x.period_start,x.case_id)=(p_org,p_period_start,p_after_case_id);
    if not found then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then return null; end if;
    select h.state into cursor_state from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start)=(c.case_id,p_org,c.employer_id,p_period_start)
        and h.state in ('finalized','reopened');
    if not found then return null; end if;
    role_name:=private.attendance_v2_revision_role(c.case_id,cursor_state);
    if role_name is null or private.attendance_v2_month_revision_scope(c,role_name) is null then return null; end if;
    cursor_employer:=c.employer_id;
    authorized:=true;
  end if;

  -- The sorted candidate cursor is internal. Acquire employer locks in
  -- increasing order and check current exact detail AND action authority
  -- before counting a candidate. Stale or out-of-scope candidates do not
  -- contribute to a page, continuation, result or count.
  for k in select a.case_id,a.employer_id,h.state,a.result_version from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases registered on registered.case_id=a.case_id
    where a.organization_id=p_org and a.period_start=p_period_start and h.state in ('finalized','reopened')
      and (p_after_case_id is null or (a.employer_id,a.case_id)>(cursor_employer,p_after_case_id))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
        =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other')
        and g.active and g.operation=private.attendance_v2_revision_role(a.case_id,h.state)
        and p_period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.case_id loop

    select * into strict c from private.attendance_v2_month_close_cases x where x.case_id=k.case_id;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then continue; end if;
    -- The ordered candidate SELECT may predate this employer lock. Verify
    -- its exact active lineage and role again before counting or paging it.
    perform 1 from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start,a.result_version,h.state)
        =(k.case_id,p_org,c.employer_id,p_period_start,k.result_version,k.state);
    if not found then continue; end if;
    role_name:=private.attendance_v2_revision_role(c.case_id,k.state);
    scope_pin:=private.attendance_v2_month_revision_scope(c,role_name);
    if role_name is null or scope_pin is null then continue; end if;
    authorized:=true;
    admitted:=admitted+1;
    -- Only verified candidates consume the 20-case page budget; at most 20
    -- expensive day-manifest checks per page. The returned continuation is
    -- the last verified candidate, not the raw lookahead or an unauthorized ID.
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=c.case_id;
    if role_name='attendance-reopen' then
      if private.attendance_v2_month_reopen_state(p_org,c.case_id,false)->>'status' is distinct from 'ready' then continue; end if;
    else
      -- Same complete-day predicate as discovery and preparation. A native
      -- V1 change precedes the first correction receipt on a reopened month.
      select e.* into reopening from private.attendance_v2_month_reopen_events e
        join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
        where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.mode_version,e.prior_result_version)
          =(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,c.mode_version,k.result_version);
      if not found then continue; end if;
      select a.days into old_days from private.attendance_v2_month_close_artifacts a
        where (a.case_id,a.result_version)=(c.case_id,k.result_version);
      manifest:=private.attendance_v2_month_close_manifest(c);
      changes:=private.attendance_v2_reseal_changes(old_days,manifest->'days');
      if manifest->>'missingDays' is distinct from '0' or changes is null
        or private.attendance_v2_reseal_changes_match(changes,reopening) is not true
        or private.attendance_v2_recovery_current(reopening,null) is not true then continue; end if;
    end if;
    select pg_catalog.btrim(st.name) into worker_label from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
      join public.staffs st on (st.organization_id,st.id)=(p_org,ar.legacy_staff_id)
      where b.version=c.binding_version and st.deleted_at is null and st.archived_at is null for share of st;
    if worker_label is null or char_length(worker_label) not between 1 and 100 or worker_label ~ '[[:cntrl:]]'
      or private.attendance_v2_month_revision_scope(c,role_name) is distinct from scope_pin then return null; end if;
    opts:=opts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',c.case_id,'workerLabel',worker_label,'officeLabel',c.office_label,
      'operation',case when k.state='finalized' then 'reopen' when role_name='attendance-reopen' then 'recover' else 'reclose' end));
  end loop;
  if not authorized or not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',opts,'nextCaseId',next_case);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.attendance_v2_month_close_state(p_org uuid,p_case uuid,p_writing boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; h private.attendance_v2_close_heads%rowtype;
  reopening private.attendance_v2_month_reopen_events%rowtype;
  approved_changes jsonb;
  v jsonb; auth_pin jsonb; finish date; label text; display_days jsonb;
begin
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_month_close_cases q
    where (q.organization_id,q.case_id,q.operator_id)=(p_org,p_case,auth.uid());
  if not found then return null; end if;
  if p_writing then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  auth_pin:=private.attendance_v2_month_close_grants(c);
  if auth_pin is null then return null; end if;
  finish:=(c.period_start+interval '1 month')::date;
  select * into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
      =(p_org,c.worker_id,'attendance',c.period_start,finish);
  -- #203's primary key predates an office/employer column. Never adopt an
  -- unknown prior scope or disclose a result that belongs to another office.
  if h.head_version is not null and
    (h.last_sealed_result_version is null or not exists(select 1 from private.attendance_v2_month_close_artifacts x where
      (x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive)
        =(h.last_sealed_result_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,finish)))
  then return '{"status":"held"}'::jsonb; end if;
  if h.state='finalized' then
    if private.read_attendance_v2_confirmed_month_artifact(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,h.active_result_version)
      is null or private.attendance_v2_month_close_grants(c) is distinct from auth_pin then return '{"status":"held"}'::jsonb; end if;
    return '{"status":"finalized"}'::jsonb;
  end if;
  if pg_catalog.clock_timestamp()>=c.expires_at then return '{"status":"held"}'::jsonb; end if;
  v:=private.attendance_v2_month_close_manifest(c);
  if v is null then return '{"status":"held"}'::jsonb; end if;
  -- A ticket prepared before the new review may still have time left.
  -- Do not display a ready action (or consume a proof) on that ticket.
  if h.state='reopened' then
    select e.* into reopening from private.attendance_v2_month_reopen_events e
      where e.reopened_head_version=h.head_version and e.prior_result_version=h.last_sealed_result_version
        and (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.mode_version)
          =(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.mode_version);
    if not found then return '{"status":"held"}'::jsonb; end if;
      select private.attendance_v2_reseal_changes(a.days,v->'days') into approved_changes
        from private.attendance_v2_month_close_artifacts a where a.result_version=reopening.prior_result_version;
      if v->>'missingDays' is distinct from '0' or approved_changes is null
        or private.attendance_v2_reseal_changes_match(approved_changes,reopening) is not true
        or private.attendance_v2_recovery_current(reopening,c.recorded_at) is not true
      then return '{"status":"held"}'::jsonb; end if;
  end if;
  select pg_catalog.btrim(s.name) into label from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(c.organization_id,ar.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null;
  if label is null or char_length(label) not between 1 and 100 or label ~ '[[:cntrl:]]'
    or private.attendance_v2_month_close_grants(c) is distinct from auth_pin
    or pg_catalog.clock_timestamp()>=c.expires_at then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('day',d->'day','state',d->'state',
    'confirmedWorkedSeconds',d->'confirmedWorkedSeconds') order by ord) into display_days
    from pg_catalog.jsonb_array_elements(v->'days') with ordinality days(d,ord);
  return pg_catalog.jsonb_build_object('status',case when v->>'missingDays'='0' then 'ready' else 'incomplete' end,
    'caseId',c.case_id,'reviewId',c.review_id,'periodStart',c.period_start,'periodEndExclusive',finish,
    'workerLabel',label,'officeLabel',c.office_label,'expiresAt',c.expires_at,'days',display_days,
    'missingDays',v->'missingDays','confirmedWorkedSeconds',v->'confirmedWorkedSeconds',
    'candidateRevision',case when v->>'missingDays'='0' then
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,h.head_version,auth_pin,v)) end,
    'canReauthenticateWithPassword',public.current_user_has_password());
exception when serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_month_reopen_state(uuid,uuid,boolean),
  private.attendance_v2_month_revision_queue_page(uuid,date,uuid),
  private.attendance_v2_month_close_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
