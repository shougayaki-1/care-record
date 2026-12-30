-- #297. A separately authorised visit can be used as a clock-in
-- reference. The selected care-record duty remains the only actual
-- source. Nothing on the V1 report write path waits for this operation.
create table private.attendance_v2_visit_punch_mandates(
 mandate_id uuid primary key, basis_id uuid not null unique,
 submit_grant bigint not null references private.attendance_v2_privilege_events,
 report_id uuid not null references public.reports,
 work_date date not null check(isfinite(work_date)),
 registered_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null,
 check(isfinite(expires_at) and expires_at>registered_at),
 unique(submit_grant,work_date)
);
create table private.attendance_v2_visit_punch_links(
 mandate_id uuid primary key references private.attendance_v2_visit_punch_mandates,
 organization_id uuid not null, worker_id uuid not null, work_date date not null,
 receipt_id uuid not null unique references private.attendance_v2_punch_receipts,
 source_id uuid not null references public.record_versions, approval_id uuid not null references public.record_versions,
 source_pin text not null, recorded_at timestamptz not null default clock_timestamp(),
 unique(organization_id,worker_id,work_date)
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_visit_punch_mandates','attendance_v2_visit_punch_links'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger keep_visit_punch before update or delete or truncate on private.%I
   for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;
create function public.review_attendance_v2_visit_punch(p_org uuid,p_day date,p_action text,p_expected text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 v jsonb; s jsonb; source jsonb; meta jsonb; basis jsonb; reply jsonb; receipt jsonb; at_ms bigint;
 m private.attendance_v2_visit_punch_mandates%rowtype;
 l private.attendance_v2_visit_punch_links%rowtype;
 stamp timestamptz; marker text; worker uuid; legacy uuid; op text;
begin
 if p_org is null or p_day is null or not isfinite(p_day) or p_action is null or p_action not in('open','link')
    or current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.jwt()->>'client_id' is not null or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 v:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false);
 s:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',true);
 if v is null or s is null or private.attendance_v2_visit_duty_same_subject(v,s) is not true
    or s->'scope'->'selection'->>'sourceSelection' is distinct from 'care_records' then return null;end if;
 select * into m from private.attendance_v2_visit_punch_mandates
   where submit_grant=(s->>'grant')::bigint and work_date=p_day for no key update;
 if not found or private.can_access_report(m.report_id) is not true then return null;end if;
 perform 1 from public.reports r join public.clients c on c.id=r.client_id and c.organization_id=p_org
  where r.id=m.report_id and r.deleted_at is null and c.deleted_at is null for share of r,c;
 if not found then return null;end if;
 stamp:=clock_timestamp();
 if m.expires_at<=stamp or m.registered_at>stamp then return null;end if;
 worker:=(s->>'worker')::uuid; legacy:=(s->'scope'->>'legacyStaff')::uuid;
 source:=private.attendance_v2_visit_duty_source_snapshot(s,p_day,stamp);
 meta:=private.attendance_v2_visit_duty_native_meta(p_org,legacy,p_day,stamp);
 if source->>'status' is distinct from 'observed' or meta is null then return null;end if;
 select r into basis from jsonb_array_elements(meta->'refs') r where r->>'reportId'=m.report_id::text;
 if basis is null or basis->>'sourceRevisionId' is null or basis->>'approvalBearingRevisionId' is null
    or basis->>'startSecond' is null then return null;end if;
 at_ms:=(basis->>'startSecond')::bigint*1000;
 marker:=private.attendance_v2_month_close_hash(jsonb_build_array(s->>'mode',v->>'grant',s->>'grant',
   source->>'revisionPin',m.mandate_id,basis));
 select * into l from private.attendance_v2_visit_punch_links where organization_id=p_org and worker_id=worker and work_date=p_day;
 if found then
  if l.mandate_id<>m.mandate_id or l.source_pin<>marker then return null;end if;
  op:='linked';
 else
  if exists(select from private.attendance_v2_punch_receipts r where r.organization_id=p_org and r.worker_id=worker
   and r.kind='clock_in' and (to_timestamp(r.occurred_ms/1000.0) at time zone 'Asia/Tokyo')::date=p_day) then return null;end if;
  op:='ready';
 end if;
 if p_action='link' then
  if p_expected is distinct from marker then return null;end if;
  if op='ready' then
   receipt:=private.attendance_v2_store_punch(p_org,(s->>'employer')::uuid,(s->>'office')::uuid,worker,
    auth.uid(),(s->>'assignment')::bigint,(s->>'mode')::bigint,gen_random_uuid(),'clock_in',at_ms);
   if receipt is null or receipt->>'clockReview' is not null then raise check_violation;end if;
   insert into private.attendance_v2_visit_punch_links(mandate_id,organization_id,worker_id,work_date,receipt_id,
     source_id,approval_id,source_pin)
    values(m.mandate_id,p_org,worker,p_day,(receipt->>'originalRecordId')::uuid,
      (basis->>'sourceRevisionId')::uuid,(basis->>'approvalBearingRevisionId')::uuid,marker);
   op:='linked';
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_org,auth.uid(),'attendance_v2.punch.link_visit','attendance_v2_punch_receipt',receipt->>'originalRecordId',
      auth.jwt()->>'session_id',m.mandate_id::text,'success');
  end if;
 else
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.punch.visit_read','attendance_v2_visit_punch',m.mandate_id::text,
      auth.jwt()->>'session_id',gen_random_uuid()::text,'success');
 end if;
 reply:=jsonb_build_object('state',op,'marker',marker,'time',at_ms);
 if v is distinct from private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false)
   or s is distinct from private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-submit-own',true)
   or source is distinct from private.attendance_v2_visit_duty_source_snapshot(s,p_day,clock_timestamp())
   or meta is distinct from private.attendance_v2_visit_duty_native_meta(p_org,legacy,p_day,clock_timestamp())
   or m.expires_at<=clock_timestamp() then raise check_violation;end if;
 return reply;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected or data_exception then return null;
end $$;
revoke all on function public.review_attendance_v2_visit_punch(uuid,date,text,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_visit_punch(uuid,date,text,text) to authenticated;
