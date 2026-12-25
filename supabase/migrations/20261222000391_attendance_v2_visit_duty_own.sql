-- Actual purpose-specific scope via the independent #389 protected worker
-- binding and #233 issuance, plus exact native #380 employer-day coverage.
create function private.attendance_v2_visit_duty_authority(p_org uuid,p_day date,p_operation text,p_grant bigint,p_writer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;rel text;
 g private.attendance_v2_privilege_events%rowtype; b private.attendance_v2_privilege_bindings%rowtype;
 issuer private.attendance_v2_privilege_events%rowtype;scope_pin jsonb;proof jsonb;subject_actor uuid; expected_members int; locked_members int;
begin
 rel:=case when p_operation in ('attendance-visit-duty-submit-own','attendance-visit-duty-view-own') then 'own'
  when p_operation='attendance-visit-duty-confirm' then 'other' end;
 if rel is null or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_org is null or p_day is null
  or p_day not between date '1000-01-01' and least(today-1,date '9999-11-30') or not private.attendance_v2_manual_initial_session_at(t) then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,t);
 if g.version is null or (g.organization_id,g.holder_actor_id,g.operation,g.relation,g.kind) is distinct from (p_org,auth.uid(),p_operation,rel,'grant')
  or p_day<g.scope_from or p_day>=g.scope_until then return null;end if;
 if (select count(*) from private.attendance_v2_privilege_events x where (x.organization_id,x.holder_actor_id,x.operation,x.relation,x.kind)=(p_org,auth.uid(),p_operation,rel,'grant')
   and (rel='own' or (x.employer_id,x.subject_person_id)=(g.employer_id,g.subject_person_id))
   and x.scope_from<=p_day and x.scope_until>p_day and (private.attendance_v2_privilege_current_event(x.version,t)).version=x.version)<>1 then return null;end if;
 -- Reject wrong workspace, mode or unprotected/inactive native purpose
 -- before acquiring an employer lock. All proof is repeated under lock.
 if not exists(select 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org and x.deleted_at is null)
  or not exists(select 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)=(p_org,g.mode_version,'formal'))
  or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t)
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,t),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(g.binding_version,t),false) then return null;end if;
 if p_writer then perform 1 from private.attendance_v2_identity_employers x where x.employer_id=g.employer_id for no key update;
 else perform 1 from private.attendance_v2_identity_employers x where x.employer_id=g.employer_id for share;end if;
 if not found then return null;end if;
 select x.* into b from private.attendance_v2_privilege_bindings x where (x.organization_id,x.employer_id,x.version,x.binding_kind)=(p_org,g.employer_id,g.binding_version,'worker');
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id,x.person_id)=(g.employer_id,b.staff_id,g.subject_person_id) for share;
 if not found then return null;end if;
 proof:=private.attendance_v2_privilege_read_candidate(p_org,g.employer_id,g.version,b.version,p_operation,rel,p_day,p_day+1,g.mode_version,today);
 if proof is null or (proof->>'designationVersion')::bigint is distinct from g.basis_version
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,pg_catalog.clock_timestamp()),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,pg_catalog.clock_timestamp()),false) then return null;end if;
 scope_pin:=private.attendance_v2_approved_actual_day_scope(p_org,g.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,p_day,g.mode_version,pg_catalog.clock_timestamp());
 if scope_pin is null or scope_pin->>'person' is distinct from g.subject_person_id::text or scope_pin->'selection'->>'sourceSelection' is distinct from 'care_records' then return null;end if;
 subject_actor:=(scope_pin->>'actor')::uuid;
 if subject_actor is null or (rel='own') is distinct from (subject_actor=auth.uid()) then return null;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,pg_catalog.clock_timestamp());
 if issuer.holder_actor_id is null then return null;end if;
 perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organizations x where x.id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 -- FOR SHARE, not UPDATE: V1 provider/report saves must not wait on this.
 perform 1 from public.staffs x where (x.organization_id,x.id,x.user_id)=(p_org,(scope_pin->>'legacyStaff')::uuid,subject_actor)
  and x.deleted_at is null and x.archived_at is null for share;
 if not found then return null;end if;
 select count(distinct q.actor) into expected_members from unnest(array[auth.uid(),subject_actor,issuer.holder_actor_id]) q(actor);
 perform 1 from auth.users x where x.id in(auth.uid(),subject_actor,issuer.holder_actor_id) order by x.id for share;
 get diagnostics locked_members=row_count;if locked_members<>expected_members then return null;end if;
 perform 1 from public.organization_members x where x.organization_id=p_org and x.user_id in(auth.uid(),subject_actor,issuer.holder_actor_id) order by x.user_id for share;
 get diagnostics locked_members=row_count;if locked_members<>expected_members then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if (t at time zone 'Asia/Tokyo')::date is distinct from today or not private.attendance_v2_manual_initial_session_at(t)
  or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t) or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
  or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,t)
  or (private.attendance_v2_office_grant_issuer(p_org,b.office_id,issuer.holder_actor_id,t)).version is distinct from g.basis_version
  or (select count(*) from private.attendance_v2_privilege_events x where (x.organization_id,x.holder_actor_id,x.operation,x.relation,x.kind)=(p_org,auth.uid(),p_operation,rel,'grant')
   and (rel='own' or (x.employer_id,x.subject_person_id)=(g.employer_id,g.subject_person_id)) and x.scope_from<=p_day and x.scope_until>p_day
   and (private.attendance_v2_privilege_current_event(x.version,t)).version=x.version)<>1
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,t),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,t),false)
  or proof is distinct from private.attendance_v2_privilege_read_candidate(p_org,g.employer_id,g.version,b.version,p_operation,rel,p_day,p_day+1,g.mode_version,today)
  or scope_pin is distinct from private.attendance_v2_approved_actual_day_scope(p_org,g.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,p_day,g.mode_version,t)
 then return null;end if;
 return pg_catalog.jsonb_build_object('organization',p_org,'employer',g.employer_id,'office',b.office_id,'worker',b.staff_id,'person',g.subject_person_id,
  'actorPerson',g.holder_person_id,'subjectActor',subject_actor,'grant',g.version,'binding',b.version,'mode',g.mode_version,
  'assignment',b.assignment_version,'employment',b.employment_version,'scope',scope_pin,'proof',proof);
end$$;
create function private.attendance_v2_visit_duty_own(p_org uuid,p_day date,p_operation text,p_writer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare n bigint;v bigint;t timestamptz:=pg_catalog.clock_timestamp();
begin
 if p_operation not in ('attendance-visit-duty-submit-own','attendance-visit-duty-view-own') then return null;end if;
 select count(*),min(g.version) into n,v from private.attendance_v2_privilege_events g
 where (g.organization_id,g.holder_actor_id,g.operation,g.relation,g.kind)=(p_org,auth.uid(),p_operation,'own','grant')
 and g.scope_from<=p_day and g.scope_until>p_day and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version;
 if n<>1 then return null;end if;
 return private.attendance_v2_visit_duty_authority(p_org,p_day,p_operation,v,p_writer);
end$$;
create function private.attendance_v2_visit_duty_same_subject(x jsonb,y jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(x->'organization'=y->'organization' and x->'employer'=y->'employer' and x->'office'=y->'office'
 and x->'worker'=y->'worker' and x->'person'=y->'person' and x->'subjectActor'=y->'subjectActor'
 and x->'mode'=y->'mode' and x->'assignment'=y->'assignment' and x->'employment'=y->'employment' and x->'scope'=y->'scope',false)
$$;
create function private.attendance_v2_visit_duty_head(p_auth jsonb,p_day date)
returns private.attendance_v2_visit_duty_declarations language sql stable security invoker set search_path='' as $$
 select d.* from private.attendance_v2_visit_duty_declarations d where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
 =((p_auth->>'organization')::uuid,(p_auth->>'employer')::uuid,(p_auth->>'office')::uuid,(p_auth->>'worker')::uuid,p_day)
 order by d.revision desc limit 1
$$;
create function private.attendance_v2_visit_duty_matches(d private.attendance_v2_visit_duty_declarations,a jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((d.subject_person_id,d.actor_id,d.mode_version,d.assignment_version,d.employment_version)
  =((a->>'person')::uuid,(a->>'subjectActor')::uuid,(a->>'mode')::bigint,(a->>'assignment')::bigint,(a->>'employment')::bigint)
 and d.evidence_pins=a->'scope'->'personPins',false)
$$;
create function private.attendance_v2_visit_duty_projection(d private.attendance_v2_visit_duty_declarations,source jsonb,p_historical boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r private.attendance_v2_visit_duty_reviews%rowtype;s text;can_confirm boolean;payload jsonb;
begin
 if d.declaration_id is null then return null;end if;
 select x.* into r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id;
 s:=case when p_historical and r.outcome='confirmed' then 'confirmed' when r.outcome='returned' then 'returned'
  when source->>'revisionPin' is distinct from d.source_pin then 'stale' else coalesce(r.outcome,'pending') end;
 payload:=private.attendance_v2_visit_duty_payload(d.duty_kind,d.intervals,d.complete);
 can_confirm:=coalesce(not p_historical and r.review_id is null and d.source_observed and d.source_pin=source->>'revisionPin'
  and private.attendance_v2_visit_duty_eligible(payload,source),false);
 return pg_catalog.jsonb_build_object('id',d.declaration_id,'revision',d.revision,'kind',d.duty_kind,'intervals',d.intervals,'complete',d.complete,
  'status',s,'sourcePin',d.source_pin,'eligibleForConfirmation',can_confirm,'reviewReason',r.reason);
end$$;
create function public.read_attendance_v2_own_visit_duty_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;s jsonb;source jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;
 old private.attendance_v2_visit_duty_declarations%rowtype;current_view jsonb;prior_view jsonb;
begin
 v:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false);
 if v is null then return '{"status":"denied"}'::jsonb;end if;
 s:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false);
 if not private.attendance_v2_visit_duty_same_subject(v,s) then s:=null;end if;
 source:=private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp());
 if source is null then return '{"status":"held"}'::jsonb;end if;
 d:=private.attendance_v2_visit_duty_head(v,p_work_date);
 if d.declaration_id is not null and not private.attendance_v2_visit_duty_matches(d,v) then return '{"status":"held"}'::jsonb;end if;
 current_view:=private.attendance_v2_visit_duty_projection(d,source,false);
 select x.* into old from private.attendance_v2_visit_duty_declarations x join private.attendance_v2_visit_duty_reviews r on r.declaration_id=x.declaration_id and r.outcome='confirmed'
 where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
  and x.revision<d.revision and private.attendance_v2_visit_duty_matches(x,v) order by x.revision desc limit 1;
 prior_view:=private.attendance_v2_visit_duty_projection(old,source,true);
 if private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false) is distinct from v
  or (s is not null and private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false) is distinct from s)
  or source is distinct from private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp())
  or private.attendance_v2_visit_duty_head(v,p_work_date) is distinct from d
  or private.attendance_v2_visit_duty_projection(d,source,false) is distinct from current_view then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'modeVersion',(v->>'mode')::bigint,'viewGrant',(v->>'grant')::bigint,
  'submitGrant',(s->>'grant')::bigint,'source',source,'current',current_view,'previousConfirmed',prior_view);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;
create function public.submit_attendance_v2_visit_duty_day(
 p_organization_id uuid,p_work_date date,p_mode_version bigint,p_view_grant bigint,p_submit_grant bigint,
 p_expected_source_pin text,p_request_id uuid,p_kind text,p_intervals jsonb,p_complete boolean,p_reason text,p_expected_head uuid default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb;v jsonb;source jsonb;payload jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;inserted uuid;t timestamptz:=pg_catalog.clock_timestamp();
begin
 if p_request_id is null or p_expected_source_pin is null or p_expected_source_pin !~ '^[0-9a-f]{64}$'
  or p_reason is null or p_reason not in ('initial','correction') or ((p_expected_head is null) is distinct from (p_reason='initial')) then return '{"status":"held"}'::jsonb;end if;
 payload:=private.attendance_v2_visit_duty_payload(p_kind,p_intervals,p_complete);
 if payload is null then return '{"status":"held"}'::jsonb;end if;
 -- Both live protected grants and selected workspace must be proved
 -- before the stronger employer lock; raw/expired other-purpose rows
 -- cannot be used to force a write lock. Locked authority rechecks follow.
 if not private.attendance_v2_manual_initial_session_at(t)
  or not private.attendance_v2_ordinary_active_member(p_organization_id,auth.uid(),t)
  or not exists(select 1 from public.profiles q where q.id=auth.uid() and q.last_organization_id=p_organization_id and q.deleted_at is null)
  or not exists(select 1 from private.attendance_v2_office_controls q where (q.organization_id,q.state_version,q.mode)=(p_organization_id,p_mode_version,'formal'))
  or not exists(select 1 from private.attendance_v2_privilege_events a join private.attendance_v2_privilege_events b on (b.organization_id,b.employer_id,b.subject_person_id,b.holder_actor_id)
  =(a.organization_id,a.employer_id,a.subject_person_id,a.holder_actor_id)
  where (a.organization_id,a.holder_actor_id,a.version,a.operation,a.relation)=(p_organization_id,auth.uid(),p_submit_grant,'attendance-visit-duty-submit-own','own')
  and (b.version,b.operation,b.relation)=(p_view_grant,'attendance-visit-duty-view-own','own')
  and a.mode_version=p_mode_version and b.mode_version=p_mode_version
  and a.scope_from<=p_work_date and a.scope_until>p_work_date and b.scope_from<=p_work_date and b.scope_until>p_work_date
  and (private.attendance_v2_privilege_current_event(a.version,t)).version=a.version and (private.attendance_v2_privilege_current_event(b.version,t)).version=b.version
  and private.attendance_v2_ordinary_grant_provenance(a.version,t) and private.attendance_v2_ordinary_grant_provenance(b.version,t)
  and private.attendance_v2_independent_worker_binding_current(a.binding_version,t) and private.attendance_v2_independent_worker_binding_current(b.binding_version,t)) then return '{"status":"denied"}'::jsonb;end if;
 s:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',true);
 if s is null or ((s->>'grant')::bigint,(s->>'mode')::bigint) is distinct from (p_submit_grant,p_mode_version) then return '{"status":"denied"}'::jsonb;end if;
 v:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false);
 if not private.attendance_v2_visit_duty_same_subject(s,v) or (v->>'grant')::bigint is distinct from p_view_grant then return '{"status":"denied"}'::jsonb;end if;
 source:=private.attendance_v2_visit_duty_source_snapshot(s,p_work_date,pg_catalog.clock_timestamp());
 if source is null or source->>'revisionPin' is distinct from p_expected_source_pin then return '{"status":"changed"}'::jsonb;end if;
 d:=private.attendance_v2_visit_duty_head(s,p_work_date);
 if d.declaration_id is distinct from p_expected_head or (d.declaration_id is not null and not private.attendance_v2_visit_duty_matches(d,s)) then return '{"status":"changed"}'::jsonb;end if;
 if d.declaration_id is not null and (d.duty_kind,d.intervals,d.complete,d.source_pin)=(p_kind,payload->'intervals',p_complete,p_expected_source_pin)
  and not exists(select 1 from private.attendance_v2_visit_duty_reviews r where r.declaration_id=d.declaration_id and r.outcome='returned') then return '{"status":"changed"}'::jsonb;end if;
 insert into private.attendance_v2_visit_duty_declarations(request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,mode_version,assignment_version,employment_version,
  binding_version,view_grant_version,submit_grant_version,evidence_pins,source_pin,source_observed,previous_id,duty_kind,intervals,complete,revision_reason,recorded_at)
 values(p_request_id,p_organization_id,(s->>'employer')::uuid,(s->>'office')::uuid,(s->>'worker')::uuid,(s->>'person')::uuid,auth.uid(),p_work_date,p_mode_version,
  (s->>'assignment')::bigint,(s->>'employment')::bigint,(s->>'binding')::bigint,p_view_grant,p_submit_grant,s->'scope'->'personPins',p_expected_source_pin,source->>'status'='observed',p_expected_head,p_kind,payload->'intervals',p_complete,p_reason,pg_catalog.clock_timestamp())
 returning declaration_id into inserted;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.visit_duty.submitted','attendance_v2_visit_duty_declaration',inserted::text,auth.jwt()->>'session_id',p_request_id::text,'success');
 if private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',true) is distinct from s
  or private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false) is distinct from v
  or source is distinct from private.attendance_v2_visit_duty_source_snapshot(s,p_work_date,pg_catalog.clock_timestamp())
  or (private.attendance_v2_visit_duty_head(s,p_work_date)).declaration_id is distinct from inserted then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date,'id',inserted);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;
revoke all on function private.attendance_v2_visit_duty_authority(uuid,date,text,bigint,boolean),private.attendance_v2_visit_duty_own(uuid,date,text,boolean),
 private.attendance_v2_visit_duty_same_subject(jsonb,jsonb),private.attendance_v2_visit_duty_head(jsonb,date),private.attendance_v2_visit_duty_matches(private.attendance_v2_visit_duty_declarations,jsonb),
 private.attendance_v2_visit_duty_projection(private.attendance_v2_visit_duty_declarations,jsonb,boolean),public.read_attendance_v2_own_visit_duty_day(uuid,date),
 public.submit_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_visit_duty_day(uuid,date),
 public.submit_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,uuid) to authenticated;
