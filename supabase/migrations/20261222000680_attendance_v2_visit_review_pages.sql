-- #291. Preserve the two-argument #392 queue for existing clients. This
-- separate page admission counts only verified, current unreviewed heads.
-- No role, source interval, reviewer decision or audit writer changes.

-- A cheap index lookup per candidate, never sufficient for disclosure.
-- Keep reviewed heads for validating a cursor just consumed by its reviewer.
-- The opaque position is local to this session, day, grant and declaration.
create function private.attendance_v2_visit_review_positions(p_org uuid,p_day date,p_at timestamptz)
returns table(employer uuid,subject uuid,grant_version bigint,head_id uuid,pending boolean,marker text)
language sql stable security invoker set search_path='' as $$
 select g.employer_id,g.subject_person_id,g.version,d.declaration_id,r.declaration_id is null,
   private.attendance_v2_month_close_hash(jsonb_build_array(
    'visit-review-page-v1',auth.uid(),auth.jwt()->>'session_id',p_org,p_day,g.version,d.declaration_id))
 from private.attendance_v2_privilege_events g
 join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
 cross join lateral (
   select x.declaration_id from private.attendance_v2_visit_duty_declarations x
   where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=
     (p_org,g.employer_id,b.office_id,b.staff_id,p_day)
   order by x.revision desc limit 1
 ) d
 left join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
 where (g.organization_id,g.holder_actor_id,g.operation,g.relation,g.kind)=
   (p_org,auth.uid(),'attendance-visit-duty-confirm','other','grant')
   and g.scope_from<=p_day and g.scope_until>p_day
   and (private.attendance_v2_privilege_current_event(g.version,p_at)).version=g.version
$$;

-- Same independent purpose, #212 V1 visibility, current source and staff
-- checks as #392. Never use an unreviewed superseded declaration. Neither
-- the current authority nor the identity underlying the label is projected.
create function private.attendance_v2_visit_review_sample(
 p_org uuid,p_day date,p_grant bigint,p_head uuid,p_anchor boolean
) returns jsonb language plpgsql volatile strict security invoker set search_path='' as $$
declare a jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;source jsonb;card jsonb;label text;
begin
 a:=private.attendance_v2_visit_duty_authority(p_org,p_day,'attendance-visit-duty-confirm',p_grant,false);
 if a is null then return null; end if;
 d:=private.attendance_v2_visit_duty_head(a,p_day);
 if d.declaration_id is distinct from p_head or not private.attendance_v2_visit_duty_matches(d,a)
   or d.actor_id=auth.uid() or d.subject_person_id=(a->>'actorPerson')::uuid
   or (not p_anchor and exists(select 1 from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id))
 then return null; end if;
 source:=private.attendance_v2_visit_duty_source_snapshot(a,p_day,clock_timestamp());
 if source is null then return null; end if;
 label:=private.attendance_v2_ordinary_staff_label(p_org,(a->>'employer')::uuid,(a->>'worker')::uuid,
   (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,clock_timestamp(),false);
 if label is null then return null; end if;
 card:=private.attendance_v2_visit_duty_projection(d,source,false);
 if card is null or (not p_anchor and (card->>'status' in ('pending','stale')) is not true) then return null; end if;
 return jsonb_build_object('authority',a,'anchor',p_anchor,'task',jsonb_build_object(
   'workerLabel',label,'grantVersion',p_grant,'modeVersion',(a->>'mode')::bigint,'source',source,'current',card));
end $$;
revoke all on function private.attendance_v2_visit_review_positions(uuid,date,timestamptz),
 private.attendance_v2_visit_review_sample(uuid,date,bigint,uuid,boolean)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_visit_duty_review_page(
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
   for pos in select g.version from private.attendance_v2_privilege_events g
    where (g.organization_id,g.holder_actor_id,g.operation,g.relation,g.kind)=
     (p_organization_id,auth.uid(),'attendance-visit-duty-confirm','other','grant')
     and g.scope_from<=p_work_date and g.scope_until>p_work_date
     and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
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
    select distinct g.version,g.employer_id,g.subject_person_id,
     least(g.scope_until-1,r.effective_until-1,today-1,date '9999-11-30') as date_hint
    from private.attendance_v2_privilege_events g
    join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
    join private.attendance_v2_office_source_revisions r on
      (r.organization_id,r.employer_id,r.office_id)=(g.organization_id,g.employer_id,b.office_id)
    where (g.organization_id,g.holder_actor_id,g.kind,g.operation)=(p_organization_id,auth.uid(),'grant',purpose)
      and r.source_selection='care_records'
      and not exists(select 1 from private.attendance_v2_office_source_revisions n where n.supersedes_revision=r.revision)
      and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
      and least(g.scope_until-1,r.effective_until-1,today-1,date '9999-11-30')>=greatest(g.scope_from,r.effective_from,date '1000-01-01')
    order by date_hint desc,g.employer_id,g.subject_person_id,g.version limit 40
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
