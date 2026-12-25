-- #509 follow-up: current task card and bounded, admitted-only pagination.
-- 283 remains available unchanged. No new grant, source write or document bytes.
create function private.attendance_v2_additional_identity_task_card(p_organization_id uuid,v_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_source private.attendance_v2_additional_identity_sources%rowtype;
 v_case private.attendance_v2_additional_identity_cases%rowtype;
 v_issuer private.attendance_v2_identity_setup_issuers%rowtype;
 v_stage text;v_label text;v_state jsonb;v_card jsonb;v_signed boolean;v_reviewed boolean;
begin
    select * into v_source from private.attendance_v2_additional_identity_sources s
      where (s.organization_id,s.source_id)=(p_organization_id,v_id) and s.prior_person_id is null;
    if not found then return null; end if;
    select * into v_issuer from private.attendance_v2_identity_setup_issuers d where d.designation_id=v_source.designation_id;
    if not found then return null; end if;
    select * into v_case from private.attendance_v2_additional_identity_cases c where c.source_id=v_id;
    if v_case.case_id is not null and exists(select 1 from private.attendance_v2_identity_setup_consumptions c where c.decision_id=v_case.case_id) then return null; end if;
    v_signed:=exists(select 1 from private.attendance_v2_additional_identity_confirmations f
      where (f.case_id,f.stage,f.action_id,f.actor_id)=(v_case.case_id,'sign',v_case.sign_action_id,v_source.legal_actor_id));
    v_reviewed:=exists(select 1 from private.attendance_v2_additional_identity_confirmations f
      where (f.case_id,f.stage,f.action_id,f.actor_id)=(v_case.case_id,'review',v_case.review_action_id,v_issuer.reviewer_actor_id));
    v_stage:=case when v_actor=v_source.legal_actor_id and not v_signed then
       case when v_case.case_id is null then 'prepare' else 'sign' end
      when v_actor=v_issuer.reviewer_actor_id and v_signed and not v_reviewed then 'review'
      when v_actor=v_issuer.operator_actor_id and v_signed and v_reviewed then 'apply' end;
    if v_stage is null or private.attendance_v2_additional_identity_current(p_organization_id,v_id,
        case when v_stage='prepare' then 'sign' else v_stage end,v_case.case_id) is null then return null; end if;
    if v_stage in ('sign','review') then
      v_state:=public.read_attendance_v2_additional_identity_case(p_organization_id,v_case.case_id,v_stage);
      if v_state->>'state' is distinct from 'ready' then return null; end if;
    elsif v_stage='apply' and private.attendance_v2_identity_setup_review(p_organization_id,v_case.case_id) is null then return null; end if;
    select pg_catalog.btrim(s.name) into v_label from public.staffs s
      where (s.organization_id,s.id,s.user_id)=(p_organization_id,v_source.legacy_staff_id,v_source.target_actor_id)
        and s.deleted_at is null and s.archived_at is null;
    if v_label is null or char_length(v_label) not between 1 and 100 or v_label~'[[:cntrl:]]'
      or private.attendance_v2_additional_identity_current(p_organization_id,v_id,
        case when v_stage='prepare' then 'sign' else v_stage end,v_case.case_id) is null then return null; end if;
    v_card:=pg_catalog.jsonb_build_object('stage',v_stage,'label',v_label,'expiresAt',v_source.expires_at,
      'effectiveFrom',pg_catalog.to_char(v_source.effective_from,'YYYY-MM-DD'),
      'effectiveUntil',pg_catalog.to_char(v_source.effective_until,'YYYY-MM-DD'))
      ||case when v_stage='prepare' then pg_catalog.jsonb_build_object('sourceId',v_id,'sourceVersion',v_source.source_version)
             else pg_catalog.jsonb_build_object('caseId',v_case.case_id) end;
    return v_card;
end $$;
create function public.list_attendance_v2_additional_identity_task_page(
 p_organization_id uuid,p_after_id uuid default null,p_after_stage text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid();v_at timestamptz;v_day date;v_after_source uuid;v_after_expiry timestamptz;
 v_candidates uuid[];v_admitted uuid[]:='{}'::uuid[];v_id uuid;v_card jsonb;v_cursor jsonb;
 v_tasks jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;v_more boolean:=false;v_witness_expires timestamptz;
begin
 if p_organization_id is null or v_actor is null or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or (p_after_id is null)<>(p_after_stage is null)
  or (p_after_stage is not null and p_after_stage not in ('prepare','sign','review','apply')) then return null;end if;
 v_at:=pg_catalog.clock_timestamp();v_day:=(v_at at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return null;end if;
 -- The prior page may have been consumed/expired or role changed. An opaque
 -- cursor isn't a capability. Resolve then repeat the actual card admission.
 if p_after_id is not null then
  select s.source_id,s.expires_at into v_after_source,v_after_expiry
    from private.attendance_v2_additional_identity_sources s
    join private.attendance_v2_identity_setup_issuers d on d.designation_id=s.designation_id
    left join private.attendance_v2_additional_identity_cases c on c.source_id=s.source_id
    where s.organization_id=p_organization_id and s.prior_person_id is null and s.expires_at>v_at
      and (s.recorded_at at time zone 'Asia/Tokyo')::date=v_day
      and not exists(select 1 from private.attendance_v2_additional_identity_source_withdrawals w where w.source_id=s.source_id)
      and (c.case_id is null or not exists(select 1 from private.attendance_v2_identity_setup_consumptions k where k.decision_id=c.case_id))
      and ((p_after_stage='prepare' and s.source_id=p_after_id and c.case_id is null and v_actor=s.legal_actor_id)
        or (p_after_stage='sign' and c.case_id=p_after_id and v_actor=s.legal_actor_id
          and not exists(select 1 from private.attendance_v2_additional_identity_confirmations f where
            (f.case_id,f.stage,f.actor_id)=(c.case_id,'sign',s.legal_actor_id)))
        or (p_after_stage='review' and c.case_id=p_after_id and v_actor=d.reviewer_actor_id
          and exists(select 1 from private.attendance_v2_additional_identity_confirmations f where
            (f.case_id,f.stage,f.actor_id)=(c.case_id,'sign',s.legal_actor_id))
          and not exists(select 1 from private.attendance_v2_additional_identity_confirmations f where
            (f.case_id,f.stage,f.actor_id)=(c.case_id,'review',d.reviewer_actor_id)))
        or (p_after_stage='apply' and c.case_id=p_after_id and v_actor=d.operator_actor_id
          and exists(select 1 from private.attendance_v2_additional_identity_confirmations f where
            (f.case_id,f.stage,f.actor_id)=(c.case_id,'sign',s.legal_actor_id))
          and exists(select 1 from private.attendance_v2_additional_identity_confirmations f where
            (f.case_id,f.stage,f.actor_id)=(c.case_id,'review',d.reviewer_actor_id))));
  if v_after_source is null then return null;end if;
 end if;
 select pg_catalog.array_agg(q.source_id order by q.expires_at,q.source_id)
 into v_candidates from (
    select s.source_id,s.employer_id,s.human_ref,s.expires_at
    from private.attendance_v2_additional_identity_sources s
    join private.attendance_v2_identity_setup_issuers d on d.designation_id=s.designation_id
    left join private.attendance_v2_additional_identity_cases c on c.source_id=s.source_id
    where s.organization_id=p_organization_id and s.expires_at>v_at
      and (v_after_source is null or (s.expires_at,s.source_id)>(v_after_expiry,v_after_source))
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
    order by s.expires_at,s.source_id limit 121
 ) q;
 -- Bound expensive work to 121 potential cards. Every exposed entry and
 -- continuation is separately admitted. If the bound prevents proof that a
 -- continuation exists, hold rather than infer there are no remaining tasks.
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
  (select s.employer_id from private.attendance_v2_additional_identity_sources s
    where s.source_id=any(coalesce(v_candidates,'{}'::uuid[])) or s.source_id=v_after_source)
  order by e.employer_id for no key update;
 if p_after_id is not null then
  v_cursor:=private.attendance_v2_additional_identity_task_card(p_organization_id,v_after_source);
  if v_cursor is null or v_cursor->>'stage' is distinct from p_after_stage
    or coalesce(v_cursor->>'caseId',v_cursor->>'sourceId') is distinct from p_after_id::text then return null;end if;
 end if;
 foreach v_id in array coalesce(v_candidates,'{}'::uuid[]) loop
  v_card:=private.attendance_v2_additional_identity_task_card(p_organization_id,v_id);
  if v_card is null then continue;end if;
  if pg_catalog.jsonb_array_length(v_tasks)=20 then v_more:=true;exit;end if;
  v_admitted:=pg_catalog.array_append(v_admitted,v_id);
  v_tasks:=v_tasks||pg_catalog.jsonb_build_array(v_card);
 end loop;
 if not v_more and pg_catalog.cardinality(v_candidates)=121 then return null;end if;
 -- Re-admit all output cards, cursor and continuation witness. No dangling
 -- cursor or role/identity/session drift can pass the final projection.
 if v_more then
  if private.attendance_v2_additional_identity_task_card(p_organization_id,v_id) is distinct from v_card then return null;end if;
  v_witness_expires:=(v_card->>'expiresAt')::timestamptz;
  v_card:=v_tasks->19;
  v_next:=pg_catalog.jsonb_build_object('id',coalesce(v_card->>'caseId',v_card->>'sourceId'),'stage',v_card->>'stage');
 end if;
 for v_index in 1..pg_catalog.cardinality(v_admitted) loop
  if private.attendance_v2_additional_identity_task_card(p_organization_id,v_admitted[v_index]) is distinct from v_tasks->(v_index-1)
   then return null;end if;
 end loop;
 if v_after_source is not null and private.attendance_v2_additional_identity_task_card(p_organization_id,v_after_source) is distinct from v_cursor
  then return null;end if;
 v_at:=pg_catalog.clock_timestamp();
 if (v_at at time zone 'Asia/Tokyo')::date<>v_day or not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or exists(select 1 from pg_catalog.jsonb_array_elements(v_tasks) x where (x->>'expiresAt')::timestamptz<=v_at)
  or (v_after_source is not null and v_after_expiry<=v_at) or (v_more and v_witness_expires<=v_at)
 then return null;end if;
 if v_tasks='[]'::jsonb and p_after_id is null then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',v_tasks,'next',v_next);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_additional_identity_task_card(uuid,uuid),
 public.list_attendance_v2_additional_identity_task_page(uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_additional_identity_task_page(uuid,uuid,text) to authenticated;
