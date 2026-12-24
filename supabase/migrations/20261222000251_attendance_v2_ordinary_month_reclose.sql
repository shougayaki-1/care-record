-- #292/#455: explicit attendance-only reopening. The old seal, manifests,
-- payroll snapshots and exported bytes stay immutable and independent.
create table private.attendance_v2_month_reopen_events (
  reference_id uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
  period_start date not null, period_end_exclusive date not null,
  prior_result_version bigint not null unique references private.attendance_v2_month_close_artifacts(result_version),
  prior_head_version bigint not null, reopened_head_version bigint not null unique,
  approval_version bigint not null references private.attendance_v2_manual_revision_events(version),
  corrected_work_date date not null,
  mode_version bigint not null, binding_version bigint not null,
  actor_id uuid not null, read_grant_version bigint not null, reopen_grant_version bigint not null,
  reason text not null check (reason=pg_catalog.btrim(reason) and char_length(reason) between 1 and 500
    and octet_length(reason)<=2000 and reason !~ '[[:cntrl:]]'),
  reopened_at timestamptz not null,
  check (corrected_work_date>=period_start and corrected_work_date<period_end_exclusive),
  check (reopened_head_version>prior_head_version and read_grant_version<>reopen_grant_version)
);
create table private.attendance_v2_month_reseal_links (
  result_version bigint primary key references private.attendance_v2_month_close_artifacts(result_version),
  reopen_reference uuid not null unique references private.attendance_v2_month_reopen_events(reference_id),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
  period_start date not null
);
alter table private.attendance_v2_month_reopen_events enable row level security;
alter table private.attendance_v2_month_reopen_events force row level security;
alter table private.attendance_v2_month_reseal_links enable row level security;
alter table private.attendance_v2_month_reseal_links force row level security;
revoke all on private.attendance_v2_month_reopen_events,private.attendance_v2_month_reseal_links
  from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_month_reopen_events_immutable before update or delete or truncate on private.attendance_v2_month_reopen_events
  for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_month_reseal_links_immutable before update or delete or truncate on private.attendance_v2_month_reseal_links
  for each statement execute function private.attendance_v2_privilege_immutable();

-- Distinct authority for reopening versus closing, both require the exact
-- independent detail grant. No role fallback, no automatic escalation.
create function private.attendance_v2_month_revision_scope(
  c private.attendance_v2_month_close_cases,p_operation text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare read_pin bigint; act_pin bigint; read_proof jsonb; act_proof jsonb; today date; finish date; n bigint;
begin
  if p_operation not in ('attendance-reopen','attendance-finalize') or not private.attendance_v2_manual_revision_browser(c.organization_id)
    then return null; end if;
  perform 1 from private.attendance_v2_office_controls m where
    (m.organization_id,m.state_version,m.mode)=(c.organization_id,c.mode_version,'formal') for share;
  if not found then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  finish:=(c.period_start+interval '1 month')::date;
  if finish>today then return null; end if;
  select count(*),min(g.version) into n,read_pin from private.attendance_v2_privilege_events g
    where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.operation,g.relation)
      =(c.organization_id,c.employer_id,c.binding_version,auth.uid(),'grant','attendance-view-detail','other')
      and g.active and c.period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version);
  if n<>1 then return null; end if;
  select count(*),min(g.version) into n,act_pin from private.attendance_v2_privilege_events g
    where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.operation,g.relation)
      =(c.organization_id,c.employer_id,c.binding_version,auth.uid(),'grant',p_operation,'other')
      and g.active and c.period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version);
  if n<>1 then return null; end if;
  read_proof:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,read_pin,c.binding_version,
    'attendance-view-detail','other',c.period_start,finish,c.mode_version,today);
  act_proof:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,act_pin,c.binding_version,
    p_operation,'other',c.period_start,finish,c.mode_version,today);
  if read_proof is null or act_proof is null
    or read_proof->'designationVersion' is distinct from act_proof->'designationVersion'
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today
    or not private.attendance_v2_manual_revision_browser(c.organization_id) then return null; end if;
  return pg_catalog.jsonb_build_object('readVersion',read_pin,'actionVersion',act_pin,'readProof',read_proof,'actionProof',act_proof);
end $$;

-- This entry point supports exactly one approved changed workday. A second
-- changed or missing day requires a new review; never unseal from a partial
-- comparison or silently attach a different approval to the resulting seal.
create function private.attendance_v2_single_reseal_day(p_old jsonb,p_current jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare n integer; differences integer; result jsonb;
begin
  if pg_catalog.jsonb_typeof(p_old) is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_current) is distinct from 'array' then return null; end if;
  n:=pg_catalog.jsonb_array_length(p_old);
  if n not between 28 and 31 or n<>pg_catalog.jsonb_array_length(p_current) then return null; end if;
  if exists(select 1
    from pg_catalog.jsonb_array_elements(p_old) with ordinality o(item,i)
    join pg_catalog.jsonb_array_elements(p_current) with ordinality c(item,i) using(i)
    where o.item->>'day' is null or o.item->>'day' is distinct from c.item->>'day') then return null; end if;
  select count(*) into differences
    from pg_catalog.jsonb_array_elements(p_old) with ordinality o(item,i)
    join pg_catalog.jsonb_array_elements(p_current) with ordinality c(item,i) using(i)
    where o.item is distinct from c.item;
  if differences<>1 then return null; end if;
  select pg_catalog.jsonb_build_object('previous',o.item,'current',c.item) into result
    from pg_catalog.jsonb_array_elements(p_old) with ordinality o(item,i)
    join pg_catalog.jsonb_array_elements(p_current) with ordinality c(item,i) using(i)
    where o.item is distinct from c.item and o.item->>'state'='work' and c.item->>'state'='work'
      and o.item->'approvedRevision' is distinct from c.item->'approvedRevision';
  return result;
end $$;

-- Recognize a current approved correction to a day in the previous seal.
-- An initial review/V1/unknown status cannot act as reopen evidence.
create function private.attendance_v2_month_reopen_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  old private.attendance_v2_month_close_artifacts%rowtype; h private.attendance_v2_close_heads%rowtype;
  ev private.attendance_v2_month_reopen_events%rowtype;
  scope_pin jsonb; approval private.attendance_v2_manual_revision_events%rowtype;
  ready jsonb; manifest jsonb; changed_day jsonb; current_day date; worker_label text; current_rev bigint;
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
    return pg_catalog.jsonb_build_object('status','reopened','periodStart',c.period_start,'referenceId',ev.reference_id);
  end if;
  if h.state<>'finalized' or (h.active_result_version,h.head_version) is distinct from (old.result_version,old.head_version)
    then return null; end if;
  manifest:=private.attendance_v2_month_close_manifest(c);
  changed_day:=private.attendance_v2_single_reseal_day(old.days,manifest->'days');
  if (manifest->>'missingDays') is distinct from '0' or changed_day is null then return '{"status":"held"}'::jsonb; end if;
  current_day:=(changed_day->'current'->>'day')::date;
  current_rev:=(changed_day->'current'->>'approvedRevision')::bigint;
  select v.* into approval from private.attendance_v2_manual_revision_events v
    join private.attendance_v2_manual_initial_submissions s on s.revision=v.initial_revision
    where v.version=current_rev and v.action='approve' and
    (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.binding_version,s.mode_version)
    =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.binding_version,c.mode_version);
  if not found then return '{"status":"held"}'::jsonb; end if;
  ready:=pg_catalog.jsonb_build_object('workDate',current_day,'approvalVersion',current_rev,
    'decisionId',approval.action_reference,'oldSeconds',changed_day->'previous'->'confirmedWorkedSeconds',
    'newSeconds',changed_day->'current'->'confirmedWorkedSeconds');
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

create function public.read_attendance_v2_month_reopen(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,false)
$$;

create function public.confirm_attendance_v2_month_reopen(
  p_organization_id uuid,p_case_id uuid,p_decision_id uuid,p_expected_pin text,p_proof text,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare stale constant jsonb:='{"status":"held"}'::jsonb; reopen_receipt jsonb; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; after_scope jsonb; new_head bigint; ref uuid; finish date;
begin
  if p_reason is null or p_reason<>pg_catalog.btrim(p_reason) or char_length(p_reason) not between 1 and 500
    or octet_length(p_reason)>2000 or p_reason ~ '[[:cntrl:]]' then return stale; end if;
  reopen_receipt:=private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,true);
  if reopen_receipt->>'status' is distinct from 'ready' or reopen_receipt->>'decisionId' is distinct from p_decision_id::text
    or reopen_receipt->>'pin' is distinct from p_expected_pin or reopen_receipt->'canReauthenticateWithPassword' is distinct from 'true'::jsonb
    then return stale; end if;
  select * into strict c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_organization_id,p_case_id);
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if scope_pin is null or not private.consume_attendance_v2_bound_reauth(
    'attendance_v2_privilege_decision',p_organization_id,p_decision_id,null,p_case_id,p_proof) then return stale; end if;
  if private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,true) is distinct from reopen_receipt then raise check_violation; end if;
  finish:=(c.period_start+interval '1 month')::date;
  update private.attendance_v2_close_heads h set state='reopened',active_result_version=null where
    (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.state,h.head_version,h.active_result_version)
    =(p_organization_id,c.worker_id,'attendance',c.period_start,finish,'finalized',(reopen_receipt->>'headVersion')::bigint,(reopen_receipt->>'resultVersion')::bigint)
  returning h.head_version into new_head;
  if new_head is null then raise check_violation; end if;
  insert into private.attendance_v2_month_reopen_events(organization_id,employer_id,office_id,worker_id,period_start,period_end_exclusive,
    prior_result_version,prior_head_version,reopened_head_version,approval_version,corrected_work_date,mode_version,binding_version,
    actor_id,read_grant_version,reopen_grant_version,reason,reopened_at)
  values(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,finish,(reopen_receipt->>'resultVersion')::bigint,
    (reopen_receipt->>'headVersion')::bigint,new_head,(reopen_receipt->>'approvalVersion')::bigint,(reopen_receipt->>'workDate')::date,c.mode_version,c.binding_version,
    auth.uid(),(scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint,p_reason,pg_catalog.clock_timestamp())
  returning reference_id into ref;
  after_scope:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if after_scope is distinct from scope_pin then raise check_violation; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.month_close.reopened','attendance_v2_month_close_case',c.case_id::text,
    auth.jwt()->>'session_id',p_decision_id::text,'success',pg_catalog.jsonb_build_object('referenceId',ref,
      'priorResultVersion',reopen_receipt->'resultVersion','headVersion',new_head,'approvalVersion',reopen_receipt->'approvalVersion'));
  return pg_catalog.jsonb_build_object('status','reopened','referenceId',ref);
exception when data_exception or integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return stale;
end $$;

-- Separate queue for both real duties; browser inputs identify only a month.
-- Return no data or count to actors without either live operation.
create function public.list_attendance_v2_month_revisions(p_organization_id uuid,p_period_start date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare k record; c private.attendance_v2_month_close_cases%rowtype; s jsonb; role_name text; opts jsonb:='[]'::jsonb;
  checked integer:=0; authorized boolean:=false; finish date; today date; label text;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01' or extract(day from p_period_start)<>1
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  finish:=(p_period_start+interval '1 month')::date;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  if finish>today then return null; end if;
  for k in select a.case_id,h.state,a.result_version from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases registered on registered.case_id=a.case_id
    where a.organization_id=p_organization_id and a.period_start=p_period_start
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
        =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other')
        and g.active and g.operation=case h.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end
        and p_period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.case_id limit 21 loop
    checked:=checked+1;
    if checked>20 then return null; end if;
    select * into strict c from private.attendance_v2_month_close_cases x where x.case_id=k.case_id;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then continue; end if;
    role_name:=case k.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    s:=private.attendance_v2_month_revision_scope(c,role_name);
    if s is null then continue; end if;
    authorized:=true;
    if k.state='finalized' then
      if private.attendance_v2_month_reopen_state(p_organization_id,c.case_id,false)->>'status' is distinct from 'ready' then continue; end if;
    elsif not exists(select 1 from private.attendance_v2_month_reopen_events e
      join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
      where e.prior_result_version=k.result_version) then continue; end if;
    select pg_catalog.btrim(st.name) into label from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
      join public.staffs st on (st.organization_id,st.id)=(p_organization_id,ar.legacy_staff_id)
      where b.version=c.binding_version and st.deleted_at is null and st.archived_at is null for share of st;
    if label is null or char_length(label) not between 1 and 100 or label ~ '[[:cntrl:]]'
      or private.attendance_v2_month_revision_scope(c,role_name) is distinct from s then return null; end if;
    opts:=opts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',c.case_id,'workerLabel',label,'officeLabel',c.office_label,
      'operation',case k.state when 'finalized' then 'reopen' else 'reclose' end));
  end loop;
  if not authorized or not private.attendance_v2_manual_revision_browser(p_organization_id)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',opts);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

-- Derive a fresh normal 221 case from a reopened month, not from arbitrary
-- browser staff/role/period input. Existing 221 confirmation still requires
-- separate step-up, complete manifest and current exact approval versions.
create function public.prepare_attendance_v2_month_reseal(p_organization_id uuid,p_prior_case_id uuid)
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
  end if;
  if private.attendance_v2_month_revision_scope(c,'attendance-finalize') is distinct from scope_pin then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',new_case);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

-- 221 is still the sole producer of the new immutable attendance seal.
-- Link it atomically to our explicit prior reopen, not by numeric adjacency.
create function private.attendance_v2_record_reseal_link()
returns trigger language plpgsql security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype; old_days jsonb; changed_day jsonb;
begin
  select x.* into e from private.attendance_v2_month_reopen_events x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive,x.mode_version)
      =(new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start,new.period_end_exclusive,new.mode_version)
      and x.reopened_head_version<new.result_version
    order by x.reopened_head_version desc limit 1;
  if not found then return new; end if;
  if exists(select 1 from private.attendance_v2_month_reseal_links s where s.reopen_reference=e.reference_id) then raise check_violation; end if;
  select a.days into old_days from private.attendance_v2_month_close_artifacts a where a.result_version=e.prior_result_version;
  changed_day:=private.attendance_v2_single_reseal_day(old_days,new.days);
  if changed_day is null or changed_day->'current'->>'day' is distinct from e.corrected_work_date::text
    or changed_day->'current'->>'approvedRevision' is distinct from e.approval_version::text then raise check_violation; end if;
  insert into private.attendance_v2_month_reseal_links(result_version,reopen_reference,organization_id,employer_id,office_id,worker_id,period_start)
  values(new.result_version,e.reference_id,new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start);
  return new;
end $$;
create trigger attendance_v2_link_explicit_reseal after insert on private.attendance_v2_month_close_artifacts
  for each row execute function private.attendance_v2_record_reseal_link();

-- Called only inside an independently authorized payroll difference lane.
-- A historic tuple exactly mirrors 221's former verified payload, but is
-- deliberately not a substitute for the live confirmed-month reader.
create function private.read_attendance_v2_resealed_month_lineage(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_period_start date,p_prior_result_version bigint,p_current_result_version bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype; a private.attendance_v2_month_close_artifacts%rowtype;
  old_seal private.attendance_v2_sealed_results%rowtype; current_artifact jsonb; prior_artifact jsonb; changed_day jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or
    coalesce(p_current_result_version<=p_prior_result_version,true) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=p_employer for share;
  if not found then return null; end if;
  select x.* into e from private.attendance_v2_month_reopen_events x join private.attendance_v2_month_reseal_links l
    on l.reopen_reference=x.reference_id
    where (l.result_version,l.organization_id,l.employer_id,l.office_id,l.worker_id,l.period_start,x.prior_result_version)
    =(p_current_result_version,p_org,p_employer,p_office,p_worker,p_period_start,p_prior_result_version);
  if not found then return null; end if;
  current_artifact:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_worker,p_period_start,p_current_result_version);
  if current_artifact is null then return null; end if;
  select x.* into a from private.attendance_v2_month_close_artifacts x where
    (x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.head_version)
    =(p_prior_result_version,p_org,p_employer,p_office,p_worker,p_period_start,e.prior_head_version);
  if not found then return null; end if;
  select r.* into old_seal from private.attendance_v2_sealed_results r where
    (r.organization_id,r.staff_id,r.close_kind,r.period_start,r.period_end_exclusive,r.result_version)
    =(p_org,p_worker,'attendance',p_period_start,a.period_end_exclusive,p_prior_result_version);
  if not found or old_seal.mode_version is distinct from a.mode_version then return null; end if;
  changed_day:=private.attendance_v2_single_reseal_day(a.days,current_artifact->'days');
  if changed_day is null or changed_day->'current'->>'day' is distinct from e.corrected_work_date::text
    or changed_day->'current'->>'approvedRevision' is distinct from e.approval_version::text then return null; end if;
  prior_artifact:=pg_catalog.jsonb_build_object('organizationId',a.organization_id,'employerId',a.employer_id,'officeId',a.office_id,
    'staffId',a.worker_id,'periodStart',a.period_start,'periodEndExclusive',a.period_end_exclusive,'modeVersion',old_seal.mode_version,
    'headVersion',a.head_version,'resultVersion',old_seal.result_version,'inputRevision',old_seal.input_revision,'ruleRevision',old_seal.rule_revision,
    'resultRevision',old_seal.result_revision,'sourceRevision',old_seal.source_revision,'confirmedWorkedSeconds',old_seal.confirmed_worked_seconds,'days',a.days);
  return pg_catalog.jsonb_build_object('prior',prior_artifact,'current',current_artifact,'reopenReference',e.reference_id,
    'approvalVersion',e.approval_version,'correctedWorkDate',e.corrected_work_date);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_single_reseal_day(jsonb,jsonb),
  private.attendance_v2_month_revision_scope(private.attendance_v2_month_close_cases,text),
  private.attendance_v2_month_reopen_state(uuid,uuid,boolean),private.attendance_v2_record_reseal_link(),
  private.read_attendance_v2_resealed_month_lineage(uuid,uuid,uuid,uuid,date,bigint,bigint),
  public.read_attendance_v2_month_reopen(uuid,uuid),public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text),
  public.list_attendance_v2_month_revisions(uuid,date),public.prepare_attendance_v2_month_reseal(uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_month_reopen(uuid,uuid),
  public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text),
  public.list_attendance_v2_month_revisions(uuid,date),public.prepare_attendance_v2_month_reseal(uuid,uuid) to authenticated;
