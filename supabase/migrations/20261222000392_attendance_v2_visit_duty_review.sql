-- Independent reviewer queue exposes only current unreviewed candidate and
-- approved visit reference inside the actual V1 visibility + dedicated V2
-- confirmation grant. No external client names/IDs, raw totals or staff directory.
create function public.read_attendance_v2_visit_duty_review_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 candidate record;a jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;source jsonb;card jsonb;
 label text;result jsonb:='[]'::jsonb;authorities jsonb:='[]'::jsonb;cards jsonb:='[]'::jsonb;item jsonb;seen int:=0;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or p_work_date is null or p_work_date not between date '1000-01-01' and least(today-1,date '9999-11-30')
  or not private.attendance_v2_manual_initial_session_at(t) then return '{"status":"denied"}'::jsonb;end if;
 for candidate in select x.version from private.attendance_v2_privilege_events x
  where (x.organization_id,x.holder_actor_id,x.operation,x.relation,x.kind)=(p_organization_id,auth.uid(),'attendance-visit-duty-confirm','other','grant')
   and x.scope_from<=p_work_date and x.scope_until>p_work_date and (private.attendance_v2_privilege_current_event(x.version,t)).version=x.version
  order by x.employer_id,x.subject_person_id,x.version limit 41 loop
  seen:=seen+1;if seen>40 then return '{"status":"held"}'::jsonb;end if;
  a:=private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,'attendance-visit-duty-confirm',candidate.version,false);
  if a is null then continue;end if;
  authorities:=authorities||pg_catalog.jsonb_build_array(a);
  d:=private.attendance_v2_visit_duty_head(a,p_work_date);
  if d.declaration_id is null or not private.attendance_v2_visit_duty_matches(d,a) or d.actor_id=auth.uid() or d.subject_person_id=(a->>'actorPerson')::uuid
   or exists(select 1 from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id) then continue;end if;
  source:=private.attendance_v2_visit_duty_source_snapshot(a,p_work_date,pg_catalog.clock_timestamp());
  if source is null then continue;end if;
  label:=private.attendance_v2_ordinary_staff_label(p_organization_id,(a->>'employer')::uuid,(a->>'worker')::uuid,
   (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,pg_catalog.clock_timestamp(),false);
  if label is null then continue;end if;
  card:=private.attendance_v2_visit_duty_projection(d,source,false);
  if private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,'attendance-visit-duty-confirm',candidate.version,false) is distinct from a
   or private.attendance_v2_visit_duty_head(a,p_work_date) is distinct from d
   or private.attendance_v2_visit_duty_source_snapshot(a,p_work_date,pg_catalog.clock_timestamp()) is distinct from source
   or private.attendance_v2_visit_duty_projection(d,source,false) is distinct from card then continue;end if;
  result:=result||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('workerLabel',label,'grantVersion',candidate.version,
   'modeVersion',(a->>'mode')::bigint,'source',source,'current',card));
  cards:=cards||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('authority',a,'source',source,'card',card,'label',label));
 end loop;
 if pg_catalog.jsonb_array_length(authorities)=0 then return '{"status":"denied"}'::jsonb;end if;
 for a in select value from pg_catalog.jsonb_array_elements(authorities) loop
  if private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,'attendance-visit-duty-confirm',(a->>'grant')::bigint,false) is distinct from a then return '{"status":"held"}'::jsonb;end if;
 end loop;
 for item in select value from pg_catalog.jsonb_array_elements(cards) loop
  a:=item->'authority';source:=item->'source';d:=private.attendance_v2_visit_duty_head(a,p_work_date);
  if d.declaration_id is null or not private.attendance_v2_visit_duty_matches(d,a)
   or private.attendance_v2_visit_duty_source_snapshot(a,p_work_date,pg_catalog.clock_timestamp()) is distinct from source
   or private.attendance_v2_visit_duty_projection(d,source,false) is distinct from item->'card'
   or private.attendance_v2_ordinary_staff_label(p_organization_id,(a->>'employer')::uuid,(a->>'worker')::uuid,
    (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,pg_catalog.clock_timestamp(),false) is distinct from item->>'label'
   then return '{"status":"held"}'::jsonb;end if;
 end loop;
 if (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'tasks',result);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;
create function public.review_attendance_v2_visit_duty_day(
 p_organization_id uuid,p_work_date date,p_grant_version bigint,p_mode_version bigint,p_declaration_id uuid,
 p_expected_source_pin text,p_request_id uuid,p_outcome text,p_reason text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;source jsonb;payload jsonb;
begin
 if p_request_id is null or p_declaration_id is null or p_expected_source_pin is null or p_expected_source_pin !~ '^[0-9a-f]{64}$'
  or p_outcome is null or p_outcome not in ('confirmed','returned')
  or ((p_outcome='returned') is distinct from (p_reason is not null)) or (p_reason is not null and p_reason not in ('incomplete','source-changed','classification-unclear')) then return '{"status":"held"}'::jsonb;end if;
 a:=private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,'attendance-visit-duty-confirm',p_grant_version,true);
 if a is null or (a->>'mode')::bigint is distinct from p_mode_version then return '{"status":"denied"}'::jsonb;end if;
 d:=private.attendance_v2_visit_duty_head(a,p_work_date);
 if d.declaration_id is distinct from p_declaration_id or not private.attendance_v2_visit_duty_matches(d,a)
  or d.actor_id=auth.uid() or d.subject_person_id=(a->>'actorPerson')::uuid then return '{"status":"held"}'::jsonb;end if;
 if exists(select 1 from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id) then return '{"status":"changed"}'::jsonb;end if;
 source:=private.attendance_v2_visit_duty_source_snapshot(a,p_work_date,pg_catalog.clock_timestamp());
 if source is null or source->>'revisionPin' is distinct from p_expected_source_pin then return '{"status":"changed"}'::jsonb;end if;
 payload:=private.attendance_v2_visit_duty_payload(d.duty_kind,d.intervals,d.complete);
 if p_outcome='confirmed' and (not d.source_observed or d.source_pin is distinct from p_expected_source_pin
  or not private.attendance_v2_visit_duty_eligible(payload,source)) then return '{"status":"held"}'::jsonb;end if;
 if p_outcome='returned' and ((d.source_pin is distinct from p_expected_source_pin) is distinct from (p_reason='source-changed'))
  then return '{"status":"held"}'::jsonb;end if;
 insert into private.attendance_v2_visit_duty_reviews(declaration_id,request_id,organization_id,actor_id,reviewer_person_id,confirm_grant_version,evidence_pins,source_pin,outcome,reason,recorded_at)
 values(d.declaration_id,p_request_id,p_organization_id,auth.uid(),(a->>'actorPerson')::uuid,p_grant_version,a->'scope'->'personPins',p_expected_source_pin,p_outcome,p_reason,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.visit_duty.'||p_outcome,'attendance_v2_visit_duty_declaration',d.declaration_id::text,auth.jwt()->>'session_id',p_request_id::text,'success');
 if private.attendance_v2_visit_duty_authority(p_organization_id,p_work_date,'attendance-visit-duty-confirm',p_grant_version,true) is distinct from a
  or private.attendance_v2_visit_duty_head(a,p_work_date) is distinct from d
  or private.attendance_v2_visit_duty_source_snapshot(a,p_work_date,pg_catalog.clock_timestamp()) is distinct from source
 then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',p_outcome,'workDate',p_work_date,'id',d.declaration_id);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

-- Navigation is a scoped date hint only. Use exact source-setting interval
-- intersection instead of inferring latest day from a full-month grant that
-- can cover a different office source (or unconfigured later dates).
create function public.read_attendance_v2_visit_duty_navigation(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 candidate record;a jsonb;own_date date;admin_date date;own_pin jsonb;admin_pin jsonb;seen int:=0;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or not private.attendance_v2_manual_initial_session_at(t) then return '{"status":"denied"}'::jsonb;end if;
 for candidate in select g.version,g.operation,g.employer_id,g.subject_person_id,
  least(g.scope_until-1,r.effective_until-1,today-1,date '9999-11-30') as date_hint
  from private.attendance_v2_privilege_events g join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
  join private.attendance_v2_office_source_revisions r on (r.organization_id,r.employer_id,r.office_id)=(g.organization_id,g.employer_id,b.office_id)
  where (g.organization_id,g.holder_actor_id,g.kind)=(p_organization_id,auth.uid(),'grant')
   and g.operation in ('attendance-visit-duty-view-own','attendance-visit-duty-confirm')
   and r.source_selection='care_records' and not exists(select 1 from private.attendance_v2_office_source_revisions n where n.supersedes_revision=r.revision)
   and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
   and least(g.scope_until-1,r.effective_until-1,today-1,date '9999-11-30')>=greatest(g.scope_from,r.effective_from,date '1000-01-01')
  order by g.employer_id,g.subject_person_id,g.version,date_hint desc limit 41 loop
  seen:=seen+1;if seen>40 then return '{"status":"held"}'::jsonb;end if;
  if (candidate.operation='attendance-visit-duty-view-own' and own_date is not null and candidate.date_hint<=own_date)
   or (candidate.operation='attendance-visit-duty-confirm' and admin_date is not null and candidate.date_hint<=admin_date) then continue;end if;
  a:=private.attendance_v2_visit_duty_authority(p_organization_id,candidate.date_hint,candidate.operation,candidate.version,false);
  if a is null then continue;end if;
  if candidate.operation='attendance-visit-duty-view-own' then own_date:=candidate.date_hint;own_pin:=a;
  else admin_date:=candidate.date_hint;admin_pin:=a;end if;
 end loop;
 if own_pin is null and admin_pin is null then return '{"status":"denied"}'::jsonb;end if;
 if (own_pin is not null and private.attendance_v2_visit_duty_authority(p_organization_id,own_date,'attendance-visit-duty-view-own',(own_pin->>'grant')::bigint,false) is distinct from own_pin)
 or (admin_pin is not null and private.attendance_v2_visit_duty_authority(p_organization_id,admin_date,'attendance-visit-duty-confirm',(admin_pin->>'grant')::bigint,false) is distinct from admin_pin)
 or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','ownDate',own_date,'adminDate',admin_date);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;
revoke all on function public.read_attendance_v2_visit_duty_review_day(uuid,date),
 public.review_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,uuid,text,uuid,text,text),public.read_attendance_v2_visit_duty_navigation(uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_visit_duty_review_day(uuid,date),
 public.review_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,uuid,text,uuid,text,text),public.read_attendance_v2_visit_duty_navigation(uuid) to authenticated;
