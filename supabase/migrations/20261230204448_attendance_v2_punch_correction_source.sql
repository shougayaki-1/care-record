-- #297. Feed a pinned clock-out correction into the existing #291 request,
-- review and audit workflow. The protected issuer enables one day, never a
-- general write capability. No authority is implied by access to the clock.
create table private.attendance_v2_punch_correction_days (
 review_key uuid primary key references private.attendance_v2_correction_cases(review_key),
 decision_id uuid not null references private.attendance_v2_punch_recovery_grants(decision_id),
 work_date date not null check(isfinite(work_date)),
 rule_revision uuid not null, basis_id uuid not null unique,
 unique(decision_id,work_date), check(rule_revision<>basis_id)
);
create table private.attendance_v2_punch_correction_inputs (
 review_key uuid not null references private.attendance_v2_punch_correction_days(review_key),
 candidate_key uuid primary key,
 request_id uuid not null unique, receipt_snapshot jsonb not null,
 corrected_until_ms bigint not null, recorded_at timestamptz not null default clock_timestamp(),
 foreign key(review_key,candidate_key) references private.attendance_v2_correction_candidates(review_key,candidate_key),
 check(jsonb_typeof(receipt_snapshot)='object' and corrected_until_ms between 0 and 253402300799999)
);
do $$ declare t text;
begin
 foreach t in array array['attendance_v2_punch_correction_days','attendance_v2_punch_correction_inputs'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger preserve_punch_evidence before update or delete or truncate on private.%I
    for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

-- Do not replace a missing start, incomplete break or duplicate with zero.
-- The absolute millisecond values survive even when no integral seconds
-- are available for the downstream correction contract.
create function private.attendance_v2_punch_day_source(
 g private.attendance_v2_punch_permits, d date
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 r private.attendance_v2_punch_receipts%rowtype;
 midnight_ms bigint:=extract(epoch from (d::timestamp at time zone 'Asia/Tokyo'))::bigint*1000;
 last_ms bigint:=midnight_ms-1; worked_ms bigint:=0; final_start bigint;
 phase text:='before'; evidence jsonb:='[]'::jsonb;
begin
 if g.decision_id is null or d is null or not isfinite(d) then return null;end if;
 for r in select x.* from private.attendance_v2_punch_receipts x where
  (x.organization_id,x.employer_id,x.worker_id,x.office_id)=(g.organization_id,g.employer_id,g.worker_id,g.office_id)
  and x.occurred_ms>=midnight_ms and x.occurred_ms<midnight_ms+86400000
  order by x.occurred_ms,x.receipt_id limit 101 loop
  if (r.actor_id,r.mode_version,r.assignment_version) is distinct from (g.actor_id,g.mode_version,g.assignment_version)
    or r.occurred_ms<=last_ms or r.occurred_ms>r.accepted_ms
    or r.occurred_ms<extract(epoch from g.valid_from)*1000 or r.occurred_ms>=extract(epoch from g.expires_at)*1000
    or jsonb_array_length(evidence)>=100 then return null;end if;
  if phase='working' then worked_ms:=worked_ms+r.occurred_ms-last_ms;end if;
  if phase in ('before','finished') and r.kind='clock_in' or phase='break' and r.kind='break_end'
    then phase:='working';final_start:=r.occurred_ms;
  elsif phase='working' and r.kind='break_start' then phase:='break';
  elsif phase='working' and r.kind='clock_out' then phase:='finished';
  else return null;end if;
  last_ms:=r.occurred_ms;
  evidence:=evidence||jsonb_build_array(jsonb_build_object('receipt',r.receipt_id,'event',r.event_id,
     'kind',r.kind,'occurredMs',last_ms,'receivedMs',r.accepted_ms));
 end loop;
 if phase<>'finished' or worked_ms<=0 then return null;end if;
 return jsonb_build_object('day',d,'midnight',midnight_ms,'workedMs',worked_ms,'lastStart',final_start,
   'until',last_ms,'events',evidence,'assignment',g.assignment_version,'selection',g.selection_revision,'head',g.selection_head);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_punch_day_source(private.attendance_v2_punch_permits,date)
 from public,anon,authenticated,service_role,mcp_import;

-- The older correction RPCs remain the only approval path. A direct review
-- of a clock-linked case must re-check its issuer, employment and source too.
create function private.attendance_v2_punch_correction_scope(p_key uuid,p_operation text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
 c private.attendance_v2_correction_cases%rowtype;
 g private.attendance_v2_punch_permits%rowtype;
 l private.attendance_v2_punch_correction_days%rowtype;
 reviewer private.attendance_v2_identity_revisions%rowtype;
 subject jsonb; other_person jsonb; office jsonb; source jsonb; person record;
 t timestamptz; cutoff timestamptz;
begin
 select * into strict l from private.attendance_v2_punch_correction_days where review_key=p_key;
 select * into strict c from private.attendance_v2_correction_cases where review_key=p_key;
 if (c.work_date,c.rule_revision) is distinct from (l.work_date,l.rule_revision) then return false;end if;
 select * into strict g from private.attendance_v2_punch_permits where decision_id=l.decision_id
   and (organization_id,actor_id)=(c.organization_id,c.subject_actor_id) and revoked_at is null for share;
 select expires_at into strict cutoff from private.attendance_v2_punch_recovery_grants
   where decision_id=l.decision_id and revoked_at is null for share;
 perform 1 from private.attendance_v2_identity_employers where employer_id=g.employer_id for share;
 if not found then return false;end if;
 perform 1 from private.attendance_v2_self_read_grants a
 join public.organization_members m on (m.id,m.organization_id,m.user_id)=(a.membership_id,a.organization_id,a.actor_id)
 join private.attendance_v2_office_controls control on control.organization_id=a.organization_id
 where (a.organization_id,a.actor_id,a.staff_id,a.grant_version)=(g.organization_id,g.actor_id,c.staff_id,g.grant_version)
   and a.revoked_at is null and control.state_version=g.mode_version and control.mode='formal' for share of a,m,control;
 if not found then return false;end if;
 t:=clock_timestamp();
 if g.valid_from>t or g.expires_at<=t or cutoff<=t or not private.attendance_v2_privilege_session_at(t)
   then return false;end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(g.organization_id,c.staff_id,g.actor_id,c.work_date,t);
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
   is distinct from (g.employer_id,g.worker_id,g.assignment_version) then return false;end if;
 if p_operation='request-own-correction' then
  if auth.uid() is distinct from g.actor_id or private.attendance_v2_check_punch_permit(
    g.organization_id,g.mode_version,g.grant_version,t) is distinct from g then return false;end if;
 else
  select * into strict reviewer from private.attendance_v2_identity_actor_account(g.employer_id,auth.uid(),t,(t at time zone 'Asia/Tokyo')::date);
  subject:=private.resolve_attendance_v2_identity_person_at(g.employer_id,g.worker_id,g.actor_id,t);
  other_person:=private.resolve_attendance_v2_identity_person_at(g.employer_id,reviewer.staff_id,auth.uid(),t);
  if subject->>'personId' is null or other_person->>'personId' is null
    or subject->>'personId'=other_person->>'personId' then return false;end if;
 end if;
 office:=private.attendance_v2_office_source_scope(g.organization_id,g.employer_id,c.work_date,c.work_date+1);
 source:=private.resolve_attendance_v2_office_source_selection(g.organization_id,g.employer_id,g.office_id,c.work_date,c.work_date+1,g.mode_version);
 if (office->>'officeId',office->>'bindingVersion',source->>'status',source->>'sourceSelection',source->>'selectionRevision',source->>'headVersion')
   is distinct from (g.office_id::text,g.binding_version::text,'configured','clock',g.selection_revision::text,g.selection_head::text)
   then return false;end if;
 if p_operation='approve' and not exists(
   select from private.attendance_v2_correction_events e join private.attendance_v2_punch_correction_inputs i using(review_key,candidate_key)
    where e.review_key=p_key and e.event_key=c.application_event and e.operation='request-own-correction'
    and i.receipt_snapshot=private.attendance_v2_punch_day_source(g,c.work_date))
   then return false;end if;
 return least(g.expires_at,cutoff)>clock_timestamp() and private.attendance_v2_privilege_session_at(clock_timestamp());
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return false;
end $$;
revoke all on function private.attendance_v2_punch_correction_scope(uuid,text) from public,anon,authenticated,service_role,mcp_import;

alter function private.attendance_v2_correction_scope(uuid,text) rename to attendance_v2_base_correction_scope;
revoke all on function private.attendance_v2_base_correction_scope(uuid,text) from public,anon,authenticated,service_role,mcp_import;
create function private.attendance_v2_correction_scope(p_review_key uuid,p_operation text)
returns table (organization_id uuid,staff_id uuid,subject_label text,actor_id uuid,
  subject_actor_id uuid,assignment_version bigint,mode_version bigint,control_version bigint,grant_version bigint)
language plpgsql volatile security invoker set search_path='' as $$
declare s record;
begin
 select * into s from private.attendance_v2_base_correction_scope(p_review_key,p_operation);
 if not found then return;end if;
 if exists(select from private.attendance_v2_punch_correction_days l where l.review_key=p_review_key)
   and private.attendance_v2_punch_correction_scope(p_review_key,p_operation) is not true then return;end if;
 return query select s.organization_id,s.staff_id,s.subject_label,s.actor_id,s.subject_actor_id,
   s.assignment_version,s.mode_version,s.control_version,s.grant_version;
end $$;
revoke all on function private.attendance_v2_correction_scope(uuid,text) from public,anon,authenticated,service_role,mcp_import;

-- Lock with the punch writer and repeat the checks at the event boundary.
-- A changed source can be returned to the worker, never approved as current.
create function private.attendance_v2_pin_punch_correction()
returns trigger language plpgsql security invoker set search_path='' as $$
declare g private.attendance_v2_punch_permits%rowtype;
begin
 if not exists(select from private.attendance_v2_punch_correction_days where review_key=new.review_key) then return new;end if;
 select p.* into strict g from private.attendance_v2_punch_permits p
 join private.attendance_v2_punch_correction_days l using(decision_id)
 where l.review_key=new.review_key for update of p nowait;
 if not exists(select from private.attendance_v2_punch_correction_inputs i
  join private.attendance_v2_punch_correction_days l using(review_key)
  join private.attendance_v2_correction_candidates c using(review_key,candidate_key)
  where i.review_key=new.review_key and i.candidate_key=new.candidate_key
    and (new.operation<>'request-own-correction' or i.request_id=new.request_id)
    and (new.operation='remand' or i.receipt_snapshot=private.attendance_v2_punch_day_source(g,l.work_date))
    and c.worked_seconds*1000=(i.receipt_snapshot->>'workedMs')::bigint+i.corrected_until_ms-(i.receipt_snapshot->>'until')::bigint)
   or private.attendance_v2_punch_correction_scope(new.review_key,new.operation) is not true then
  raise exception using errcode='40001',message='clock correction changed';
 end if;
 return new;
end $$;
revoke all on function private.attendance_v2_pin_punch_correction() from public,anon,authenticated,service_role,mcp_import;
create trigger pin_punch_correction before insert on private.attendance_v2_correction_events
 for each row execute function private.attendance_v2_pin_punch_correction();

create function private.attendance_v2_punch_correction_state(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 g private.attendance_v2_punch_permits%rowtype;
 c private.attendance_v2_correction_cases%rowtype;
 last_app record; prev record;
 raw_day jsonb; app jsonb; target text;
begin
 g:=private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp());
 if p_decision is null or g.decision_id is distinct from p_decision or p_day is null then return null; end if;
 select o.* into strict c from private.attendance_v2_correction_cases o
 join private.attendance_v2_punch_correction_days l using(review_key,work_date,rule_revision)
 where l.decision_id=g.decision_id and l.work_date=p_day and o.organization_id=p_org and o.subject_actor_id=auth.uid() for share of o;
 app:=public.read_attendance_v2_correction(c.review_key,'own');
 if app->>'expectedRevision' is distinct from c.state_version::text then return null;end if;
 raw_day:=private.attendance_v2_punch_day_source(g,c.work_date);
 if raw_day is null then return null;end if;
 select n.worked_seconds,s.receipt_snapshot,s.corrected_until_ms,e.reason into last_app
 from private.attendance_v2_correction_events e join private.attendance_v2_punch_correction_inputs s using(review_key,candidate_key)
 join private.attendance_v2_correction_candidates n using(review_key,candidate_key)
 where e.review_key=c.review_key and e.event_key=c.application_event;
 if not found and c.application_event is not null then return null;end if;
 select n.worked_seconds,s.receipt_snapshot,s.corrected_until_ms into prev
 from private.attendance_v2_correction_events e join private.attendance_v2_punch_correction_inputs s using(review_key,candidate_key)
 join private.attendance_v2_correction_candidates n using(review_key,candidate_key)
 where e.review_key=c.review_key and e.event_key=c.approval_event;
 if not found and c.approval_event is not null then return null;end if;
 target:=app->>'applicationState';
 if target not in ('not-submitted','pending','approved','returned') or target is null
    or private.attendance_v2_punch_correction_scope(c.review_key,'request-own-correction') is not true then return null; end if;
 if target='pending' and last_app.receipt_snapshot is distinct from raw_day
    or target='approved' and prev.receipt_snapshot is distinct from raw_day then target:='source-changed';end if;
 return jsonb_build_object('source',raw_day,'case',app,'view',jsonb_build_object(
   'date',p_day,'state',target,'originalMs',raw_day->'workedMs','originalUntil',raw_day->'until',
   'approvedSeconds',prev.worked_seconds,'applicationSeconds',last_app.worked_seconds,'reason',last_app.reason,
   'requestedUntil',last_app.corrected_until_ms,'editable',app->>'applicationState'<>'pending',
   'provisionalMs',case when target='pending' then last_app.worked_seconds*1000
     when prev.receipt_snapshot=raw_day then prev.worked_seconds*1000 else (raw_day->>'workedMs')::bigint end,
   'pin',private.attendance_v2_month_close_hash(jsonb_build_array(app,raw_day,g.decision_id,c.approval_event))));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function private.attendance_v2_punch_correction_state(uuid,bigint,bigint,uuid,date)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_punch_correction(
 p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,p_day date
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb;
begin
 s:=private.attendance_v2_punch_correction_state(p_org,p_mode,p_grant,p_decision,p_day);
 if s is null then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.punch.correction_read','attendance_v2_correction',s#>>'{case,reviewKey}',auth.jwt()->>'session_id','success');
 if private.attendance_v2_punch_correction_state(p_org,p_mode,p_grant,p_decision,p_day) is distinct from s then
  raise exception using errcode='40001',message='correction changed';
 end if;
 return s->'view';
exception when serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;

-- The caller supplies a wall-clock departure, never an approved duration,
-- a subject, a prior event, or a candidate. The request and new evidence
-- commit together with the existing #291 audit entry.
create function public.request_attendance_v2_punch_correction(
 p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,p_day date,p_pin text,
 p_until_second integer,p_reason text,p_request uuid
) returns boolean language plpgsql volatile security definer set search_path='' as $$
declare
 st jsonb; src jsonb; state_now jsonb; out_ms bigint; total_ms bigint; c private.attendance_v2_correction_cases%rowtype;
 new_key uuid:=gen_random_uuid(); applied jsonb;
begin
 if p_request is null or p_pin is null or p_until_second is null or p_until_second not between 1 and 86399
  or p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 or octet_length(p_reason)>2000 then return false;end if;
 st:=private.attendance_v2_punch_correction_state(p_org,p_mode,p_grant,p_decision,p_day);
 if st#>>'{view,pin}' is distinct from p_pin or st#>'{view,editable}' is distinct from 'true'::jsonb then return false;end if;
 src:=st->'source';
 out_ms:=(src->>'midnight')::bigint+p_until_second::bigint*1000;
 total_ms:=(src->>'workedMs')::bigint+out_ms-(src->>'until')::bigint;
 if out_ms<=(src->>'lastStart')::bigint or out_ms>extract(epoch from clock_timestamp())*1000
   or total_ms not between 1 and 86400000 or total_ms%1000<>0 then return false;end if;
 perform 1 from private.attendance_v2_punch_permits g where g.decision_id=p_decision and g.actor_id=auth.uid()
    and out_ms>=extract(epoch from g.valid_from)*1000 and out_ms<extract(epoch from g.expires_at)*1000 for update nowait;
 if not found then return false;end if;
 select * into strict c from private.attendance_v2_correction_cases where review_key=(st#>>'{case,reviewKey}')::uuid for update nowait;
 if private.attendance_v2_punch_correction_state(p_org,p_mode,p_grant,p_decision,p_day) is distinct from st then return false;end if;
 update private.attendance_v2_correction_cases set input_revision=gen_random_uuid()
  where review_key=c.review_key returning * into strict c;
 insert into private.attendance_v2_correction_candidates(review_key,candidate_key,input_revision,rule_revision,worked_seconds,complete)
  values(c.review_key,new_key,c.input_revision,c.rule_revision,total_ms/1000,true);
 insert into private.attendance_v2_punch_correction_inputs(review_key,candidate_key,request_id,receipt_snapshot,corrected_until_ms)
  values(c.review_key,new_key,p_request,src,out_ms);
 state_now:=public.read_attendance_v2_correction(c.review_key,'own');
 applied:=public.write_attendance_v2_correction(c.review_key,'request-own-correction',
    (state_now->>'expectedRevision')::bigint,p_mode,(st#>>'{case,controlVersion}')::bigint,
    c.assignment_version,(st#>>'{case,grantVersion}')::bigint,null,p_request,new_key,btrim(p_reason));
 if applied->>'status' is distinct from 'confirmed'
   or applied->>'requestId' is distinct from p_request::text
   or private.attendance_v2_punch_correction_scope(c.review_key,'request-own-correction') is not true then
  raise exception using errcode='40001',message='punch correction changed';
 end if;
 return true;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available then return false;
end $$;
revoke all on function public.read_attendance_v2_punch_correction(uuid,bigint,bigint,uuid,date),
 public.request_attendance_v2_punch_correction(uuid,bigint,bigint,uuid,date,text,integer,text,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_punch_correction(uuid,bigint,bigint,uuid,date),
 public.request_attendance_v2_punch_correction(uuid,bigint,bigint,uuid,date,text,integer,text,uuid)
 to authenticated;
