-- #291. Exclude inactive worker links before #680's bounded search for
-- a live witness. An archived V1 row can leave the native grant active.
-- This is a provisional filter only. Every worker or date disclosed still
-- needs #391's locked, current authority and the original final rechecks.
-- Do not prefilter the independent ambiguity checks in #391 itself.
create function private.attendance_v2_visit_duty_worker_candidates(
 p_org uuid,p_purpose text,p_day date,p_at timestamptz
) returns table(version bigint,employer_id uuid,subject_person_id uuid,office_id uuid,staff_id uuid,date_hint date)
language sql stable security invoker set search_path='' as $$
 select distinct g.version,g.employer_id,g.subject_person_id,b.office_id,b.staff_id,d.work_date
 from private.attendance_v2_privilege_events g
 join private.attendance_v2_office_controls m on
   (m.organization_id,m.state_version,m.mode)=(g.organization_id,g.mode_version,'formal')
 join private.attendance_v2_privilege_bindings b on
   (b.version,b.organization_id,b.employer_id,b.binding_kind)=(g.binding_version,p_org,g.employer_id,'worker')
 -- #330 fixes the assigned actor and worker at the independent intake.
 -- Its admission expiry is not a deadline for an applied binding.
 join private.attendance_v2_worker_binding_case_applications x on x.binding_version=b.version
 join private.attendance_v2_worker_binding_cases c on
   (c.case_id,c.action,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.worker_person_id,c.assignment_version,c.employment_version)=
   (x.case_id,'issue',p_org,b.employer_id,b.office_id,b.staff_id,g.subject_person_id,b.assignment_version,b.employment_version)
 join private.attendance_v2_identity_revisions a on
   (a.version,a.organization_id,a.employer_id,a.staff_id,a.kind,a.state)=
   (b.assignment_version,p_org,b.employer_id,b.staff_id,'assignment','approved')
 join public.staffs s on (s.organization_id,s.id,s.user_id)=(p_org,a.legacy_staff_id,c.worker_actor_id)
   and s.deleted_at is null and s.archived_at is null
 join private.attendance_v2_office_source_revisions r on
   (r.organization_id,r.employer_id,r.office_id,r.source_selection)=(p_org,b.employer_id,b.office_id,'care_records')
 -- A null day requests the latest possible hint per current source interval.
 cross join lateral (select least(g.scope_until-1,b.valid_until-1,r.effective_until-1,
     (p_at at time zone 'Asia/Tokyo')::date-1,date '9999-11-30') as last_day) h
 cross join lateral (select coalesce(p_day,h.last_day) as work_date) d
 where (g.organization_id,g.holder_actor_id,g.kind,g.operation)=(p_org,auth.uid(),'grant',p_purpose)
   and g.relation=case p_purpose when 'attendance-visit-duty-view-own' then 'own'
     when 'attendance-visit-duty-confirm' then 'other' end
   and (s.user_id=auth.uid())=(g.relation='own')
   and d.work_date between greatest(g.scope_from,b.valid_from,r.effective_from,date '1000-01-01') and h.last_day
   and not exists(select 1 from private.attendance_v2_office_source_revisions n where n.supersedes_revision=r.revision)
   and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
   and (private.attendance_v2_privilege_current_event(g.version,p_at)).version=g.version
   and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
   and private.attendance_v2_ordinary_active_member(p_org,s.user_id,p_at)
$$;
revoke all on function private.attendance_v2_visit_duty_worker_candidates(uuid,text,date,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- The same prefilter applies before the pending scan and cursor validation.
create or replace function private.attendance_v2_visit_review_positions(p_org uuid,p_day date,p_at timestamptz)
returns table(employer uuid,subject uuid,grant_version bigint,head_id uuid,pending boolean,marker text)
language sql stable security invoker set search_path='' as $$
 select g.employer_id,g.subject_person_id,g.version,d.declaration_id,r.declaration_id is null,
   private.attendance_v2_month_close_hash(jsonb_build_array(
    'visit-review-page-v1',auth.uid(),auth.jwt()->>'session_id',p_org,p_day,g.version,d.declaration_id))
 from private.attendance_v2_visit_duty_worker_candidates(p_org,'attendance-visit-duty-confirm',p_day,p_at) g
 cross join lateral (
   select x.declaration_id from private.attendance_v2_visit_duty_declarations x
   where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=
     (p_org,g.employer_id,g.office_id,g.staff_id,p_day)
   order by x.revision desc limit 1
 ) d
 left join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
$$;

revoke all on function private.attendance_v2_visit_review_positions(uuid,date,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- Preserve #680's response and page/anchor checks, including the 200-head
-- budget. Only the empty-page witness query changes here.
create or replace function public.read_attendance_v2_visit_duty_review_page(
 p_organization_id uuid,p_work_date date,p_after text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 t timestamptz:=clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 denied constant jsonb:='{"status":"denied"}'::jsonb;held constant jsonb:='{"status":"held"}'::jsonb;
 cursor_employer uuid;cursor_subject uuid;cursor_grant bigint;cursor_head uuid;
 pos record;sample jsonb;checked jsonb:='[]'::jsonb;tasks jsonb:='[]'::jsonb;last_marker text;continuation text;
 seen integer:=0;empty_proof jsonb;
begin
 if p_organization_id is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
   or p_work_date is null or p_work_date not between date '1000-01-01' and least(today-1,date '9999-11-30')
   or (p_after is not null and p_after!~'^[a-f0-9]{64}$')
   or private.attendance_v2_manual_initial_session_at(t) is not true then return denied; end if;
 if p_after is not null then
   select x.employer,x.subject,x.grant_version,x.head_id into strict cursor_employer,cursor_subject,cursor_grant,cursor_head
   from private.attendance_v2_visit_review_positions(p_organization_id,p_work_date,t) x where x.marker=p_after;
   sample:=private.attendance_v2_visit_review_sample(p_organization_id,p_work_date,cursor_grant,cursor_head,true);
   if sample is null then return denied; end if;
   checked:=jsonb_build_array(sample);
 end if;

 -- A missing or already reviewed head consumes no page budget. The
 -- lookahead must pass the same checks, but never leaves this statement.
 for pos in
   select x.* from private.attendance_v2_visit_review_positions(p_organization_id,p_work_date,t) x
   where x.pending and (p_after is null or
     (x.employer,x.subject,x.grant_version)>(cursor_employer,cursor_subject,cursor_grant))
   order by x.employer,x.subject,x.grant_version limit 201
 loop
   seen:=seen+1;
   -- No partial result, and no distinct overflow signal for an actor
   -- whose provisional grants all fail the current authority check.
   if seen>200 then return denied; end if;
   sample:=private.attendance_v2_visit_review_sample(p_organization_id,p_work_date,pos.grant_version,pos.head_id,false);
   if sample is null then continue; end if;
   if private.attendance_v2_visit_review_sample(p_organization_id,p_work_date,pos.grant_version,pos.head_id,false)
     is distinct from sample then return held; end if;
   checked:=checked||jsonb_build_array(sample);
   if jsonb_array_length(tasks)=20 then continuation:=last_marker;exit;end if;
   tasks:=tasks||jsonb_build_array(sample->'task');
   last_marker:=pos.marker;
 end loop;

 -- Empty is available only to an actual reviewer for the selected day.
 -- An authenticated cursor already supplies such a proof.
 if jsonb_array_length(checked)=0 then
   for pos in select g.version from private.attendance_v2_visit_duty_worker_candidates(
     p_organization_id,'attendance-visit-duty-confirm',p_work_date,t) g
    order by g.employer_id,g.subject_person_id,g.version limit 40
   loop
     empty_proof:=private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,
        'attendance-visit-duty-confirm',pos.version,false);
     exit when empty_proof is not null;
   end loop;
   if empty_proof is null or private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,
       'attendance-visit-duty-confirm',(empty_proof->>'grant')::bigint,false) is distinct from empty_proof
   then return denied; end if;
 end if;
 for sample in select value from jsonb_array_elements(checked) loop
   if private.attendance_v2_visit_review_sample(p_organization_id,p_work_date,
        (sample->'task'->>'grantVersion')::bigint,(sample->'task'->'current'->>'id')::uuid,(sample->>'anchor')::boolean)
       is distinct from sample then return held; end if;
 end loop;
 if (clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
   or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return denied; end if;
 return jsonb_build_object('status','ready','workDate',p_work_date,'tasks',tasks,'next',continuation);
exception when no_data_found or too_many_rows then return denied;
 when data_exception or serialization_failure or deadlock_detected then return held;
end $$;
revoke all on function public.read_attendance_v2_visit_duty_review_page(uuid,date,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_visit_duty_review_page(uuid,date,text) to authenticated;

-- A date hint needs one current witness per purpose, not a list of all
-- reviewers. Search newest dates first, with separate budgets. A large
-- review assignment must not suppress an otherwise authorized own entry.
create or replace function public.read_attendance_v2_visit_duty_navigation(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 t timestamptz:=clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 purpose text;candidate record;a jsonb;own_date date;admin_date date;own_pin jsonb;admin_pin jsonb;
begin
 if p_organization_id is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or private.attendance_v2_manual_initial_session_at(t) is not true
 then return '{"status":"denied"}'::jsonb; end if;
 foreach purpose in array array['attendance-visit-duty-view-own','attendance-visit-duty-confirm'] loop
   for candidate in
    select g.version,g.date_hint from private.attendance_v2_visit_duty_worker_candidates(
      p_organization_id,purpose,null,t) g
    order by g.date_hint desc,g.employer_id,g.subject_person_id,g.version limit 40
   loop
     a:=private.attendance_v2_visit_duty_authority(p_organization_id,candidate.date_hint,purpose,candidate.version,false);
     if a is null then continue;end if;
     if purpose='attendance-visit-duty-view-own' then own_date:=candidate.date_hint;own_pin:=a;
     else admin_date:=candidate.date_hint;admin_pin:=a;end if;
     exit;
   end loop;
 end loop;
 if own_pin is null and admin_pin is null then return '{"status":"denied"}'::jsonb; end if;
 if (own_pin is not null and private.attendance_v2_visit_duty_authority(p_organization_id,own_date,
      'attendance-visit-duty-view-own',(own_pin->>'grant')::bigint,false) is distinct from own_pin)
   or (admin_pin is not null and private.attendance_v2_visit_duty_authority(p_organization_id,admin_date,
      'attendance-visit-duty-confirm',(admin_pin->>'grant')::bigint,false) is distinct from admin_pin)
   or (clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
   or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true
 then return '{"status":"held"}'::jsonb; end if;
 return jsonb_build_object('status','ready','ownDate',own_date,'adminDate',admin_date);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;
revoke all on function public.read_attendance_v2_visit_duty_navigation(uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_visit_duty_navigation(uuid) to authenticated;
