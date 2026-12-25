-- #510/#284: current F2/F1 task discovery for existing protected decisions.
-- Never exposes the protected packet, alternate actor, reauth proof or rate.
create function private.attendance_v2_setup_task_card(p_org uuid,p_decision uuid,p_kind text,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_state jsonb;v_detail jsonb;v_label text;
begin
 if p_stage not in ('review','apply') then return null;end if;
 if p_kind in ('manual-issue','manual-revoke') then
  v_state:=private.attendance_v2_manual_grant_stage(p_org,p_decision,false);
  if v_state->>'status' is distinct from 'ready' or v_state->>'stage' is distinct from p_stage
   or v_state->>'decisionId' is distinct from p_decision::text
   or v_state->>'operation' is distinct from (case p_kind when 'manual-issue' then 'issue' else 'revoke' end)
  then return null;end if;
  v_detail:=v_state;
 elsif p_kind='payroll-setup' then
  v_state:=private.attendance_v2_payroll_setup_state(p_org,p_decision,p_stage='review',false);
  v_detail:=v_state->'review';
  if v_state->>'status' is distinct from 'ready' or v_detail->>'decisionId' is distinct from p_decision::text
   then return null;end if;
 else return null;end if;
 v_label:=v_detail->>'workerLabel';
 if v_label is null or v_label='対象者（登録名を確認できません）' or v_label<>pg_catalog.btrim(v_label)
   or char_length(v_label) not between 1 and 120 or v_label~'[[:cntrl:]]'
 then return null;end if;
 return pg_catalog.jsonb_build_object('kind',p_kind,'stage',p_stage,'decisionId',p_decision,'label',v_label,
  'expiresAt',v_detail->'expiresAt','effectiveFrom',v_detail->'scopeFrom','effectiveUntil',v_detail->'scopeUntil');
end $$;

-- All rows are already intake cases. This helper cannot prepare, approve,
-- apply or reauth them. Stage wrappers revalidate again on each actual page.
create function public.list_attendance_v2_ordinary_setup_tasks(
 p_organization_id uuid,p_include_payroll boolean default false,p_after_id uuid default null,
 p_after_kind text default null,p_after_stage text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_actor uuid:=auth.uid();v_at timestamptz;v_day date;v_after_expiry timestamptz;v_after_employer uuid;
 v_candidates jsonb;v_row jsonb;v_card jsonb;v_cursor jsonb;v_witness jsonb;v_tasks jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;
 v_more boolean:=false;
begin
 if p_organization_id is null or p_include_payroll is null or v_actor is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or (p_after_id is null)<>(p_after_kind is null) or (p_after_id is null)<>(p_after_stage is null)
   or (p_after_kind is not null and p_after_kind not in ('manual-issue','manual-revoke','payroll-setup'))
   or (p_after_stage is not null and p_after_stage not in ('review','apply'))
   or (not p_include_payroll and p_after_kind='payroll-setup') then return null;end if;
 v_at:=pg_catalog.clock_timestamp();v_day:=(v_at at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_manual_initial_session_at(v_at)
   or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return null;end if;
 if p_after_id is not null then
  if p_after_kind='payroll-setup' then
   select c.expires_at,c.employer_id into v_after_expiry,v_after_employer
    from private.attendance_v2_ordinary_payroll_setup_cases c where (c.organization_id,c.decision_id)=(p_organization_id,p_after_id)
     and c.expires_at>v_at and c.scope_from=v_day
     and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_receipts r where r.decision_id=c.decision_id)
     and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_sources t
       join private.attendance_v2_ordinary_payroll_setup_withdrawals w on w.source_key=t.source_key where t.decision_id=c.decision_id)
     and ((p_after_stage='review' and c.reviewer_id=v_actor and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews r where r.decision_id=c.decision_id))
       or (p_after_stage='apply' and c.operator_id=v_actor and exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews r where (r.decision_id,r.review_id,r.reviewer_id)=(c.decision_id,c.reviewer_ref,c.reviewer_id))));
  else
   select c.expires_at,c.employer_id into v_after_expiry,v_after_employer
    from private.attendance_v2_manual_grant_cases c where (c.organization_id,c.decision_id)=(p_organization_id,p_after_id)
     and 'manual-'||c.action_kind=p_after_kind and c.expires_at>v_at and (c.recorded_at at time zone 'Asia/Tokyo')::date=v_day
     and not exists(select 1 from private.attendance_v2_privilege_events e where e.decision_id=c.decision_id)
     and ((p_after_stage='review' and c.signer_actor_id=v_actor and not exists(select 1 from private.attendance_v2_manual_grant_reviews r where r.decision_id=c.decision_id))
       or (p_after_stage='apply' and c.responsible_actor_id=v_actor and exists(select 1 from private.attendance_v2_manual_grant_reviews r where (r.decision_id,r.signer_actor_id)=(c.decision_id,c.signer_actor_id))));
  end if;
  if v_after_expiry is null or v_after_employer is null then return null;end if;
 end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.expires,q.kind,q.id),'[]') into v_candidates
 from (
  select x.* from (
   select c.decision_id id,'manual-'||c.action_kind kind,c.employer_id employer,c.expires_at expires,
    case when c.signer_actor_id=v_actor then 'review' else 'apply' end stage
   from private.attendance_v2_manual_grant_cases c
   where c.organization_id=p_organization_id and c.expires_at>v_at and (c.recorded_at at time zone 'Asia/Tokyo')::date=v_day
    and not exists(select 1 from private.attendance_v2_privilege_events e where e.decision_id=c.decision_id)
    and ((c.signer_actor_id=v_actor and not exists(select 1 from private.attendance_v2_manual_grant_reviews r where r.decision_id=c.decision_id))
      or (c.responsible_actor_id=v_actor and exists(select 1 from private.attendance_v2_manual_grant_reviews r where (r.decision_id,r.signer_actor_id)=(c.decision_id,c.signer_actor_id))))
   union all
   select c.decision_id,'payroll-setup',c.employer_id,c.expires_at,
    case when c.reviewer_id=v_actor then 'review' else 'apply' end
   from private.attendance_v2_ordinary_payroll_setup_cases c
   where p_include_payroll and c.organization_id=p_organization_id and c.expires_at>v_at and c.scope_from=v_day
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_sources t
       join private.attendance_v2_ordinary_payroll_setup_withdrawals w on w.source_key=t.source_key where t.decision_id=c.decision_id)
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_receipts r where r.decision_id=c.decision_id)
    and ((c.reviewer_id=v_actor and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews r where r.decision_id=c.decision_id))
      or (c.operator_id=v_actor and exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews r where (r.decision_id,r.review_id,r.reviewer_id)=(c.decision_id,c.reviewer_ref,c.reviewer_id))))
  ) x where p_after_id is null or (x.expires,x.kind,x.id)>(v_after_expiry,p_after_kind,p_after_id)
  order by x.expires,x.kind,x.id limit 121
 ) q;
 -- Employer locks sorted globally across both workflows, before authoritative
 -- readers. Preserve existing SHARE readers and avoid upgrading a write lock.
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_after_employer or e.employer_id in
  (select (x->>'employer')::uuid from pg_catalog.jsonb_array_elements(v_candidates) x)
  order by e.employer_id for share;
 if p_after_id is not null then
  v_cursor:=private.attendance_v2_setup_task_card(p_organization_id,p_after_id,p_after_kind,p_after_stage);
  if v_cursor is null then return null;end if;
 end if;
 for v_row in select x from pg_catalog.jsonb_array_elements(v_candidates) x loop
  v_card:=private.attendance_v2_setup_task_card(p_organization_id,(v_row->>'id')::uuid,v_row->>'kind',v_row->>'stage');
  if v_card is null then continue;end if;
  if pg_catalog.jsonb_array_length(v_tasks)=20 then v_more:=true;v_witness:=v_card;exit;end if;
  v_tasks:=v_tasks||pg_catalog.jsonb_build_array(v_card);
 end loop;
 if not v_more and pg_catalog.jsonb_array_length(v_candidates)=121 then return null;end if;
 if v_more then
  v_card:=v_tasks->19;v_next:=pg_catalog.jsonb_build_object('id',v_card->>'decisionId','kind',v_card->>'kind','stage',v_card->>'stage');
  if private.attendance_v2_setup_task_card(p_organization_id,(v_witness->>'decisionId')::uuid,v_witness->>'kind',v_witness->>'stage')
   is distinct from v_witness then return null;end if;
 end if;
 for v_card in select x from pg_catalog.jsonb_array_elements(v_tasks) x loop
  if private.attendance_v2_setup_task_card(p_organization_id,(v_card->>'decisionId')::uuid,v_card->>'kind',v_card->>'stage')
   is distinct from v_card then return null;end if;
 end loop;
 if p_after_id is not null and private.attendance_v2_setup_task_card(p_organization_id,p_after_id,p_after_kind,p_after_stage)
  is distinct from v_cursor then return null;end if;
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
revoke all on function private.attendance_v2_setup_task_card(uuid,uuid,text,text),
 public.list_attendance_v2_ordinary_setup_tasks(uuid,boolean,uuid,text,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_ordinary_setup_tasks(uuid,boolean,uuid,text,text) to authenticated;
