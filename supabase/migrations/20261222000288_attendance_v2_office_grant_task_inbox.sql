-- #510: protected-source-admitted #210 issue/revoke tasks only. Existing
-- grant preparation, source intake, reviewer proof and effect writers stay.
create function private.attendance_v2_office_grant_task_card(p_org uuid,p_case uuid,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_state jsonb;c private.attendance_v2_office_grant_cases%rowtype;v_label text;
begin
 if p_stage not in ('review','apply') then return null;end if;
 v_state:=private.attendance_v2_office_grant_state(p_org,p_case);
 if v_state->>'status' is distinct from 'ready' or v_state->>'stage' is distinct from p_stage or v_state->>'caseId' is distinct from p_case::text then return null;end if;
 select * into c from private.attendance_v2_office_grant_cases q where (q.organization_id,q.case_id)=(p_org,p_case);
 if not found then return null;end if;
 v_label:=private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version);
 if v_label is null or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,
  (c.target_identity->>'assignmentVersion')::bigint,c.target_actor_id,pg_catalog.clock_timestamp(),false)
  is distinct from v_state->>'recipientLabel' then return null;end if;
 return pg_catalog.jsonb_build_object('id',p_case,'stage',p_stage,'officeLabel',v_label,'recipientLabel',v_state->'recipientLabel',
  'permission',v_state->'permission','action',v_state->'action','from',v_state->'validFrom',
  'until',v_state->'validUntil','expiresAt',v_state->'expiresAt');
end $$;

create function public.list_attendance_v2_office_grant_tasks(p_organization_id uuid,p_after_id uuid default null,p_after_stage text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_at timestamptz;v_day date;v_actor uuid:=auth.uid();v_after_expiry timestamptz;v_after_employer uuid;
 v_candidates jsonb;v_row jsonb;v_cursor jsonb;v_card jsonb;v_witness jsonb;v_tasks jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;v_more boolean:=false;
begin
 if p_organization_id is null or v_actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' or (p_after_id is null)<>(p_after_stage is null)
  or (p_after_stage is not null and p_after_stage not in ('review','apply')) then return null;end if;
 v_at:=pg_catalog.clock_timestamp();v_day:=(v_at at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_manual_initial_session_at(v_at)
   or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return null;end if;
 -- Resolve an admitted role-specific cursor before any employer lock or scan.
 if p_after_id is not null then
  select least(c.expires_at,s.expires_at),c.employer_id into v_after_expiry,v_after_employer
  from private.attendance_v2_office_grant_cases c
  join private.attendance_v2_office_grant_sources s on (s.case_id,s.organization_id,s.reviewer_person_id)=(c.case_id,c.organization_id,c.reviewer_person_id)
  where (c.organization_id,c.case_id)=(p_organization_id,p_after_id) and least(c.expires_at,s.expires_at)>v_at and s.admitted_at<=v_at
   and not exists(select 1 from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=s.source_id)
   and not exists(select 1 from private.attendance_v2_privilege_events e where e.decision_id=c.case_id)
   and ((p_after_stage='review' and c.reviewer_actor_id=v_actor and not exists(select 1 from private.attendance_v2_office_grant_confirmations a where a.case_id=c.case_id))
    or (p_after_stage='apply' and c.issuer_actor_id=v_actor and exists(select 1 from private.attendance_v2_office_grant_confirmations a where
      (a.case_id,a.source_id,a.source_version,a.reviewer_actor_id,a.reviewer_person_id)=(c.case_id,s.source_id,s.version,c.reviewer_actor_id,c.reviewer_person_id))));
  if v_after_expiry is null or v_after_employer is null then return null;end if;
 end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.expires,q.id),'[]') into v_candidates
 from (
  select c.case_id id,c.employer_id employer,least(c.expires_at,s.expires_at) expires,case when c.reviewer_actor_id=v_actor then 'review' else 'apply' end stage
  from private.attendance_v2_office_grant_cases c join private.attendance_v2_office_grant_sources s
   on (s.case_id,s.organization_id,s.reviewer_person_id)=(c.case_id,c.organization_id,c.reviewer_person_id)
  where c.organization_id=p_organization_id and least(c.expires_at,s.expires_at)>v_at and s.admitted_at<=v_at
   and (p_after_id is null or (least(c.expires_at,s.expires_at),c.case_id)>(v_after_expiry,p_after_id))
   and not exists(select 1 from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=s.source_id)
   and not exists(select 1 from private.attendance_v2_privilege_events e where e.decision_id=c.case_id)
   and ((c.reviewer_actor_id=v_actor and not exists(select 1 from private.attendance_v2_office_grant_confirmations a where a.case_id=c.case_id))
    or (c.issuer_actor_id=v_actor and exists(select 1 from private.attendance_v2_office_grant_confirmations a where
     (a.case_id,a.source_id,a.source_version,a.reviewer_actor_id,a.reviewer_person_id)=(c.case_id,s.source_id,s.version,c.reviewer_actor_id,c.reviewer_person_id))))
  order by least(c.expires_at,s.expires_at),c.case_id limit 121
 ) q;
 -- Existing #210 state uses NO KEY UPDATE. Acquire the same sorted lock
 -- shape once, after exact role/source prefilter, avoiding lock upgrades.
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_after_employer or e.employer_id in
  (select (x->>'employer')::uuid from pg_catalog.jsonb_array_elements(v_candidates) x)
  order by e.employer_id for no key update;
 if p_after_id is not null then
  v_cursor:=private.attendance_v2_office_grant_task_card(p_organization_id,p_after_id,p_after_stage);
  if v_cursor is null then return null;end if;
 end if;
 for v_row in select x from pg_catalog.jsonb_array_elements(v_candidates) x loop
  v_card:=private.attendance_v2_office_grant_task_card(p_organization_id,(v_row->>'id')::uuid,v_row->>'stage');
  if v_card is null then continue;end if;
  if pg_catalog.jsonb_array_length(v_tasks)=20 then v_more:=true;v_witness:=v_card;exit;end if;
  v_tasks:=v_tasks||pg_catalog.jsonb_build_array(v_card);
 end loop;
 if not v_more and pg_catalog.jsonb_array_length(v_candidates)=121 then return null;end if;
 if v_more then
  v_card:=v_tasks->19;v_next:=pg_catalog.jsonb_build_object('id',v_card->>'id','stage',v_card->>'stage');
  if private.attendance_v2_office_grant_task_card(p_organization_id,(v_witness->>'id')::uuid,v_witness->>'stage') is distinct from v_witness
    then return null;end if;
 end if;
 for v_card in select x from pg_catalog.jsonb_array_elements(v_tasks) x loop
  if private.attendance_v2_office_grant_task_card(p_organization_id,(v_card->>'id')::uuid,v_card->>'stage') is distinct from v_card then return null;end if;
 end loop;
 if p_after_id is not null and private.attendance_v2_office_grant_task_card(p_organization_id,p_after_id,p_after_stage) is distinct from v_cursor then return null;end if;
 v_at:=pg_catalog.clock_timestamp();
 if (v_at at time zone 'Asia/Tokyo')::date<>v_day or not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or exists(select 1 from pg_catalog.jsonb_array_elements(v_tasks) x where (x->>'expiresAt')::timestamptz<=v_at)
  or (p_after_id is not null and v_after_expiry<=v_at) or (v_more and (v_witness->>'expiresAt')::timestamptz<=v_at)
 then return null;end if;
 if v_tasks='[]' and p_after_id is null then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',v_tasks,'next',v_next);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_office_grant_task_card(uuid,uuid,text),
 public.list_attendance_v2_office_grant_tasks(uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_office_grant_tasks(uuid,uuid,text) to authenticated;
