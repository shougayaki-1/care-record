-- #509 role-specific ordinary additional-registration task discovery.
-- No new identity source or power: native 218 current/stage/read gates
-- verify every projected card, and existing routes recheck before acting.
create function public.list_attendance_v2_additional_identity_tasks(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid(); v_at timestamptz; v_day date;
  v_candidates uuid[]; v_source private.attendance_v2_additional_identity_sources%rowtype;
  v_case private.attendance_v2_additional_identity_cases%rowtype;
  v_issuer private.attendance_v2_identity_setup_issuers%rowtype;
  v_id uuid; v_stage text; v_label text; v_state jsonb;
  v_tasks jsonb:='[]'::jsonb; v_card jsonb; v_signed boolean; v_reviewed boolean;
begin
  if p_organization_id is null or v_actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  v_at:=pg_catalog.clock_timestamp();
  v_day:=(v_at at time zone 'Asia/Tokyo')::date;
  if not private.attendance_v2_manual_initial_session_at(v_at)
    or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id
      and p.deleted_at is null) then return null; end if;
  -- Role, source lifetime and incomplete stage prefilter before expensive
  -- native checks. Bound each read; do not emit unauthorized count/cursor.
  select pg_catalog.array_agg(q.source_id order by q.employer_id,q.human_ref,q.source_id)
  into v_candidates from (
    select s.source_id,s.employer_id,s.human_ref,s.expires_at
    from private.attendance_v2_additional_identity_sources s
    join private.attendance_v2_identity_setup_issuers d on d.designation_id=s.designation_id
    left join private.attendance_v2_additional_identity_cases c on c.source_id=s.source_id
    where s.organization_id=p_organization_id and s.expires_at>v_at
      and (s.recorded_at at time zone 'Asia/Tokyo')::date=v_day
      and s.prior_person_id is null
      and not exists(select 1 from private.attendance_v2_additional_identity_source_withdrawals w where w.source_id=s.source_id)
      and (c.case_id is null or not exists(select 1 from private.attendance_v2_identity_setup_consumptions k where k.decision_id=c.case_id))
      and (
        (v_actor=s.legal_actor_id and (c.case_id is null or not exists(select 1 from private.attendance_v2_additional_identity_confirmations f
          where (f.case_id,f.stage,f.actor_id)=(c.case_id,'sign',s.legal_actor_id))))
        or (v_actor=d.reviewer_actor_id and c.case_id is not null
          and exists(select 1 from private.attendance_v2_additional_identity_confirmations f where (f.case_id,f.stage,f.actor_id)=(c.case_id,'sign',s.legal_actor_id))
          and not exists(select 1 from private.attendance_v2_additional_identity_confirmations f where (f.case_id,f.stage,f.actor_id)=(c.case_id,'review',d.reviewer_actor_id)))
        or (v_actor=d.operator_actor_id and c.case_id is not null
          and exists(select 1 from private.attendance_v2_additional_identity_confirmations f where (f.case_id,f.stage,f.actor_id)=(c.case_id,'sign',s.legal_actor_id))
          and exists(select 1 from private.attendance_v2_additional_identity_confirmations f where (f.case_id,f.stage,f.actor_id)=(c.case_id,'review',d.reviewer_actor_id))))
    order by s.expires_at,s.source_id limit 60
  ) q;
  if v_candidates is null then return null; end if;
  -- 218's authoritative reader takes NO KEY UPDATE, not just SHARE.
  -- Match its lock order, then process exact immutable human references.
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
    (select s.employer_id from private.attendance_v2_additional_identity_sources s where s.source_id=any(v_candidates))
    order by e.employer_id for no key update;
  foreach v_id in array v_candidates loop
    exit when pg_catalog.jsonb_array_length(v_tasks)>=20;
    select * into v_source from private.attendance_v2_additional_identity_sources s
      where (s.organization_id,s.source_id)=(p_organization_id,v_id) and s.prior_person_id is null;
    if not found then continue; end if;
    select * into v_issuer from private.attendance_v2_identity_setup_issuers d where d.designation_id=v_source.designation_id;
    if not found then continue; end if;
    select * into v_case from private.attendance_v2_additional_identity_cases c where c.source_id=v_id;
    if v_case.case_id is not null and exists(select 1 from private.attendance_v2_identity_setup_consumptions c where c.decision_id=v_case.case_id) then continue; end if;
    v_signed:=exists(select 1 from private.attendance_v2_additional_identity_confirmations f
      where (f.case_id,f.stage,f.action_id,f.actor_id)=(v_case.case_id,'sign',v_case.sign_action_id,v_source.legal_actor_id));
    v_reviewed:=exists(select 1 from private.attendance_v2_additional_identity_confirmations f
      where (f.case_id,f.stage,f.action_id,f.actor_id)=(v_case.case_id,'review',v_case.review_action_id,v_issuer.reviewer_actor_id));
    v_stage:=case when v_actor=v_source.legal_actor_id and not v_signed then
       case when v_case.case_id is null then 'prepare' else 'sign' end
      when v_actor=v_issuer.reviewer_actor_id and v_signed and not v_reviewed then 'review'
      when v_actor=v_issuer.operator_actor_id and v_signed and v_reviewed then 'apply' end;
    if v_stage is null or private.attendance_v2_additional_identity_current(p_organization_id,v_id,
        case when v_stage='prepare' then 'sign' else v_stage end,v_case.case_id) is null then continue; end if;
    if v_stage in ('sign','review') then
      v_state:=public.read_attendance_v2_additional_identity_case(p_organization_id,v_case.case_id,v_stage);
      if v_state->>'state' is distinct from 'ready' then continue; end if;
    elsif v_stage='apply' and private.attendance_v2_identity_setup_review(p_organization_id,v_case.case_id) is null then continue; end if;
    select pg_catalog.btrim(s.name) into v_label from public.staffs s
      where (s.organization_id,s.id,s.user_id)=(p_organization_id,v_source.legacy_staff_id,v_source.target_actor_id)
        and s.deleted_at is null and s.archived_at is null;
    if v_label is null or char_length(v_label) not between 1 and 100 or v_label~'[[:cntrl:]]'
      or private.attendance_v2_additional_identity_current(p_organization_id,v_id,
        case when v_stage='prepare' then 'sign' else v_stage end,v_case.case_id) is null then continue; end if;
    v_card:=pg_catalog.jsonb_build_object('stage',v_stage,'label',v_label,'expiresAt',v_source.expires_at,
      'effectiveFrom',pg_catalog.to_char(v_source.effective_from,'YYYY-MM-DD'),
      'effectiveUntil',pg_catalog.to_char(v_source.effective_until,'YYYY-MM-DD'))
      ||case when v_stage='prepare' then pg_catalog.jsonb_build_object('sourceId',v_id,'sourceVersion',v_source.source_version)
             else pg_catalog.jsonb_build_object('caseId',v_case.case_id) end;
    v_tasks:=v_tasks||pg_catalog.jsonb_build_array(v_card);
  end loop;
  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date<>v_day or not private.attendance_v2_manual_initial_session_at(v_at)
    or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id
      and p.deleted_at is null) then return null; end if;
  select coalesce(pg_catalog.jsonb_agg(q.card order by (q.card->>'expiresAt')::timestamptz,q.ord),'[]'::jsonb)
    into v_tasks from pg_catalog.jsonb_array_elements(v_tasks) with ordinality q(card,ord)
    where (q.card->>'expiresAt')::timestamptz>v_at;
  if v_tasks='[]'::jsonb then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','tasks',v_tasks);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function public.list_attendance_v2_additional_identity_tasks(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_additional_identity_tasks(uuid) to authenticated;
