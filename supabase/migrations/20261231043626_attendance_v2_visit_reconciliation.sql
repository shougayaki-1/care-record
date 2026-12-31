-- #290. Claim quantities are explicit attestations of an approved source,
-- never inferred from a quota, a gap or a care record. One per report, not
-- per staff member. No V1 trigger, history rewrite, export or billing call.
create table private.attendance_v2_visit_claims (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations,
 report_id uuid not null references public.reports, provision_revision uuid not null references public.record_versions,
 approval_revision uuid not null references public.record_versions,
 previous_id uuid unique references private.attendance_v2_visit_claims,
 actor_id uuid not null, confirm_grant bigint not null references private.attendance_v2_privilege_events(version),
 request_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp(),
 billed_seconds int check(billed_seconds between 0 and 86400),
 burden_id uuid unique, burden_seconds int not null check(burden_seconds between 0 and 86400),
 reason text check(reason=btrim(reason) and length(reason) between 1 and 240 and reason!~'[[:cntrl:]]'),
 check((burden_seconds>0)=(burden_id is not null) and (burden_seconds>0)=(reason is not null)),
 check(billed_seconds is not null or burden_seconds=0)
);
create unique index attendance_v2_visit_claim_root on private.attendance_v2_visit_claims(organization_id,report_id) where previous_id is null;
create index attendance_v2_visit_claim_origin on private.attendance_v2_visit_claims(organization_id,report_id,recorded_at desc);
-- The employee selects a reason on the declaration. It is not authority to
-- modify a report. Return the specific approved revision through V1 first.
create table private.attendance_v2_visit_extensions (
 declaration_id uuid not null references private.attendance_v2_visit_duty_declarations(declaration_id), organization_id uuid not null,
 report_id uuid not null references public.reports, provision_revision uuid not null references public.record_versions,
 approval_revision uuid not null references public.record_versions, proposed_end int not null check(proposed_end between 1 and 86399),
 reason text not null check(reason in ('extension','error','other')),
 primary key(declaration_id,report_id)
);
create table private.attendance_v2_visit_returns (
 declaration_id uuid not null, report_id uuid not null, foreign key(declaration_id,report_id)
   references private.attendance_v2_visit_extensions(declaration_id,report_id),
 primary key(declaration_id,report_id), remand_revision uuid unique not null references public.record_versions,
 reviewer uuid not null, request_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp()
);
do $$ declare t text;
begin
 foreach t in array array['attendance_v2_visit_claims','attendance_v2_visit_extensions','attendance_v2_visit_returns'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('alter table private.%I force row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
   execute format('create trigger immutable_visit_reconciliation before update or delete or truncate on private.%I
     for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

create function private.attendance_v2_visit_claim_head(p_org uuid,p_report uuid)
returns private.attendance_v2_visit_claims language sql stable security invoker set search_path='' as $$
 select c.* from private.attendance_v2_visit_claims c where c.organization_id=p_org and c.report_id=p_report
  and not exists(select from private.attendance_v2_visit_claims n where n.previous_id=c.id)
$$;
-- Apply the same equivalence as #290's original comparison. A fresh V1
-- approval for a spelling change preserves a claim. A material change
-- followed by a change back cannot revive a superseded claim.
create function private.attendance_v2_visit_claim_state(c private.attendance_v2_visit_claims,v jsonb)
returns text language plpgsql stable security invoker set search_path='' as $$
declare s int:=(v->>'endSecond')::bigint-(v->>'startSecond')::bigint;
begin
 if c.id is null then return 'unlinked';end if;
 if c.report_id is distinct from (v->>'reportId')::uuid then return 'stale';end if;
 if c.provision_revision is distinct from (v->>'sourceRevisionId')::uuid and not exists(
    select from public.record_versions b join public.record_versions n on
     (n.resource_id,n.resource_type,n.organization_id)=(b.resource_id,b.resource_type,b.organization_id)
    where b.id=c.provision_revision and n.id=(v->>'sourceRevisionId')::uuid and n.version_number>b.version_number
     and b.organization_id=c.organization_id and b.resource_id=c.report_id and b.resource_type='report'
     and private.attendance_v2_report_shape(n.snapshot)=private.attendance_v2_report_shape(b.snapshot)
     and not exists(select from public.record_versions x where x.resource_id=b.resource_id and x.resource_type='report'
      and x.version_number>b.version_number and (x.organization_id is distinct from b.organization_id
      or coalesce(x.snapshot->'report'->>'deleted_at',x.snapshot->>'deleted_at') is not null
      or (x.snapshot?'report' and private.attendance_v2_report_shape(x.snapshot) is distinct from private.attendance_v2_report_shape(b.snapshot)))))
 then return 'stale';end if;
 return case when c.billed_seconds is null or c.billed_seconds+c.burden_seconds<s then 'pending'
  when c.billed_seconds+c.burden_seconds>s then 'conflict'
  when c.burden_id is not null then 'excluded' else 'matched' end;
end$$;
-- Only linked reports hold their own dependent sources. Existing providers
-- without a billing source do not acquire a new mandatory workflow.
create function private.attendance_v2_visit_claims_clear(p_org uuid,p_legacy uuid,p_day date,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
 select not exists(select from jsonb_array_elements(private.attendance_v2_raw_visit_meta(p_org,p_legacy,p_day,p_at)->'refs') v
  cross join lateral private.attendance_v2_visit_claim_head(p_org,(v->>'reportId')::uuid) c
  where c.id is not null and (c.recorded_at>p_at or private.attendance_v2_visit_claim_state(c,v) not in ('matched','excluded')))
$$;
alter function private.attendance_v2_visit_duty_approved_snapshot(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz,jsonb)
 rename to attendance_v2_visit_duty_before_claim;
create function private.attendance_v2_visit_duty_approved_snapshot(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_at timestamptz,p_scope jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s jsonb;
begin
 s:=private.attendance_v2_visit_duty_before_claim(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode,p_at,p_scope);
 if s->>'status'='confirmed' and not private.attendance_v2_visit_claims_clear(p_org,(p_scope->>'legacyStaff')::uuid,p_day,p_at)
 then return '{"status":"held","reason":"source-unconfirmed"}'::jsonb;end if;
 return s;
end$$;
alter function private.attendance_v2_multi_office_visit(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz)
 rename to attendance_v2_multi_visit_before_claim;
create function private.attendance_v2_multi_office_visit(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s jsonb; legacy uuid;
begin
 s:=private.attendance_v2_multi_visit_before_claim(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode,p_at);
 if s is null then return null;end if;
 select legacy_staff_id into legacy from private.attendance_v2_identity_revisions where version=p_assignment and organization_id=p_org and staff_id=p_worker;
 if legacy is null or not private.attendance_v2_visit_claims_clear(p_org,legacy,p_day,p_at) then return null;end if;
 return s;
end$$;

-- Submit via the existing visit-duty RPC, including its gate, nonce, close
-- and exact-head guards. Fail the entire transaction on an ambiguous link.
create function public.submit_attendance_v2_visit_extension(
 p_organization_id uuid,p_work_date date,p_mode_version bigint,p_view_grant bigint,p_submit_grant bigint,
 p_expected_source_pin text,p_request_id uuid,p_kind text,p_intervals jsonb,p_complete boolean,p_reason text,
 p_extensions jsonb,p_expected_head uuid default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;a jsonb;v jsonb;x jsonb;refs jsonb;midnight bigint;
begin
 if jsonb_typeof(p_extensions) is distinct from 'array' or jsonb_array_length(p_extensions) not between 1 and 32
  then return '{"status":"held"}'::jsonb;end if;
 result:=public.submit_attendance_v2_visit_duty_day(p_organization_id,p_work_date,p_mode_version,p_view_grant,p_submit_grant,
    p_expected_source_pin,p_request_id,p_kind,p_intervals,p_complete,p_reason,p_expected_head);
 if result->>'status' is distinct from 'submitted' then return result;end if;
 a:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false);
 if a is null or (a->>'grant')::bigint is distinct from p_view_grant then raise check_violation;end if;
 midnight:=extract(epoch from p_work_date::timestamp at time zone 'Asia/Tokyo')::bigint;
 refs:=private.attendance_v2_read_v1_service_source_day(p_organization_id,
   (a->'scope'->>'legacyStaff')::uuid,p_work_date,clock_timestamp())->'visits';
 for x in select value from jsonb_array_elements(p_extensions) loop
  if not exists(select from jsonb_array_elements(p_intervals) y where y->>'category'='service'
    and y->'startSecond'=x->'startSecond' and y->'endSecond'=x->'endSecond') then raise check_violation;end if;
  select item into strict v from jsonb_array_elements(refs) item
    where (item->>'startSecond')::bigint=midnight+(x->>'startSecond')::int
     and (item->>'endSecond')::bigint=midnight+(x->>'originalEnd')::int
     and (item->>'endSecond')::bigint<midnight+(x->>'endSecond')::int;
  if exists(select from jsonb_array_elements(refs) y where y->>'reportId'<>v->>'reportId'
    and ((y->>'startSecond')::bigint=(v->>'startSecond')::bigint
      or ((y->>'startSecond')::bigint<midnight+(x->>'endSecond')::int and (y->>'endSecond')::bigint>(v->>'endSecond')::bigint)))
   then raise check_violation;end if;
  insert into private.attendance_v2_visit_extensions
   values((result->>'id')::uuid,p_organization_id,(v->>'reportId')::uuid,(v->>'sourceRevisionId')::uuid,
    (v->>'approvalBearingRevisionId')::uuid,(x->>'endSecond')::int,x->>'reason');
 end loop;
 if (private.attendance_v2_visit_duty_source_snapshot(a,p_work_date,clock_timestamp())->>'revisionPin')
     is distinct from p_expected_source_pin then raise check_violation;end if;
 return result;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation then return '{"status":"held"}'::jsonb;
end$$;

-- One projection for the review list and for the final locked write check.
-- Private reference fields stay inside the RPC. The worker never receives
-- a claim, a client identifier, a raw report id or another worker's hours.
create function private.attendance_v2_visit_comparisons(p_org uuid,p_day date,p_grant bigint,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 a jsonb;source jsonb;label text;v jsonb;refs jsonb;cards jsonb:='[]'::jsonb;legacy uuid;state text;work int;extra int;
 d private.attendance_v2_visit_duty_declarations%rowtype;c private.attendance_v2_visit_claims%rowtype;
 e private.attendance_v2_visit_extensions%rowtype;review uuid;midnight bigint;services int4multirange;duties int4multirange;
begin
 a:=private.attendance_v2_visit_duty_authority(p_org,p_day,'attendance-visit-duty-confirm',p_grant,p_write);
 if a is null or private.has_management_permission(p_org,auth.uid(),'reports') is not true then return null;end if;
 legacy:=(a->'scope'->>'legacyStaff')::uuid;
 source:=private.attendance_v2_visit_duty_source_snapshot(a,p_day,clock_timestamp());
 if source->>'status' is distinct from 'observed' then return null;end if;
 label:=private.attendance_v2_ordinary_staff_label(p_org,(a->>'employer')::uuid,(a->>'worker')::uuid,
   (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,clock_timestamp(),false);
 if label is null then return null;end if;
 refs:=private.attendance_v2_read_v1_service_source_day(p_org,legacy,p_day,clock_timestamp())->'visits';
 midnight:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
 d:=private.attendance_v2_visit_duty_head(a,p_day);
 if d.declaration_id is not null and (not private.attendance_v2_visit_duty_matches(d,a) or d.actor_id=auth.uid()
   or d.subject_person_id=(a->>'actorPerson')::uuid) then return null;end if;
 select r.review_id into review from private.attendance_v2_visit_duty_reviews r where r.declaration_id=d.declaration_id
  and r.outcome='confirmed' and r.source_pin=source->>'revisionPin' and r.source_pin=d.source_pin;
 if review is not null then
  select range_agg(int4range((z->>'startSecond')::int,(z->>'endSecond')::int)) into duties
   from jsonb_array_elements(d.intervals) z where z->>'kind'='work';
  select range_agg(int4range((z->>'startSecond')::int,(z->>'endSecond')::int)) into services
   from jsonb_array_elements(source->'intervals') z;
  select sum(upper(i)-lower(i)) into work from unnest(duties) i;
  select coalesce(sum(upper(i)-lower(i)),0) into extra from unnest(duties-services) i;
 end if;
 for v in select value from jsonb_array_elements(refs) order by (value->>'startSecond')::bigint,value->>'reportId' loop
  if not exists(select from public.reports r where r.id=(v->>'reportId')::uuid and r.deleted_at is null
    and private.can_access_report(r.id) and private.can_record_action_for_client(p_org,r.client_id,'view')
    and private.can_record_action_for_client(p_org,r.client_id,'approve')) then continue;end if;
  c:=private.attendance_v2_visit_claim_head(p_org,(v->>'reportId')::uuid);
  state:=private.attendance_v2_visit_claim_state(c,v);
  select * into e from private.attendance_v2_visit_extensions x where x.declaration_id=d.declaration_id and x.organization_id=p_org
    and (x.report_id,x.provision_revision,x.approval_revision)=((v->>'reportId')::uuid,(v->>'sourceRevisionId')::uuid,(v->>'approvalBearingRevisionId')::uuid)
    and d.source_pin=source->>'revisionPin' and not exists(select from private.attendance_v2_visit_duty_reviews y where y.declaration_id=x.declaration_id);
  cards:=cards||jsonb_build_array(jsonb_build_object('ref',v,'head',d.declaration_id,'claim',c.id,'view',jsonb_build_object(
   'pin',private.attendance_v2_month_close_hash(jsonb_build_array('visit-claim',auth.uid(),auth.jwt()->>'session_id',p_org,p_day,
      p_grant,a->'mode',source->'revisionPin',v,d.declaration_id,review,e.reason,e.proposed_end,c.id,state)),
   'grant',p_grant,'worker',label,'state',state,'work',work,'extra',extra,
   'startSecond',(v->>'startSecond')::bigint-midnight,'endSecond',(v->>'endSecond')::bigint-midnight,
   'billed',case when state<>'stale' then c.billed_seconds end,
   'burden',case when state<>'stale' then c.burden_seconds end,
   'reason',case when state<>'stale' then c.reason end,'change',e.reason,'proposedEnd',e.proposed_end)));
 end loop;
 if private.attendance_v2_visit_duty_authority(p_org,p_day,'attendance-visit-duty-confirm',p_grant,p_write) is distinct from a
   or private.attendance_v2_visit_duty_head(a,p_day) is distinct from d
   or private.attendance_v2_visit_duty_source_snapshot(a,p_day,clock_timestamp()) is distinct from source
   or refs is distinct from private.attendance_v2_read_v1_service_source_day(p_org,legacy,p_day,clock_timestamp())->'visits'
   or private.has_management_permission(p_org,auth.uid(),'reports') is not true then return null;end if;
 return cards;
end$$;

create function public.attendance_v2_visit_reconciliation(p_org uuid,p_day date,p_action text,p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 g bigint;item jsonb;cards jsonb:='[]'::jsonb;v jsonb;request uuid;r public.reports%rowtype;new_id uuid;
 billed int;burden int;reason text;last_id uuid;last_version bigint;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true
   or p_day is null or p_day>=(clock_timestamp() at time zone 'Asia/Tokyo')::date
   or private.has_management_permission(p_org,auth.uid(),'reports') is not true then return null;end if;
 if p_action='list' then
  for g in select x.version from private.attendance_v2_visit_duty_worker_candidates(
    p_org,'attendance-visit-duty-confirm',p_day,clock_timestamp()) x order by x.version loop
   for item in select value from jsonb_array_elements(private.attendance_v2_visit_comparisons(p_org,p_day,g,false)) loop
    cards:=cards||jsonb_build_array(item->'view');
   end loop;
  end loop;
  if private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return null;end if;
  return cards;
 end if;
 if p_action is null or p_action not in ('claim','pending','return') or jsonb_typeof(p_input) is distinct from 'object' then return null;end if;
 g:=(p_input->>'grant')::bigint;request:=(p_input->>'request')::uuid;
 if g is null or request is null then return null;end if;
 select z into strict item from jsonb_array_elements(private.attendance_v2_visit_comparisons(p_org,p_day,g,true)) z
   where z->'view'->>'pin'=p_input->>'pin';
 v:=item->'ref';
 -- Same serialization order as save_report_versioned. A changed, revoked or
 -- replayed source can never issue a new version from a stale browser tab.
 perform pg_advisory_xact_lock(hashtextextended('report-save:'||(v->>'reportId'),0));
 select * into strict r from public.reports where id=(v->>'reportId')::uuid and status='approved'
  and current_revision_id=(v->>'sourceRevisionId')::uuid and deleted_at is null for update;
 if not exists(select from jsonb_array_elements(private.attendance_v2_visit_comparisons(p_org,p_day,g,true)) z where z=item)
   then return null;end if;
 if p_action='return' then
   if coalesce(item->'view'->>'change','') not in ('extension','error') then return null;end if;
   perform public.transition_reports_authorized(p_org,array[r.id],'remand');
   select x.id,x.version_number into strict last_id,last_version from public.record_versions x
     where x.organization_id=p_org and x.resource_type='report' and x.resource_id=r.id
     order by version_number desc limit 1;
   if last_version<>r.current_version+2 or not exists(select from public.record_versions x where x.id=last_id
     and x.actor_id=auth.uid() and x.snapshot->>'status'='remanded') then raise check_violation;end if;
   insert into private.attendance_v2_visit_returns(declaration_id,report_id,remand_revision,reviewer,request_id)
    values((item->>'head')::uuid,r.id,last_id,auth.uid(),request);
   new_id:=(item->>'head')::uuid;
 else
   if p_action='claim' then
    billed:=(p_input->>'billed')::int;burden:=(p_input->>'burden')::int;reason:=nullif(btrim(p_input->>'reason'),'');
    if billed is null or burden is null or jsonb_typeof(p_input->'billed')<>'number' or jsonb_typeof(p_input->'burden')<>'number'
     or (reason is not null and jsonb_typeof(p_input->'reason')<>'string') then return null;end if;
   else burden:=0;end if;
   insert into private.attendance_v2_visit_claims(organization_id,report_id,provision_revision,approval_revision,
     previous_id,actor_id,confirm_grant,request_id,billed_seconds,burden_id,burden_seconds,reason)
   values(p_org,r.id,r.current_revision_id,(v->>'approvalBearingRevisionId')::uuid,(item->>'claim')::uuid,auth.uid(),g,request,
     billed,case when burden>0 then gen_random_uuid() end,burden,reason) returning id into new_id;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.visit.'||p_action,
   case when p_action='return' then 'attendance_v2_visit_duty_declaration' else 'attendance_v2_visit_claim' end,
   new_id::text,auth.jwt()->>'session_id',request::text,'success');
 if private.attendance_v2_visit_duty_authority(p_org,p_day,'attendance-visit-duty-confirm',g,true) is null
   or private.has_management_permission(p_org,auth.uid(),'reports') is not true
   or private.can_access_report(r.id) is not true or private.can_record_action_for_client(p_org,r.client_id,'view') is not true
   or private.can_record_action_for_client(p_org,r.client_id,'approve') is not true then raise check_violation;end if;
 return '{"status":"saved"}'::jsonb;
exception when data_exception or no_data_found or too_many_rows or insufficient_privilege
 or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end$$;

-- Attendance never impersonates the employee or uses the checker as the
-- author. The employee submits the exact proposal after the V1 remand.
-- #212 then still needs the ordinary, independent V1 approval.
create function public.attendance_v2_visit_correction(p_org uuid,p_day date,p_action text,p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 a jsonb;s jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;item record;r public.reports%rowtype;
 cards jsonb:='[]'::jsonb;pin text;request uuid;staffs jsonb;content jsonb;res jsonb;midnight timestamptz;
begin
 if p_action is null or p_action not in ('list','submit') then return null;end if;
 a:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',p_action='submit');
 s:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',false);
 if a is null or s is null or not private.attendance_v2_visit_duty_same_subject(a,s) then return null;end if;
 d:=private.attendance_v2_visit_duty_head(a,p_day);
 if d.declaration_id is null or d.actor_id<>auth.uid() or not private.attendance_v2_visit_duty_matches(d,a)
   or exists(select from private.attendance_v2_visit_duty_reviews y where y.declaration_id=d.declaration_id) then return null;end if;
 midnight:=p_day::timestamp at time zone 'Asia/Tokyo';
 for item in select e.*,t.remand_revision from private.attendance_v2_visit_extensions e
   left join private.attendance_v2_visit_returns t using(declaration_id,report_id)
   where e.declaration_id=d.declaration_id and e.organization_id=p_org loop
  if item.remand_revision is null then
   if p_action='list' and exists(select from jsonb_array_elements(private.attendance_v2_read_v1_service_source_day(
     p_org,(a->'scope'->>'legacyStaff')::uuid,p_day,clock_timestamp())->'visits') q
     where q->>'sourceRevisionId'=item.provision_revision::text and q->>'approvalBearingRevisionId'=item.approval_revision::text)
   then
    select * into strict r from public.reports where id=item.report_id and current_revision_id=item.provision_revision;
    cards:=cards||jsonb_build_array(jsonb_build_object('pin',null,'reason',item.reason,
      'startSecond',extract(epoch from r.start_at-midnight)::int,'endSecond',extract(epoch from r.end_at-midnight)::int,'proposedEnd',item.proposed_end));
   end if;
   continue;
  end if;
  pin:=private.attendance_v2_month_close_hash(jsonb_build_array('visit-repair',auth.uid(),auth.jwt()->>'session_id',
   p_org,p_day,a->'mode',a->'grant',s->'grant',d.declaration_id,item.remand_revision));
  if p_action='submit' then
   if pin is distinct from p_input->>'pin' then continue;end if;
   perform pg_advisory_xact_lock(hashtextextended('report-save:'||item.report_id::text,0));
   perform 1 from public.reports where id=item.report_id for update;
  end if;
  select * into r from public.reports x where x.id=item.report_id and x.deleted_at is null and x.status='remanded'
   and x.current_revision_id=item.provision_revision and private.can_access_report(x.id)
   and private.can_record_action_for_client(p_org,x.client_id,'view') and private.can_save_report_target(p_org,x.client_id,x.id,'edit')
   and x.start_at>=midnight and x.end_at<midnight+make_interval(secs=>item.proposed_end)
   and item.remand_revision=(select h.id from public.record_versions h where h.organization_id=p_org and h.resource_type='report'
    and h.resource_id=x.id order by h.version_number desc limit 1)
   and exists(select from public.report_actual_staffs l where l.report_id=x.id and l.staff_id=(a->'scope'->>'legacyStaff')::uuid);
  if not found then continue;end if;
  if p_action='list' then
   cards:=cards||jsonb_build_array(jsonb_build_object('pin',pin,'reason',item.reason,
     'startSecond',extract(epoch from r.start_at-midnight)::int,'endSecond',extract(epoch from r.end_at-midnight)::int,'proposedEnd',item.proposed_end));
   continue;
  end if;
  request:=(p_input->>'request')::uuid;
  if request is null then return null;end if;
  select data into strict content from public.report_values where report_id=r.id for share;
  perform 1 from public.report_actual_staffs where report_id=r.id for share;
  select jsonb_agg(jsonb_build_object('staff_id',l.staff_id,'staff_role_id',l.staff_role_id) order by l.sort_order,l.id)
    into staffs from public.report_actual_staffs l where l.report_id=r.id;
  if staffs is null or not exists(select from public.record_versions v where v.id=r.current_revision_id and v.organization_id=p_org
    and v.resource_type='report' and v.resource_id=r.id and v.snapshot->'report_values'=content
    and v.snapshot->'report' @> jsonb_build_object('client_id',r.client_id,'start_at',r.start_at,'end_at',r.end_at,
      'shift_id',r.shift_id,'segment_id',r.segment_id,'actual_service_type_id',r.actual_service_type_id)
    and (select jsonb_agg(jsonb_build_object('staff_id',l->'staff_id','staff_role_id',l->'staff_role_id')
      order by (l->>'sort_order')::int,l->>'id') from jsonb_array_elements(v.snapshot->'report_actual_staffs') l)=staffs)
   then return null;end if;
  res:=public.save_report_versioned(p_org,r.id,r.client_id,r.shift_id,r.segment_id,r.start_at,
    midnight+make_interval(secs=>item.proposed_end),'pending',content,r.current_version,request,auth.jwt()->>'session_id',
    r.actual_service_type_id,staffs,case item.reason when 'extension' then '提供時間の延長' else '提供終了時刻の記録誤り' end);
  if res->>'replayed' is distinct from 'false' or res->>'recordId' is distinct from r.id::text
    or private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',true) is distinct from a
    or private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',false) is distinct from s
    then raise check_violation;end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.visit.corrected','attendance_v2_visit_duty_declaration',
    d.declaration_id::text,auth.jwt()->>'session_id',request::text,'success');
  return '{"status":"saved"}'::jsonb;
 end loop;
 if p_action<>'list' or private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false) is distinct from a
   or private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',false) is distinct from s
   or private.attendance_v2_visit_duty_head(a,p_day) is distinct from d then return null;end if;
 return cards;
exception when data_exception or no_data_found or too_many_rows or insufficient_privilege or integrity_constraint_violation
 or serialization_failure or deadlock_detected or sqlstate 'CR409' then return null;
end$$;
revoke all on function private.attendance_v2_visit_claim_head(uuid,uuid),
 private.attendance_v2_visit_claim_state(private.attendance_v2_visit_claims,jsonb),
 private.attendance_v2_visit_claims_clear(uuid,uuid,date,timestamptz),
 private.attendance_v2_visit_duty_approved_snapshot(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz,jsonb),
 private.attendance_v2_multi_office_visit(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz),
 private.attendance_v2_visit_comparisons(uuid,date,bigint,boolean),
 public.submit_attendance_v2_visit_extension(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,jsonb,uuid),
 public.attendance_v2_visit_reconciliation(uuid,date,text,jsonb),public.attendance_v2_visit_correction(uuid,date,text,jsonb)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.submit_attendance_v2_visit_extension(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,jsonb,uuid),
 public.attendance_v2_visit_reconciliation(uuid,date,text,jsonb),public.attendance_v2_visit_correction(uuid,date,text,jsonb)
 to authenticated;
notify pgrst,'reload schema';
