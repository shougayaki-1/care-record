-- #572: Explicit JSONB literal types for strict plpgsql_check on the six
-- unchanged 00340 routines. Existing migration, signatures, properties, ACL,
-- authorization, locking, audit, data and output contract remain unchanged.

create or replace function public.read_attendance_v2_external_work_own_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb; s jsonb; d private.attendance_v2_external_work_declarations%rowtype;
 old private.attendance_v2_external_work_declarations%rowtype; current_view jsonb; prior_view jsonb; submit_pin bigint;
begin
 v:=private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false);
 if v is null then return '{"status":"denied"}'::jsonb;end if;
 -- Only query submit grants on the already-authorized subject. A grant for
 -- another employer or binding never implies permission to submit this day.
 select e.version into submit_pin from private.attendance_v2_privilege_events e
 where (e.organization_id,e.employer_id,e.subject_person_id,e.holder_actor_id,e.operation,e.relation)
  =(p_organization_id,(v->>'employer')::uuid,(v->>'person')::uuid,auth.uid(),'attendance-external-work-submit-own','own')
  and e.scope_from<=p_work_date and e.scope_until>p_work_date
  and (private.attendance_v2_privilege_current_event(e.version,pg_catalog.clock_timestamp())).version=e.version
  and (select count(*) from private.attendance_v2_privilege_events x
   where (x.organization_id,x.holder_actor_id,x.operation,x.relation)=(p_organization_id,auth.uid(),'attendance-external-work-submit-own','own')
    and x.scope_from<=p_work_date and x.scope_until>p_work_date
    and (private.attendance_v2_privilege_current_event(x.version,pg_catalog.clock_timestamp())).version=x.version)=1;
 if submit_pin is not null then
  s:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-submit-own',submit_pin,false);
  if not private.attendance_v2_external_work_same_subject(v,s) then s:=null;end if;
 end if;
 d:=private.attendance_v2_external_work_head(v,p_work_date);
 if d.declaration_id is not null and not private.attendance_v2_external_work_matches(d,v) then return '{"status":"held"}'::jsonb;end if;
 current_view:=private.attendance_v2_external_work_view(d);
 select p.* into old from private.attendance_v2_external_work_declarations p
 join private.attendance_v2_external_work_reviews r on r.declaration_id=p.declaration_id and r.outcome='confirmed'
 where (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date)=(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
 and p.revision<d.revision and private.attendance_v2_external_work_matches(p,v)
 order by p.revision desc limit 1;
 prior_view:=private.attendance_v2_external_work_view(old);
 if private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false) is distinct from v
   or private.attendance_v2_external_work_head(v,p_work_date) is distinct from d
   or (s is not null and private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-submit-own',submit_pin,false) is distinct from s)
 then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,
   'viewGrant',(v->>'grant')::bigint,'submitGrant',(s->>'grant')::bigint,'mode',(v->>'mode')::bigint,
   'current',current_view,'previousConfirmed',prior_view);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

create or replace function public.submit_attendance_v2_external_work_day(
 p_organization_id uuid,p_work_date date,p_view_grant bigint,p_submit_grant bigint,p_mode bigint,p_expected_head uuid,
 p_request_id uuid,p_kind text,p_intervals jsonb,p_revision_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;s jsonb; payload jsonb; d private.attendance_v2_external_work_declarations%rowtype; inserted uuid;
begin
 if p_request_id is null or p_mode is null or p_view_grant is null or p_submit_grant is null
  or p_revision_reason is null or p_revision_reason not in ('initial','time','contract-order','scheduled-status','coverage')
  or ((p_expected_head is null) is distinct from (p_revision_reason='initial')) then return '{"status":"held"}'::jsonb;end if;
 payload:=private.attendance_v2_external_work_payload(p_kind,p_intervals);
 if payload is null then return '{"status":"held"}'::jsonb;end if;
 -- Before acquiring a write lock, explicitly constrain the two purpose
 -- grants to one employer/subject, avoiding a competing cross-employer lock.
 if not exists(select 1 from private.attendance_v2_privilege_events a
  join private.attendance_v2_privilege_events b on
   (b.organization_id,b.employer_id,b.subject_person_id,b.holder_actor_id)=(a.organization_id,a.employer_id,a.subject_person_id,a.holder_actor_id)
  where (a.organization_id,a.holder_actor_id,a.version,a.operation,a.relation)=(p_organization_id,auth.uid(),p_submit_grant,'attendance-external-work-submit-own','own')
   and (b.version,b.operation,b.relation)=(p_view_grant,'attendance-external-work-view-own','own'))
 then return '{"status":"denied"}'::jsonb;end if;
 s:=private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-submit-own',true);
 if s is null or (s->>'grant')::bigint is distinct from p_submit_grant or (s->>'mode')::bigint is distinct from p_mode then return '{"status":"denied"}'::jsonb;end if;
 v:=private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false);
 if not private.attendance_v2_external_work_same_subject(s,v) or (v->>'grant')::bigint is distinct from p_view_grant then return '{"status":"denied"}'::jsonb;end if;
 d:=private.attendance_v2_external_work_head(s,p_work_date);
 if d.declaration_id is distinct from p_expected_head
  or (d.declaration_id is not null and not private.attendance_v2_external_work_matches(d,s)) then return '{"status":"changed"}'::jsonb;end if;
 if d.declaration_id is not null and d.declaration_kind=p_kind and d.intervals=payload->'intervals'
  and not (p_revision_reason='coverage' and exists(select 1 from private.attendance_v2_external_work_reviews q
    where q.declaration_id=d.declaration_id and q.outcome='returned')) then return '{"status":"held"}'::jsonb;end if;
 insert into private.attendance_v2_external_work_declarations
  (request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,
   mode_version,assignment_version,employment_version,evidence_pins,submit_grant_version,previous_id,
   declaration_kind,intervals,revision_reason,recorded_at)
 values(p_request_id,p_organization_id,(s->>'employer')::uuid,(s->>'office')::uuid,(s->>'worker')::uuid,(s->>'person')::uuid,
  auth.uid(),p_work_date,p_mode,(s->>'assignment')::bigint,(s->>'employment')::bigint,(s->'personPins')-'authorizationDate',
  p_submit_grant,p_expected_head,p_kind,payload->'intervals',p_revision_reason,pg_catalog.clock_timestamp())
 returning declaration_id into inserted;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.external_work.submitted','attendance_v2_external_work_declaration',
  inserted::text,auth.jwt()->>'session_id',p_request_id::text,'success');
 if private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-submit-own',true) is distinct from s
  or private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false) is distinct from v
 then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date,'id',inserted);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

create or replace function public.read_attendance_v2_external_work_review_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare candidate record; a jsonb; d private.attendance_v2_external_work_declarations%rowtype; r private.attendance_v2_external_work_reviews%rowtype;
 card jsonb; result jsonb:='[]'::jsonb; checked_cards jsonb:='[]'::jsonb; checked_authorities jsonb:='[]'::jsonb; item jsonb; label text; now_at timestamptz:=pg_catalog.clock_timestamp();
 n integer; seen integer:=0;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or p_work_date is null or p_work_date not between date '1000-01-01' and least((now_at at time zone 'Asia/Tokyo')::date-1,date '9999-11-30')
  or not private.attendance_v2_manual_initial_session_at(now_at) then return '{"status":"denied"}'::jsonb;end if;
 select count(*) into n from (select e.version from private.attendance_v2_privilege_events e
  where (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_organization_id,auth.uid(),'attendance-external-work-confirm','other','grant')
   and e.scope_from<=p_work_date and e.scope_until>p_work_date
   and (private.attendance_v2_privilege_current_event(e.version,now_at)).version=e.version limit 41) q;
 if n=0 then return '{"status":"denied"}'::jsonb;end if;
 if n>40 then return '{"status":"held"}'::jsonb;end if;
 for candidate in select e.version,e.employer_id,e.subject_person_id from private.attendance_v2_privilege_events e
  where (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_organization_id,auth.uid(),'attendance-external-work-confirm','other','grant')
   and e.scope_from<=p_work_date and e.scope_until>p_work_date
   and (private.attendance_v2_privilege_current_event(e.version,now_at)).version=e.version
  order by e.employer_id,e.subject_person_id,e.version limit 41
 loop
  seen:=seen+1; if seen>40 then return '{"status":"held"}'::jsonb;end if;
  -- Ambiguous grants fail closed for this subject, not for unrelated staff.
  if (select count(*) from private.attendance_v2_privilege_events x where
    (x.organization_id,x.employer_id,x.subject_person_id,x.holder_actor_id,x.operation,x.relation)
     =(p_organization_id,candidate.employer_id,candidate.subject_person_id,auth.uid(),'attendance-external-work-confirm','other')
     and x.scope_from<=p_work_date and x.scope_until>p_work_date
     and (private.attendance_v2_privilege_current_event(x.version,now_at)).version=x.version)<>1 then continue;end if;
  a:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',candidate.version,false);
  if a is null then continue;end if;
  checked_authorities:=checked_authorities||pg_catalog.jsonb_build_array(a);
  d:=private.attendance_v2_external_work_head(a,p_work_date);
  if d.declaration_id is null or not private.attendance_v2_external_work_matches(d,a) or d.actor_id=auth.uid()
    or d.subject_person_id=(a->>'actorPerson')::uuid then continue;end if;
  select x.* into r from private.attendance_v2_external_work_reviews x where x.declaration_id=d.declaration_id;
  -- Confirm authority alone doesn't disclose another reviewer's final data.
  if r.review_id is not null and r.actor_id<>auth.uid() then continue;end if;
  label:=private.attendance_v2_ordinary_staff_label(p_organization_id,(a->>'employer')::uuid,(a->>'worker')::uuid,
    (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,pg_catalog.clock_timestamp(),false);
  if label is null then continue;end if;
  card:=private.attendance_v2_external_work_view(d);
  if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',candidate.version,false) is distinct from a
   or private.attendance_v2_external_work_head(a,p_work_date) is distinct from d
   or private.attendance_v2_external_work_view(d) is distinct from card then continue;end if;
  result:=result||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('workerLabel',label,
    'grant',candidate.version,'mode',(a->>'mode')::bigint,'declaration',card));
  checked_cards:=checked_cards||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('authority',a,'card',card,'label',label));
 end loop;
 -- A grant ledger candidate alone is not admission. A genuinely authorized
 -- subject may have no declaration, but no live subject means no queue.
 if pg_catalog.jsonb_array_length(checked_authorities)=0 then return '{"status":"denied"}'::jsonb;end if;
 for a in select value from pg_catalog.jsonb_array_elements(checked_authorities) loop
  if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',(a->>'grant')::bigint,false)
   is distinct from a then return '{"status":"held"}'::jsonb;end if;
 end loop;
 -- Earlier cards were read before later scoped employers. Revalidate the
 -- exact authority, current head/status and member label for every card
 -- under retained locks; no partial stale list may escape.
 for item in select value from pg_catalog.jsonb_array_elements(checked_cards) loop
  a:=item->'authority';
  if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',(a->>'grant')::bigint,false)
   is distinct from a then return '{"status":"held"}'::jsonb;end if;
  d:=private.attendance_v2_external_work_head(a,p_work_date);
  if d.declaration_id is null or not private.attendance_v2_external_work_matches(d,a)
   or private.attendance_v2_external_work_view(d) is distinct from item->'card'
   or private.attendance_v2_ordinary_staff_label(p_organization_id,(a->>'employer')::uuid,(a->>'worker')::uuid,
     (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,pg_catalog.clock_timestamp(),false)
     is distinct from item->>'label' then return '{"status":"held"}'::jsonb;end if;
 end loop;
 if (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from (now_at at time zone 'Asia/Tokyo')::date
  or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'tasks',result);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

create or replace function public.review_attendance_v2_external_work_day(
 p_organization_id uuid,p_work_date date,p_grant bigint,p_mode bigint,p_declaration_id uuid,p_request_id uuid,p_outcome text,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb; d private.attendance_v2_external_work_declarations%rowtype; checked jsonb;
begin
 if p_request_id is null or p_declaration_id is null or p_mode is null or p_grant is null
  or p_outcome is null or p_outcome not in ('confirmed','returned')
  or ((p_outcome='returned') is distinct from (p_reason is not null))
  or (p_reason is not null and p_reason not in ('details-incomplete','overlap','source-unclear')) then return '{"status":"held"}'::jsonb;end if;
 a:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',p_grant,true);
 if a is null or (a->>'mode')::bigint is distinct from p_mode then return '{"status":"denied"}'::jsonb;end if;
 if (select count(*) from private.attendance_v2_privilege_events e where
   (e.organization_id,e.employer_id,e.subject_person_id,e.holder_actor_id,e.operation,e.relation)
    =(p_organization_id,(a->>'employer')::uuid,(a->>'person')::uuid,auth.uid(),'attendance-external-work-confirm','other')
    and e.scope_from<=p_work_date and e.scope_until>p_work_date
    and (private.attendance_v2_privilege_current_event(e.version,pg_catalog.clock_timestamp())).version=e.version)<>1 then return '{"status":"denied"}'::jsonb;end if;
 d:=private.attendance_v2_external_work_head(a,p_work_date);
 if d.declaration_id is distinct from p_declaration_id or not private.attendance_v2_external_work_matches(d,a)
  or d.actor_id=auth.uid() or d.subject_person_id=(a->>'actorPerson')::uuid then return '{"status":"held"}'::jsonb;end if;
 if exists(select 1 from private.attendance_v2_external_work_reviews r where r.declaration_id=d.declaration_id) then return '{"status":"changed"}'::jsonb;end if;
 checked:=private.attendance_v2_external_work_payload(d.declaration_kind,d.intervals);
 if checked is null or (p_outcome='confirmed' and checked->>'complete' is distinct from 'true') then return '{"status":"held"}'::jsonb;end if;
 insert into private.attendance_v2_external_work_reviews(declaration_id,request_id,organization_id,actor_id,reviewer_person_id,
  confirm_grant_version,evidence_pins,outcome,reason,recorded_at)
 values(d.declaration_id,p_request_id,p_organization_id,auth.uid(),(a->>'actorPerson')::uuid,p_grant,
  (a->'personPins')-'authorizationDate',p_outcome,p_reason,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.external_work.'||p_outcome,'attendance_v2_external_work_declaration',
  d.declaration_id::text,auth.jwt()->>'session_id',p_request_id::text,'success');
 if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',p_grant,true) is distinct from a
  then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',p_outcome,'workDate',p_work_date,'id',d.declaration_id);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

create or replace function private.read_attendance_v2_external_work_confirmed_day(
 p_organization_id uuid,p_work_date date,p_grant bigint,p_binding bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a jsonb;d private.attendance_v2_external_work_declarations%rowtype;r private.attendance_v2_external_work_reviews%rowtype;checked jsonb;
begin
 a:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-view-confirmed',p_grant,false);
 if a is null or (a->>'binding')::bigint is distinct from p_binding then return null;end if;
 d:=private.attendance_v2_external_work_head(a,p_work_date);
 if d.declaration_id is null or not private.attendance_v2_external_work_matches(d,a) then return '{"status":"held"}'::jsonb;end if;
 select x.* into r from private.attendance_v2_external_work_reviews x where x.declaration_id=d.declaration_id;
 checked:=private.attendance_v2_external_work_payload(d.declaration_kind,d.intervals);
 if r.outcome is distinct from 'confirmed' or r.actor_id=d.actor_id or r.reviewer_person_id=d.subject_person_id
  or r.evidence_pins is distinct from d.evidence_pins or checked->>'complete' is distinct from 'true'
  or private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-view-confirmed',p_grant,false) is distinct from a
  or private.attendance_v2_external_work_head(a,p_work_date) is distinct from d
 then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','confirmed-evidence','workDate',p_work_date,'sourceRef',d.declaration_id,
  'revision',d.revision,'reviewRef',r.review_id,'kind',d.declaration_kind,'intervals',d.intervals,
  'legalAggregation','not-attested');
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

create or replace function public.read_attendance_v2_external_work_navigation(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 candidate record;a jsonb; own_pin jsonb; admin_pin jsonb; own_date date; admin_date date; n integer;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or not private.attendance_v2_manual_initial_session_at(t) then return '{"status":"denied"}'::jsonb;end if;
 select count(*) into n from (select e.version from private.attendance_v2_privilege_events e
  where e.organization_id=p_organization_id and e.holder_actor_id=auth.uid() and e.kind='grant'
   and ((e.operation,e.relation)=('attendance-external-work-view-own','own') or
        (e.operation,e.relation)=('attendance-external-work-confirm','other'))
   and e.scope_from<=least(today-1,e.scope_until-1)
   and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version limit 41) q;
 if n=0 then return '{"status":"denied"}'::jsonb;end if;
 if n>40 then return '{"status":"held"}'::jsonb;end if;
 for candidate in select e.version,e.operation,e.employer_id,e.subject_person_id,least(today-1,e.scope_until-1) as date_hint
  from private.attendance_v2_privilege_events e
  where e.organization_id=p_organization_id and e.holder_actor_id=auth.uid() and e.kind='grant'
   and ((e.operation,e.relation)=('attendance-external-work-view-own','own') or
        (e.operation,e.relation)=('attendance-external-work-confirm','other'))
   and e.scope_from<=least(today-1,e.scope_until-1)
   and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version
  order by e.employer_id,e.subject_person_id,e.version loop
  if (select count(*) from private.attendance_v2_privilege_events e where
      (e.organization_id,e.holder_actor_id,e.operation)=(p_organization_id,auth.uid(),candidate.operation)
      and (candidate.operation='attendance-external-work-view-own' or
       (e.employer_id,e.subject_person_id)=(candidate.employer_id,candidate.subject_person_id))
      and e.scope_from<=candidate.date_hint and e.scope_until>candidate.date_hint
      and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version)<>1 then continue;end if;
  a:=private.attendance_v2_external_work_authority(p_organization_id,candidate.date_hint,candidate.operation,candidate.version,false);
  if a is null then continue;end if;
  if candidate.operation='attendance-external-work-view-own' then
   if own_date is null or candidate.date_hint>own_date then own_date:=candidate.date_hint;own_pin:=a;end if;
  else
   if admin_date is null or candidate.date_hint>admin_date then admin_date:=candidate.date_hint;admin_pin:=a;end if;
  end if;
 end loop;
 if (own_pin is not null and private.attendance_v2_external_work_authority(p_organization_id,own_date,'attendance-external-work-view-own',(own_pin->>'grant')::bigint,false) is distinct from own_pin)
  or (admin_pin is not null and private.attendance_v2_external_work_authority(p_organization_id,admin_date,'attendance-external-work-confirm',(admin_pin->>'grant')::bigint,false) is distinct from admin_pin)
  or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    or (own_date is null and admin_date is null) then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','ownDate',own_date,'adminDate',admin_date);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;
