-- #288 / #290 / #291 / #292. Normal work evidence and period seals.
-- Existing visits, office work and immutable historical seals remain in place.
-- Only authorized RPCs may classify a pending original or append a decision.

-- The existing insert policy checks creator and staff scope. A create-only
-- caller is never an approver, including when using the Data API directly.
create policy "Internal work requires a review" on public.internal_work_records
 as restrictive for insert to authenticated with check (status = 'pending');

create table private.attendance_internal_reviews (
 review_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations,
 staff_id uuid not null,
 record_id uuid not null,
 actor_id uuid not null,
 request_id uuid not null,
 verb text not null check(verb in ('approve','remand','resubmit')),
 reason text check(length(reason) between 1 and 500),
 original jsonb not null,
 replacement jsonb not null,
 breaks tstzmultirange not null default '{}',
 request_pin text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 unique(organization_id,actor_id,request_id)
);
create index attendance_internal_review_subject on private.attendance_internal_reviews
 (organization_id,record_id,recorded_at desc);

-- An optional verified billing attestation belongs to one report, not each
-- staff assignment. Reuse #290's claim comparison without fabricating a grant.
create table private.attendance_work_claims (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations,
 staff_id uuid not null references public.staffs,
 work_date date not null,
 report_id uuid not null references public.reports,
 provision_revision uuid not null references public.record_versions,
 approval_revision uuid not null references public.record_versions,
 previous_id uuid unique references private.attendance_work_claims,
 actor_id uuid not null,
 request_id uuid not null,
 request_pin text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 billed_seconds int not null check(billed_seconds between 0 and 86400),
 burden_id uuid unique,
 burden_seconds int not null check(burden_seconds between 0 and 86400),
 reason text check(reason=btrim(reason) and length(reason) between 1 and 240 and reason!~'[[:cntrl:]]'),
 check((burden_seconds>0)=(burden_id is not null) and (burden_seconds>0)=(reason is not null)),
 unique(organization_id,actor_id,request_id)
);
create unique index attendance_work_claim_root on private.attendance_work_claims(organization_id,report_id)
 where previous_id is null;
create index attendance_work_claim_subject on private.attendance_work_claims(organization_id,report_id,recorded_at desc);

-- Normal work rules take effect on a specific JST day. There is no automatic
-- choice of week start, legal holiday, special weekly threshold or start date.
create table private.attendance_work_rules (
 rule_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations,
 effective_from date not null check(isfinite(effective_from)),
 week_start integer not null check(week_start between 0 and 6),
 weekly_hours integer not null check(weekly_hours in (40,44)),
 premium_start integer not null check(premium_start between 1 and 28),
 holiday integer not null check(holiday between -1 and 6),
 actor_id uuid not null,
 request_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 request_pin text not null,
 unique(organization_id,actor_id,request_id)
);
create index attendance_work_rule_current on private.attendance_work_rules
 (organization_id,effective_from desc,recorded_at desc);
create table private.attendance_work_holidays (
 holiday_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations,
 work_date date not null check(isfinite(work_date)),
 staff_id uuid references public.staffs,
 statutory boolean not null,
 change_kind text not null default 'designation'
   check(change_kind in ('designation','predesignated_substitute','retroactive_rest','restore')),
 pair_id uuid, paired_date date, original_side boolean, pair_proof jsonb,
 check(case when change_kind='designation' then num_nonnulls(pair_id,paired_date,original_side,pair_proof)=0
   else num_nonnulls(staff_id,pair_id,paired_date,original_side,pair_proof)=5
      and work_date<>paired_date and isfinite(paired_date) end),
 unique(pair_id,original_side),
 actor_id uuid not null,
 reason text not null check(length(reason) between 1 and 500),
 request_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 request_pin text not null,
 unique(organization_id,actor_id,request_id)
);
create index attendance_work_holiday_current on private.attendance_work_holidays
 (organization_id,work_date,recorded_at desc);

-- #300. These are explicit planning thresholds. A warning never invents
-- or discounts a worked interval and is independent of payroll approval.
create table private.attendance_work_limits (
 limit_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations,
 staff_id uuid not null references public.staffs,
 period_from date not null,
 period_until date not null check (isfinite(period_from) and isfinite(period_until)
   and period_until-period_from between 1 and 31),
 target_seconds integer check(target_seconds between 1 and 2678400),
 overtime_cap integer check(overtime_cap between 0 and 2678400),
 minimum_rest integer check(minimum_rest between 0 and 2678400),
 maximum_run integer check(maximum_run between 1 and 31),
 minimum_off integer check(minimum_off between 0 and 31),
 general_limits boolean not null,
 actor_id uuid not null,
 request_id uuid not null,
 request_pin text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 check(num_nonnulls(target_seconds,overtime_cap,minimum_rest,maximum_run,minimum_off)>0 or general_limits),
 unique(organization_id,actor_id,request_id)
);
create index attendance_work_limits_subject on private.attendance_work_limits
 (organization_id,staff_id,period_from,period_until,recorded_at desc);

-- An authorized grant is input, not a presumed entitlement. Time accounting
-- uses the original leave units; interim requests reserve no payroll seconds.
create table private.attendance_work_leave_grants (
 grant_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations,
 staff_id uuid not null,
 valid_from date not null,
 expires date not null check (isfinite(valid_from) and isfinite(expires) and valid_from < expires),
 kind text not null check(kind in ('statutory','custom')),
 label text not null check(length(label) between 1 and 48 and label=btrim(label)),
 paid boolean not null,
 day_minutes integer not null check(day_minutes between 2 and 1440 and day_minutes%2=0),
 available_minutes integer not null check(available_minutes between 1 and 14400000),
 half_boundary integer check(half_boundary between 1 and 1439),
 hourly_available integer check(hourly_available between 0 and available_minutes),
 actor_id uuid not null,
 request_id uuid not null,
 request_pin text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 unique (organization_id,actor_id,request_id),
 check(kind<>'statutory' or (label='年次有給休暇' and paid))
);
create index attendance_work_leave_subject on private.attendance_work_leave_grants
 (organization_id,staff_id,valid_from,expires);

create table private.attendance_work_events (
 event_id uuid primary key default gen_random_uuid(),
 revision bigint generated always as identity unique,
 organization_id uuid not null references public.organizations,
 staff_id uuid not null,
 work_date date not null check(isfinite(work_date)),
 actor_id uuid not null,
 originator uuid not null,
 request_id uuid not null,
 request_pin text not null,
 prior_id uuid unique references private.attendance_work_events,
 nonwork_id uuid references private.attendance_work_events,
 kind text not null check(kind in ('work','break','subtract','nonwork','clock-in','clock-out','leave','external')),
 state text not null check(state in ('pending','confirmed','remanded','cancelled')),
 continuity_id uuid references private.attendance_work_events,
 continuity_pin text check(continuity_pin ~ '^[0-9a-f]{64}$'),
 cross_midnight boolean not null default false,
 external_work jsonb check(external_work is null or jsonb_typeof(external_work)='array'),
 start_second integer check(start_second between 0 and 86399),
 end_second integer check(end_second between 1 and 86400 and end_second > start_second),
 -- Only the part supported independently of a primary record can survive
 -- its later withdrawal. The full requested interval remains in the log.
 credited int4multirange not null default '{}',
 basis_pin text not null,
 reason text check(length(reason) between 1 and 500),
 leave_id uuid,
 leave_unit text check(leave_unit in ('day','am','pm','hour')),
 charged_minutes int check(charged_minutes between 1 and 1440),
 leave_seconds int check(leave_seconds between 0 and 86400),
 recorded_at timestamptz not null default clock_timestamp(),
 unique(organization_id,actor_id,request_id),
 check((kind='leave')=(leave_id is not null and leave_unit is not null and charged_minutes is not null and leave_seconds is not null)),
 check((kind='external')=(external_work is not null)),
 check(continuity_id is null or continuity_pin is not null),
 check(continuity_pin is null or kind='work'),
 check(not cross_midnight or (kind='work' and start_second=0 and continuity_id is null)),
 check(nonwork_id is null or kind='work'),
 check(kind not in ('work','break','subtract') or (start_second is not null and end_second is not null))
);
create index attendance_work_day_events on private.attendance_work_events
 (organization_id,staff_id,work_date,revision desc);
create index attendance_work_leave_events on private.attendance_work_events(leave_id) where leave_id is not null;
create index attendance_work_punch_events on private.attendance_work_events
 (organization_id,staff_id,revision desc) where kind in ('clock-in','clock-out');

-- A period is independent of a payroll mandate and may span two months.
-- Keep the old month_close_artifacts FK and all historical rows intact.
create table private.attendance_period_closes (
 close_id uuid primary key default gen_random_uuid(),
 result_version bigint generated always as identity unique check(result_version between 1 and 9007199254740991),
 organization_id uuid not null references public.organizations,
 staff_id uuid not null,
 period_start date not null,
 period_end date not null check (period_end-period_start between 1 and 62),
 pin text not null check(pin~'^[a-f0-9]{64}$'),
 evidence jsonb not null check(jsonb_typeof(evidence)='array'),
 snapshot jsonb not null check(jsonb_typeof(snapshot->'days')='array' and jsonb_array_length(snapshot->'days')=period_end-period_start),
 actor_id uuid not null,
 request_id uuid not null,
 request_pin text not null,
 prior_id uuid unique references private.attendance_period_closes,
 reason text check(length(reason) between 1 and 500),
 sealed_at timestamptz not null default clock_timestamp(),
 unique(organization_id,actor_id,request_id),
 check(prior_id is null or reason is not null)
);
create unique index attendance_period_first on private.attendance_period_closes
 (organization_id,staff_id,period_start,period_end) where prior_id is null;
create index attendance_period_head on private.attendance_period_closes
 (organization_id,staff_id,period_start,period_end,result_version desc);

do $$
declare rel text;
begin
 foreach rel in array array['attendance_internal_reviews','attendance_work_claims','attendance_work_rules','attendance_work_holidays',
   'attendance_work_limits','attendance_work_leave_grants','attendance_work_events','attendance_period_closes'] loop
   execute format('alter table private.%I enable row level security',rel);
   execute format('alter table private.%I force row level security',rel);
   execute format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',rel);
   execute format('create trigger immutable_work_history before update or delete or truncate on private.%I
     for each statement execute function private.attendance_v2_privilege_immutable()',rel);
 end loop;
end $$;
revoke all on sequence private.attendance_work_events_revision_seq,private.attendance_period_closes_result_version_seq
 from public,anon,authenticated,service_role,mcp_import;

-- Called only for the final reread, never while listing the roster or by a
-- background candidate calculation. The dirty receiver uses the same staff key.
create function private.attendance_lock_resources(p_org uuid,p_staff uuid,p_write_rule boolean)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare subject record;
begin
 -- Acquire every office's rules before any worker key. A holiday writer
 -- participates in the same order, taking its local key exclusively from
 -- the outset, never upgrading after another office was locked.
 for subject in
   with subjects as materialized (
     select p_org org,p_staff staff
     union
     select x.organization_id,x.legacy_staff_id
     from private.attendance_v2_identity_revisions a
     join private.attendance_v2_identity_revisions x using(employer_id,staff_id)
     where a.organization_id=p_org and a.legacy_staff_id=p_staff and a.kind='assignment'
        and x.kind='assignment' and x.organization_id is not null and x.legacy_staff_id is not null
   )
   select distinct org,null::uuid staff,0 phase from subjects
   union all select org,staff,1 from subjects
   order by 3,1,2
 loop
   if subject.phase=1 then
     perform pg_advisory_xact_lock(hashtextextended('attendance-work:'||subject.org::text||':'||subject.staff::text,0));
   elsif p_write_rule and subject.org=p_org then
     perform pg_advisory_xact_lock(hashtextextended('attendance-rules:'||subject.org::text,0));
   else
     perform pg_advisory_xact_lock_shared(hashtextextended('attendance-rules:'||subject.org::text,0));
   end if;
 end loop;
end $$;

create function private.attendance_lock_period(p_org uuid,p_staff uuid)
returns void language sql volatile security invoker set search_path='' as $$
 select private.attendance_lock_resources(p_org,p_staff,false)
$$;

create function private.attendance_work_audit(p_org uuid,p_action text,p_resource text,p_id uuid,p_request uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
 if private.is_session_active_at_write() is not true then
   raise exception 'work_session_expired' using errcode='42501';
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,request_id,session_id)
 values(p_org,auth.uid(),p_action,p_resource,p_id::text,'success',p_request::text,auth.jwt()->>'session_id');
end $$;

create function private.attendance_duration(p_spans int4multirange)
returns integer language sql immutable strict security invoker set search_path='' as $$
 select coalesce(sum(upper(r)-lower(r)),0)::int from unnest(p_spans) r
$$;

create function private.attendance_rule_at(p_org uuid,p_day date,p_staff uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('ruleId',r.rule_id,'effectiveFrom',r.effective_from,
   'weekStart',r.week_start,'weeklyHours',r.weekly_hours,'premiumStart',r.premium_start,
   'holiday',r.holiday,'holidayId',h.holiday_id,'holidayKind',h.change_kind,
   'pairedDate',h.paired_date,'originalSide',h.original_side,
   'statutory',coalesce(h.statutory,case when r.holiday>=0 then extract(dow from p_day)::int=r.holiday end))
 from private.attendance_work_rules r left join lateral (
   select holiday_id,statutory,change_kind,paired_date,original_side from private.attendance_work_holidays
   where organization_id=p_org and work_date=p_day and (staff_id is null or staff_id=p_staff)
   order by (staff_id is not null) desc,recorded_at desc,holiday_id desc limit 1
 ) h on true
 where r.organization_id=p_org and r.effective_from<=p_day
 order by r.effective_from desc,r.recorded_at desc,r.rule_id desc limit 1
$$;

-- Scheduled work is context and leave evidence only. Never synthesize an
-- attendance interval from a shift, its on-call span or a gap between visits.
create function private.attendance_planned(p_org uuid,p_staff uuid,p_day date)
returns int4multirange language sql stable security invoker set search_path='' as $$
 with bounds as (select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi),
 active as (
   select s.id,s.start_at,s.end_at from public.shifts s cross join bounds b
   where s.organization_id=p_org and s.deleted_at is null and s.status is distinct from 'cancelled'
     and s.start_at<b.hi and s.end_at>b.lo
 ), ranges as (
   select a.start_at,a.end_at from active a
   where exists(select from public.shift_staffs st where st.shift_id=a.id and st.staff_id=p_staff)
     and not exists(select from public.shift_segments seg where seg.shift_id=a.id)
   union all
   select seg.start_at,seg.end_at from active a join public.shift_segments seg on seg.shift_id=a.id
   where exists(select from public.shift_segment_staffs st where st.segment_id=seg.id and st.staff_id=p_staff)
 )
 select coalesce(range_agg(int4range(extract(epoch from greatest(s.start_at,b.lo)-b.lo)::int,
  extract(epoch from least(s.end_at,b.hi)-b.lo)::int,'[)')),'{}'::int4multirange)
 from ranges s cross join bounds b where s.start_at<b.hi and s.end_at>b.lo and s.end_at>s.start_at
$$;


create function private.attendance_claim_state(p_org uuid,p_report uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v jsonb; c private.attendance_v2_visit_claims; current_claim private.attendance_work_claims;
begin
 select * into current_claim from private.attendance_work_claims h
   where (h.organization_id,h.report_id)=(p_org,p_report)
    and not exists(select from private.attendance_work_claims n where n.previous_id=h.id);
 if not found then c:=private.attendance_v2_visit_claim_head(p_org,p_report);
 else c:=jsonb_populate_record(null::private.attendance_v2_visit_claims,to_jsonb(current_claim)); end if;
 if c.id is null then return jsonb_build_object('state','unlinked'); end if;
 select jsonb_build_object('reportId',r.id,'sourceRevisionId',r.current_revision_id,
    'startSecond',0,'endSecond',extract(epoch from r.end_at-r.start_at)::integer)
 into v from public.reports r join public.clients x on x.id=r.client_id
 where r.id=p_report and x.organization_id=p_org and r.deleted_at is null
   and r.status='approved' and r.end_at>r.start_at and r.end_at-r.start_at<=interval '1 day';
 return jsonb_build_object('state',case when v is null then 'stale' else private.attendance_v2_visit_claim_state(c,v) end,
    'id',c.id,'billed',c.billed_seconds,'burden',c.burden_seconds,'reason',c.reason);
end $$;

create function private.attendance_can_claim(p_org uuid,p_staff uuid,p_report uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
 return p_staff is not null and private.attendance_can(p_org,p_staff,'attendance')
    and private.has_management_permission(p_org,auth.uid(),'reports') and exists(
      select from public.reports r join public.clients q on q.id=r.client_id
      where r.id=p_report and q.organization_id=p_org and r.deleted_at is null and r.status='approved'
        and private.can_record_action_for_client(p_org,q.id,'view')
        and private.can_record_action_for_client(p_org,q.id,'approve')
        and exists(select from public.report_actual_staffs s where s.report_id=r.id and s.staff_id=p_staff)
        and not exists(select from public.report_actual_staffs s where s.report_id=r.id
            and private.attendance_can(p_org,s.staff_id,'attendance') is not true));
end $$;

-- The versioned report payload captures the actual providers. An approval
-- can be a later (flat) status revision. Require both proofs, never helper_id,
-- a display name, a shift assignment or a chargeable/billed duration.
create function private.attendance_source_rows(p_org uuid,p_staff uuid,p_day date)
returns table(kind text,source_id uuid,client_id uuid,version_pin text,state text,
  starts integer,ends integer,origin date,continued boolean,finish boolean,breaks int4multirange,claim_id uuid,claim_state text)
language sql stable security invoker set search_path='' set timezone='UTC' as $$
 with bounds as (
  select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi
 ), active as (
  select r.*,a.id actual_id,a.staff_role_id
  from public.report_actual_staffs a
  join public.reports r on r.id=a.report_id
  join public.clients c on c.id=r.client_id and c.organization_id=p_org
  cross join bounds b
  where a.staff_id=p_staff and r.deleted_at is null and r.status<>'draft'
    and (r.start_at<b.hi and r.end_at>b.lo or
      (r.start_at is null or r.end_at is null or r.start_at>=r.end_at) and r.service_date=p_day)
 ), evidence as (
  select 'visit'::text kind,r.id,r.client_id,r.start_at,r.end_at,r.status,
   private.attendance_v2_month_close_hash(jsonb_build_array(r.current_revision_id,r.current_version,
    v.id,v.snapshot_hash,latest.id,latest.version_number,r.actual_id,r.staff_role_id,r.approved_at,
    r.approved_by,r.start_at,r.end_at,r.status)) version_pin,
   (r.approved_at is not null and r.approved_by is not null
    and v.snapshot#>>'{report,id}'=r.id::text and v.snapshot#>>'{report,client_id}'=r.client_id::text
    and (v.snapshot#>>'{report,start_at}')::timestamptz=r.start_at
    and (v.snapshot#>>'{report,end_at}')::timestamptz=r.end_at
    and exists(select from jsonb_array_elements(v.snapshot->'report_actual_staffs') x
       where x->>'staff_id'=p_staff::text and x->>'report_id'=r.id::text and x->>'id'=r.actual_id::text
         and x->>'staff_role_id' is not distinct from r.staff_role_id::text)
    and latest.approval->>'status'='approved'
    and latest.approval->>'approved_by'=r.approved_by::text
    and (latest.approval->>'approved_at')::timestamptz=r.approved_at) valid,'{}'::tstzmultirange rests,
   private.attendance_claim_state(p_org,r.id) claim
  from active r
  left join public.record_versions v on (v.id,v.organization_id,v.resource_id,v.resource_type,v.version_number)
    =(r.current_revision_id,p_org,r.id,'report',r.current_version)
  left join lateral (
    select x.id,x.version_number,coalesce(x.snapshot->'report',x.snapshot) approval
    from public.record_versions x
    where (x.organization_id,x.resource_type,x.resource_id)=(p_org,'report',r.id)
    order by x.version_number desc limit 1
  ) latest on true
  union all
  select 'internal',i.id,null,i.start_at,i.end_at,i.status,
    private.attendance_v2_month_close_hash(jsonb_build_array(to_jsonb(i),review.review_id,review.breaks::text)),
    i.work_hours=round((extract(epoch from i.end_at-i.start_at)-
      coalesce((select sum(extract(epoch from upper(rr)-lower(rr))) from unnest(review.breaks) rr),0))/3600,2),
    coalesce(review.breaks,'{}'::tstzmultirange),null::jsonb
  from public.internal_work_records i cross join bounds b
  left join lateral (
    select h.review_id,h.breaks from private.attendance_internal_reviews h
      where (h.organization_id,h.record_id,h.staff_id)=(p_org,i.id,p_staff) and h.verb='approve'
        and h.replacement=to_jsonb(i) order by recorded_at desc limit 1
  ) review on true
  where (i.organization_id,i.staff_id)=(p_org,p_staff) and i.deleted_at is null
    and i.start_at<b.hi and (i.end_at>b.lo or i.start_at>=b.lo and i.end_at<=i.start_at)
 ), checked as (
  select e.*,(e.valid and isfinite(e.start_at) and isfinite(e.end_at) and e.end_at>e.start_at
    and date_trunc('second',e.start_at)=e.start_at and date_trunc('second',e.end_at)=e.end_at) ok
  from evidence e
 )
 select c.kind,c.id,c.client_id,c.version_pin,
   case when c.status='remanded' then 'remanded' when c.status='pending' then 'pending'
     when c.status='approved' and c.ok then 'approved' else 'conflict' end,
   case when isfinite(c.start_at) then extract(epoch from greatest(b.lo,c.start_at)-b.lo)::int end,
   case when isfinite(c.end_at) and c.end_at>b.lo then extract(epoch from least(b.hi,c.end_at)-b.lo)::int end,
   case when isfinite(c.start_at) then (c.start_at at time zone 'Asia/Tokyo')::date end,
   c.start_at<b.lo,c.end_at>b.hi,
   coalesce((select range_agg(int4range(extract(epoch from greatest(lower(r),b.lo)-b.lo)::int,
     extract(epoch from least(upper(r),b.hi)-b.lo)::int,'[)')) from unnest(c.rests) r
       where lower(r)<b.hi and upper(r)>b.lo),'{}'::int4multirange),
   (c.claim->>'id')::uuid,c.claim->>'state'
 from checked c cross join bounds b
$$;

create function private.attendance_live_events(p_org uuid,p_staff uuid,p_day date)
returns setof private.attendance_work_events language sql stable security invoker set search_path='' as $$
 select e.* from private.attendance_work_events e
 where (e.organization_id,e.staff_id,e.work_date)=(p_org,p_staff,p_day)
   and not exists(select from private.attendance_work_events n where n.prior_id=e.event_id)
$$;

-- External declarations are facts about a second employer. Do not look up
-- that employer, infer an ordering, or add those intervals to local pay.
create function private.attendance_external_at(p_org uuid,p_staff uuid,p_day date,p_scope jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare current_row private.attendance_work_events; legacy record;
begin
 select * into current_row from private.attendance_live_events(p_org,p_staff,p_day)
    where kind='external' and state<>'cancelled' order by revision desc limit 1;
 if found then
   return jsonb_build_object('id',current_row.event_id,'state',current_row.state,'intervals',current_row.external_work);
 end if;
 if p_scope->>'employerId' is null then return null; end if;
 select d.declaration_id,d.intervals,v.outcome into legacy from private.attendance_v2_external_work_declarations d
 left join private.attendance_v2_external_work_reviews v on v.declaration_id=d.declaration_id
 where (d.organization_id,d.employer_id,d.worker_id,d.work_date)=
    (p_org,(p_scope->>'employerId')::uuid,(p_scope->>'workerId')::uuid,p_day)
    and not exists(select from private.attendance_v2_external_work_declarations n where n.previous_id=d.declaration_id)
 order by d.revision desc limit 1;
 if not found then return null; end if;
 return jsonb_build_object('id',legacy.declaration_id,'state',coalesce(legacy.outcome,'pending'),'intervals',legacy.intervals);
end $$;

-- A manual tail may extend a visit, office work, or a prior supplement.
-- The link contains no care record IDs or narrative. Re-read the precise
-- versions touching midnight, not unrelated daytime activity. An explicit
-- rest within a single cross-midnight source does not start a new duty.
create function private.attendance_previous_duty(p_org uuid,p_staff uuid,p_day date,p_transfer boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 prior_event uuid; sources jsonb; prior_scope jsonb; current_scope jsonb;
 rests int4multirange; shortened int4multirange;
begin
 -- The relevant boundary is the final non-rest second, which may be
 -- earlier than 23:59:59. A shortening next to a break changes that end.
 -- An entirely resting interval has no end to link. Ordinary equality
 -- excludes NULL on either side, even when both ranges are empty.
 select coalesce(range_agg(e.credited) filter(where e.kind='break'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.kind='subtract'),'{}'::int4multirange)
   into rests,shortened from private.attendance_live_events(p_org,p_staff,p_day-1) e where e.state='confirmed';
 select e.event_id into prior_event from private.attendance_live_events(p_org,p_staff,p_day-1) e
   where e.kind='work' and e.state='confirmed' and e.credited @> 86399
     and upper(e.credited-rests)=upper(e.credited-rests-shortened)
   order by e.revision desc limit 1;
 select jsonb_agg(s.version_pin order by s.version_pin) into sources
   from private.attendance_source_rows(p_org,p_staff,p_day-1) s
   where s.state='approved' and s.ends=86400
     and case when s.finish then not p_transfer else
       upper(int4multirange(int4range(s.starts,s.ends))-s.breaks-rests)=
       upper(int4multirange(int4range(s.starts,s.ends))-s.breaks-rests-shortened) end;
 if prior_event is null and sources is null then return null; end if;
 prior_scope:=private.attendance_staff_scope(p_org,p_staff,p_day-1);
 if prior_scope->>'eligible' is distinct from 'true' then return null; end if;
 if not p_transfer then
   current_scope:=private.attendance_staff_scope(p_org,p_staff,p_day);
   if current_scope->>'eligible' is distinct from 'true'
     or (prior_scope->>'workerId',prior_scope->>'employerId',prior_scope->>'employmentId') is distinct from
       (current_scope->>'workerId',current_scope->>'employerId',current_scope->>'employmentId') then return null; end if;
 end if;
 return jsonb_build_object('eventId',prior_event,'pin',private.attendance_v2_month_close_hash(
    jsonb_build_array(p_org,p_staff,p_day,prior_scope->'workerId',prior_scope->'assignmentVersion',prior_event,sources)));
end $$;

-- A declaration at 00:00 may continue work ending at 24:00 under an
-- earlier assignment. Only an internal calculation can see its proof.
-- No office, person, contract, source key or working time is a Web input.
create function private.attendance_transfer_pin(p_org uuid,p_staff uuid,p_day date)
returns text language plpgsql stable security invoker set search_path='' as $$
declare
 current_scope jsonb:=private.attendance_staff_scope(p_org,p_staff,p_day);
 employer uuid:=(current_scope->>'employerId')::uuid; worker uuid:=(current_scope->>'workerId')::uuid;
 at_time timestamptz:=statement_timestamp(); candidate record; prior_scope jsonb; anchor jsonb;
 proofs jsonb:='[]'::jsonb;
begin
 if current_scope->>'eligible' is distinct from 'true' or current_scope->>'assignmentVersion' is null
    or employer is null or worker is null then return null; end if;
 if not exists (
    select from private.attendance_v2_identity_staff s
    join private.attendance_v2_identity_people p using(person_id)
    join private.attendance_v2_identity_employers e using(employer_id)
    where s.employer_id=employer and s.staff_id=worker
      and greatest(s.approved_at,p.approved_at,e.approved_at)<=at_time)
    or exists(select from private.attendance_v2_identity_incident_state(employer,worker,p_day-1,p_day+1,at_time) where blocked)
    or exists(
      select from generate_series(0,1) i where (
        select count(distinct x.kind) from private.attendance_v2_identity_live_revisions(employer,worker,at_time) x
        where x.kind in ('staff','employer') and daterange(x.effective_from,x.effective_until,'[)') @> (p_day-i)
      )<>2
    ) then return null; end if;
 for candidate in
   select a.* from private.attendance_v2_identity_live_revisions(employer,worker,at_time) a
   where a.kind='assignment' and a.organization_id<>p_org
     and daterange(a.effective_from,a.effective_until,'[)') @> (p_day-1)
     and exists(select from private.attendance_v2_identity_live_revisions(employer,worker,at_time) e
       where e.kind='employment' and e.entity_id=a.employment_contract_id
         and daterange(e.effective_from,e.effective_until,'[)') @> (p_day-1))
   order by a.version
 loop
   prior_scope:=private.attendance_staff_scope(candidate.organization_id,candidate.legacy_staff_id,p_day-1);
   if prior_scope->>'eligible' is distinct from 'true' or prior_scope->>'employerId' is distinct from employer::text
     or prior_scope->>'workerId' is distinct from worker::text
     or prior_scope->>'assignmentVersion' is distinct from candidate.version::text then return null; end if;
   anchor:=private.attendance_previous_duty(candidate.organization_id,candidate.legacy_staff_id,p_day,true);
   if anchor is not null then proofs:=proofs||jsonb_build_array(anchor->>'pin'); end if;
 end loop;
 if proofs='[]'::jsonb then return null; end if;
 return private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,employer,worker,
    current_scope->'assignmentVersion',proofs));
end $$;

create function private.attendance_day_input(p_org uuid,p_staff uuid,p_day date,p_validate_transfer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' set timezone='UTC' as $$
declare
 scope jsonb:=private.attendance_staff_scope(p_org,p_staff,p_day);
 work_scope jsonb;
 rules jsonb:=private.attendance_rule_at(p_org,p_day,p_staff);
 plans int4multirange:=private.attendance_planned(p_org,p_staff,p_day);
 visits int4multirange:='{}'::int4multirange; office_work int4multirange:='{}'::int4multirange; additions int4multirange:='{}'::int4multirange;
 deductions int4multirange:='{}'::int4multirange; absence int4multirange:='{}'::int4multirange; worked int4multirange;
 origins jsonb; versions jsonb; source_pin text; adjustment_pin text; issue text;
 waiting boolean; disputed boolean; claim_problem boolean; nonwork boolean; off_day boolean; leave_conflict boolean;
 prior_leave jsonb; leave_seconds integer; elapsed integer; count_visits integer; result jsonb;
 carried int4multirange; next_duty int4multirange; schedule_pin text;
 external_day jsonb; manual_carry int4multirange; continuity_pins text[]; continuity_conflict boolean;
 transfer_pins text[]; transfer_pin text; rests int4multirange;
begin
 -- An office confirming itself as sole employer is a payroll setting. It
 -- must not invalidate a local work seal. Keep eligibility on this date
 -- and the worker/assignment proof, independent of future termination edits.
 work_scope:=scope-'groupName'-'groupId'-'payrollEligible'-'from'-'until'-'version'-'employmentId';
 -- Recording the first HR end date need not change a previously open
 -- roster entry. A new employment following a departure is distinct.
 if scope->>'employmentId' is not null and exists(
    select from private.attendance_employments(p_org,p_staff) prior
    where prior.employment_id<>(scope->>'employmentId')::uuid and prior.ends_before<=p_day) then
   work_scope:=work_scope||jsonb_build_object('employmentId',scope->'employmentId');
 end if;
 if scope->>'workerId'=p_staff::text and coalesce(scope->>'employerId',p_org::text)=p_org::text
    and not exists(select from private.attendance_v2_identity_revisions
       where kind='assignment' and organization_id=p_org and legacy_staff_id=p_staff) then
   work_scope:=work_scope-'employerId';
 end if;
 if scope->'eligible' is distinct from 'true'::jsonb then
   return jsonb_build_object('workDate',p_day,'status','excluded','reason','outside','workedSeconds',null,
     'pin',private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,work_scope)));
 end if;
 with src as materialized (
   select x.*,case when x.state='approved' then int4multirange(int4range(x.starts,x.ends,'[)'))-x.breaks end r
   from private.attendance_source_rows(p_org,p_staff,p_day) x
 )
 select coalesce(jsonb_agg(to_jsonb(s)-'r' order by kind,source_id),'[]'::jsonb),
    coalesce(range_agg(r) filter(where kind='visit'),'{}'::int4multirange),
    coalesce(range_agg(r) filter(where kind='internal'),'{}'::int4multirange),
    coalesce(range_agg(r) filter(where continued),'{}'::int4multirange),
    coalesce(range_agg(r) filter(where finish),'{}'::int4multirange),
    bool_or(state='pending'),bool_or(state='conflict'),
    bool_or(state='approved' and claim_state in ('pending','conflict','stale'))
 into origins,visits,office_work,carried,next_duty,waiting,disputed,claim_problem from src s;
 source_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,
   (select jsonb_agg(v-'claim_id'-'claim_state' order by v->>'kind',v->>'source_id')
    from jsonb_array_elements(origins) v where v->>'state'='approved')));
 -- Both the assigned interval and its holiday classification are eligibility
 -- inputs to leave. Changing either must re-open just that application.
 schedule_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_day,
    plans::text,rules->'statutory'));
 with live as materialized (select * from private.attendance_live_events(p_org,p_staff,p_day))
 select coalesce(jsonb_agg(e.event_id order by e.revision),'[]'::jsonb),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind='work'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind in ('subtract','break')),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind='break'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and e.kind='leave'),'{}'::int4multirange),
   coalesce(range_agg(e.credited) filter(where e.state='confirmed' and (e.continuity_pin is not null or e.cross_midnight)),
     '{}'::int4multirange),
   array_agg(distinct e.continuity_pin) filter(where e.state='confirmed' and e.continuity_pin is not null and not e.cross_midnight),
   array_agg(distinct e.continuity_pin) filter(where e.state='confirmed' and e.cross_midnight),
   bool_or(e.state='pending') or coalesce(waiting,false),
   bool_or(e.state='confirmed' and e.kind='nonwork'),
   bool_or(e.state='confirmed' and e.kind='leave' and e.leave_unit='day'),
   bool_or(e.state='confirmed' and e.kind='leave' and e.basis_pin<>schedule_pin),
   coalesce(sum(e.leave_seconds) filter(where e.state='confirmed'),0)::int,
   private.attendance_v2_month_close_hash(jsonb_build_array(source_pin,
     jsonb_agg(e.event_id order by e.revision) filter(where e.state='confirmed' and e.kind='work')))
 into versions,additions,deductions,rests,absence,manual_carry,continuity_pins,transfer_pins,waiting,nonwork,off_day,leave_conflict,leave_seconds,adjustment_pin
 from live e;
 if continuity_pins is not null then
   continuity_conflict:=continuity_pins is distinct from array[private.attendance_previous_duty(p_org,p_staff,p_day)->>'pin'];
 end if;
 carried:=carried+manual_carry;
 external_day:=private.attendance_external_at(p_org,p_staff,p_day,scope);
 worked:=visits+office_work+additions;
 -- A deduction is bound to the work it corrected. A later arrival or
 -- withdrawal requires re-checking the deduction, not shortening new work.
 if exists(select from private.attendance_live_events(p_org,p_staff,p_day)
    where kind in ('subtract','break') and state='confirmed' and basis_pin<>adjustment_pin) then
   issue:='correction_changed';
 else
   worked:=worked-deductions;
 end if;
 elapsed:=private.attendance_duration(worked);
 -- Compare the whole continuing duty, including an approved original,
 -- to its first non-rest second. A supplement taken entirely as rest
 -- leaves the original intact. Subtracting a boundary interval does not.
 if (continuity_pins is not null or (p_validate_transfer and transfer_pins is not null))
    and lower(carried-rests) is distinct from lower(carried*worked) then
   continuity_conflict:=true;
 end if;
 if p_validate_transfer and transfer_pins is not null then
   transfer_pin:=private.attendance_transfer_pin(p_org,p_staff,p_day);
   if transfer_pin is null or transfer_pins is distinct from array[transfer_pin] or not (manual_carry @> 0) then
     continuity_conflict:=true;
   end if;
 end if;
 if scope->>'employerId' is not null and scope->>'employerId'<>p_org::text then
   prior_leave:=private.attendance_v2_leave_seconds(p_org,(scope->>'employerId')::uuid,(scope->>'workerId')::uuid,p_day);
   if prior_leave is null or (prior_leave->>'source' is not null and (not isempty(absence)
       or elapsed>0 and prior_leave->'fullDay'='true'::jsonb)) then
     leave_conflict:=true;
   elsif prior_leave->>'source' is not null then
     -- Reuse the exact approved interval, including unpaid leave. The
     -- duration alone cannot establish that it covered this day's shifts.
     select int4multirange(int4range(
       case a.unit when 'hour' then a.start_minute*60 when 'pm' then g.half_boundary*60 else 0 end,
       case a.unit when 'hour' then a.end_minute*60 when 'am' then g.half_boundary*60 else 86400 end,'[)'))
       into absence
     from private.attendance_v2_workflow_cases c
     join private.attendance_v2_leave_applications a using(ticket)
     join private.attendance_v2_leave_entitlements g using(entitlement_id)
     where (c.organization_id,c.employer_id,c.worker_id,c.effective_day)=
       (p_org,(scope->>'employerId')::uuid,(scope->>'workerId')::uuid,p_day)
       and c.source_version::text=prior_leave->>'source';
     if not found then absence:='{}'::int4multirange; leave_conflict:=true; end if;
     off_day:=coalesce(off_day,false) or (prior_leave->>'fullDay')::boolean;
     leave_seconds:=leave_seconds+(prior_leave->>'payrollSeconds')::int;
   end if;
 end if;
 leave_conflict:=coalesce(leave_conflict,false) or absence && worked or (elapsed>0 and coalesce(off_day,false));
 -- A combination of hourly and half-day approvals can account for every
 -- shift. A missing plan, pending leave or obsolete approval cannot.
 off_day:=coalesce(off_day,false) or (not leave_conflict and elapsed=0 and not isempty(plans) and plans <@ absence);
 issue:=coalesce(issue,case
   when disputed then 'source_conflict'
   when claim_problem then 'claim_conflict'
   when waiting then 'pending'
   when continuity_conflict then 'continuation'
   when external_day is not null and (external_day->>'state'<>'confirmed' or external_day->'intervals'<>'[]'::jsonb)
     then 'external'
   when leave_conflict then 'leave_conflict'
   when nonwork and elapsed>0 then 'nonwork_conflict'
   when elapsed=0 and not coalesce(nonwork,false) and not coalesce(off_day,false) then
     case when isempty(plans) then 'unconfirmed' else 'planned' end end);
 select count(distinct (v->>'starts',v->>'ends'))::integer into count_visits
 from jsonb_array_elements(origins) v
 where v->>'state'='approved' and v->>'kind'='visit' and v->>'origin'=p_day::text
   and case when v->>'state'='approved' then int4range((v->>'starts')::int,(v->>'ends')::int,'[)') && worked end;
 result:=jsonb_build_object('workDate',p_day,'status',case when issue is null then 'ready' else 'held' end,
   'reason',issue,'workedSeconds',case when issue is null or elapsed>0 then elapsed end,
   'visitCount',count_visits,'visitSeconds',private.attendance_duration(worked*visits),
   'internalSeconds',private.attendance_duration((worked*office_work)-visits),
   'supplementSeconds',private.attendance_duration(worked-(visits+office_work)),
   'plannedSeconds',private.attendance_duration(plans),'nonwork',coalesce(nonwork,false),
   'forecastSeconds',private.attendance_duration(case when leave_conflict then plans else plans-absence end),
   'paidLeaveSeconds',leave_seconds,'fullLeave',coalesce(off_day,false),
   'worked',worked::text,'carried',(worked*carried)::text,'continues',(worked*next_duty)::text,
   'planned',plans::text,'absence',absence::text,'scheduledPin',schedule_pin,
   'visits',(visits*worked)::text,'office',(office_work*worked)::text,'primary',(visits+office_work)::text,'additions',additions::text,'deductions',deductions::text,
   'sourcePin',source_pin,'adjustmentPin',adjustment_pin,'sources',origins,'events',versions,
   'rule',rules,'scope',scope-'groupName','priorLeave',prior_leave,'external',external_day);
 return result||jsonb_build_object('pin',private.attendance_v2_month_close_hash(
   result||jsonb_build_object('scope',work_scope)));
end $$;

-- Only calculation readers inspect the other assignment. The ordinary
-- local writer/reader sees exactly its own work and the declared relation.
create function private.attendance_day(p_org uuid,p_staff uuid,p_day date)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.attendance_day_input(p_org,p_staff,p_day,true)
$$;

-- This is private calculation input only. A day reader and all source links
-- are always office-local, even when the employer combines proven assignments.
create function private.attendance_employer_day(p_org uuid,p_staff uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d jsonb:=private.attendance_day(p_org,p_staff,p_day);
 employer uuid:=(d#>>'{scope,employerId}')::uuid; worker uuid:=(d#>>'{scope,workerId}')::uuid;
 assignment record; other jsonb; issue text:=d->>'reason';
 total int4multirange:=(d->>'worked')::int4multirange;
 visits int4multirange:=(d->>'visits')::int4multirange;
 internal_work int4multirange:=(d->>'office')::int4multirange;
 carry int4multirange:=(d->>'carried')::int4multirange;
 absence int4multirange:=(d->>'absence')::int4multirange;
 paid integer:=(d->>'paidLeaveSeconds')::int;
 proof jsonb:=jsonb_build_array(d->>'pin'); visit_rows jsonb:=d->'sources';
 n integer;
begin
 if employer is null or worker is null or d->>'status'='excluded' then return d; end if;
 if employer=p_org and worker=p_staff and not exists(select from private.attendance_v2_identity_revisions
    where kind='assignment' and organization_id=p_org and legacy_staff_id=p_staff) then return d; end if;
 for assignment in
   select a.* from private.attendance_v2_identity_live_revisions(employer,worker,statement_timestamp()) a
   where a.kind='assignment' and daterange(a.effective_from,a.effective_until,'[)') @> p_day
    and (a.organization_id,a.legacy_staff_id) is distinct from (p_org,p_staff)
    and exists(select from private.attendance_v2_identity_live_revisions(employer,worker,statement_timestamp()) e
      where e.kind='employment' and e.entity_id=a.employment_contract_id
        and daterange(e.effective_from,e.effective_until,'[)') @> p_day)
   order by a.organization_id,a.legacy_staff_id
 loop
   other:=private.attendance_day(assignment.organization_id,assignment.legacy_staff_id,p_day);
   proof:=proof||jsonb_build_array(assignment.version,other->>'pin');
   if other->>'status' is distinct from 'ready' or other#>>'{scope,employerId}' is distinct from employer::text
     or other#>>'{scope,workerId}' is distinct from worker::text
     or exists(select from unnest(array['statutory','weekStart','premiumStart','weeklyHours']) k
          where other->'rule'->k is distinct from d->'rule'->k)
     or absence && (other->>'worked')::int4multirange or (other->>'absence')::int4multirange && total
     or absence && (other->>'absence')::int4multirange
     or (paid>0 and (other->>'paidLeaveSeconds')::int>0) then
      issue:='employer_conflict'; continue;
   end if;
   total:=total+(other->>'worked')::int4multirange;
   carry:=carry+(other->>'carried')::int4multirange;
   visits:=visits+(other->>'visits')::int4multirange;
   internal_work:=internal_work+(other->>'office')::int4multirange;
   absence:=absence+(other->>'absence')::int4multirange;
   visit_rows:=visit_rows||(other->'sources');
   paid:=paid+(other->>'paidLeaveSeconds')::integer;
 end loop;
 if jsonb_array_length(proof)=1 then return d; end if;
 select count(distinct (x->>'starts',x->>'ends'))::int into n from jsonb_array_elements(visit_rows) x
 where x->>'kind'='visit' and x->>'origin'=p_day::text
   and case when x->>'state'='approved' then int4range((x->>'starts')::int,(x->>'ends')::int,'[)') && visits end;
 return d||jsonb_build_object('localEvidence',d,'pin',private.attendance_v2_month_close_hash(proof),'worked',total::text,
   'carried',carry::text,'status',case when issue is null then 'ready' else 'held' end,'reason',issue,
   'workedSeconds',private.attendance_duration(total),'visitCount',n,'visitSeconds',private.attendance_duration(visits),
   'internalSeconds',private.attendance_duration(internal_work-visits),'paidLeaveSeconds',paid,
   'supplementSeconds',private.attendance_duration(total-(visits+internal_work)));
end $$;

-- A transfer may leave no assignment at the receiving office during an
-- earlier part of the same week or premium month. Resolve each predecessor
-- using the verified employer and worker, never the login or a staff name.
-- Only the time input and its digest can reach the period calculation.
create function private.attendance_preceding_day(p_employer uuid,p_worker uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 subject record; fact jsonb;
 missing constant jsonb:='{"status":"held","reason":"employer_conflict"}'::jsonb;
begin
 if p_employer is null or p_worker is null or exists(
    select from private.attendance_v2_identity_incident_state(p_employer,p_worker,p_day,p_day+1,statement_timestamp())
    where blocked) then return missing; end if;
 with active as materialized (
   select r.* from private.attendance_v2_identity_live_revisions(p_employer,p_worker,statement_timestamp()) r
    where daterange(r.effective_from,r.effective_until,'[)') @> p_day
 )
 select a.organization_id,a.legacy_staff_id into subject
 from active e left join active a on a.kind='assignment' and a.employment_contract_id=e.entity_id
 where e.kind='employment'
 order by a.organization_id,a.legacy_staff_id limit 1;
 if not found then return '{"status":"excluded"}'::jsonb; end if;
 if subject.organization_id is null or subject.legacy_staff_id is null then return missing; end if;
 fact:=private.attendance_employer_day(subject.organization_id,subject.legacy_staff_id,p_day);
 if fact->>'status'='excluded' or fact#>>'{scope,employerId}' is distinct from p_employer::text
   or fact#>>'{scope,workerId}' is distinct from p_worker::text then return missing; end if;
 return jsonb_build_object('status',fact->'status','pin',fact->'pin','workedSeconds',fact->'workedSeconds',
     'worked',fact->'worked','carried',fact->'carried','rule',fact->'rule');
end $$;

create function private.attendance_premium_month(p_start date,p_rule jsonb)
returns date language sql immutable strict security invoker set search_path='' as $$
 select case when d>p_start then (d-interval '1 month')::date else d end
 from (select date_trunc('month',p_start::timestamp)::date+(p_rule->>'premiumStart')::int-1 d) m
$$;

-- The background planner and the reader start at the same boundary. The
-- extra predecessor covers a duty carried into the opening partial week.
create function private.attendance_preceding_from(p_start date,p_rule jsonb)
returns date language sql immutable strict security invoker set search_path='' as $$
 select d-((extract(dow from d)::int-(p_rule->>'weekStart')::int+7)%7)-1
 from (select private.attendance_premium_month(p_start,p_rule) d) m
$$;

-- Premium calculations are on the actual seconds, including the tail that
-- crosses midnight. A daily tail is removed before allocating a weekly tail.
-- Keep upper bounds for unknown past days: if even the upper bound is below
-- the threshold it is not a dependency. Never inspect a later day.
create function private.attendance_period_facts(p_org uuid,p_staff uuid,p_start date,p_end date,p_collect boolean,
 p_local boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 rule jsonb:=private.attendance_rule_at(p_org,p_start,p_staff);
 subject jsonb:=private.attendance_staff_scope(p_org,p_staff,p_start);
 week_start int:=(rule->>'weekStart')::int; month_start int:=(rule->>'premiumStart')::int;
 week_limit int:=(rule->>'weeklyHours')::int*3600;
 since_day date; month_day date; d date; x jsonb; day_rules jsonb; evidence jsonb:='[]'::jsonb;
 days jsonb:='[]'::jsonb; preceding jsonb:='[]'::jsonb; issue text; trouble date; missing_week date; missing_month date;
 week_used int:=0; month_used int:=0; week_max int:=0; month_max int:=0;
 day_used int; previous_used int; prior_ok boolean:=false; duration int; eligible int;
 span record; t int; u int; carry int4multirange; spans int4multirange;
 extra int; max_extra int; ot int; ot_max int; night_time int; holiday boolean;
 night int; daily int; weekly int; excess int; on_holiday int; night_ot int; night_holiday int;
 total_work int:=0; total_night int:=0; total_daily int:=0; total_week int:=0;
 total_excess int:=0; total_holiday int:=0; total_paid int:=0; totals jsonb; dependency_from date; week_origin date;
begin
 if not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 62,false) then
   return jsonb_build_object('status','held','reason','range','days','[]'::jsonb);
 end if;
 if rule is null then
    issue:='rules'; trouble:=p_start; since_day:=p_start;
 else
    month_day:=private.attendance_premium_month(p_start,rule);
    since_day:=private.attendance_preceding_from(p_start,rule);
 end if;
 for i in 0..(p_end-since_day-1) loop
   d:=since_day+i;
   if extract(day from d)::int=month_start then month_used:=0; month_max:=0; missing_month:=null; end if;
   if p_local then
     x:=private.attendance_day_input(p_org,p_staff,d,false);
   elsif d<p_start and subject->>'assignmentVersion' is not null then
     x:=private.attendance_preceding_day((subject->>'employerId')::uuid,(subject->>'workerId')::uuid,d);
   else
     x:=private.attendance_employer_day(p_org,p_staff,d);
     if x->>'status'='ready' and (subject->>'assignmentVersion' is not null or x#>>'{scope,assignmentVersion}' is not null)
       and (x#>>'{scope,employerId}',x#>>'{scope,workerId}') is distinct from (subject->>'employerId',subject->>'workerId') then
       x:=x||'{"status":"held","reason":"employer_conflict"}'::jsonb;
     end if;
   end if;
   if p_collect and d>=p_start then
     -- Use precisely the local fact from which this aggregate was built.
     -- In particular, a later remand cannot enter an already computed seal.
     evidence:=evidence||jsonb_build_array(coalesce(x->'localEvidence',x));
   end if;
   day_rules:=x->'rule';
   holiday:=(day_rules->>'statutory')::boolean;
   if extract(dow from d)::int=week_start then
     week_used:=0; week_max:=0; missing_week:=null;
     -- A new ordinary cap can take effect at a clear week boundary,
     -- including a nonworking first day. Never reinterpret a partial week.
     if (day_rules->>'weekStart')::int=week_start and (day_rules->>'premiumStart')::int=month_start then
       week_limit:=(day_rules->>'weeklyHours')::int*3600;
     end if;
   end if;
   if d<p_start then
     preceding:=preceding||jsonb_build_array(jsonb_build_array(d,x->>'pin'));
     if x->>'status'='excluded' then
       prior_ok:=false; previous_used:=null; continue;
     end if;
   end if;
   if x->>'status' is distinct from 'ready' or
       ((x->>'workedSeconds')::int>0 and (holiday is null
          or (day_rules->>'weeklyHours')::int*3600 is distinct from week_limit
          or (day_rules->>'weekStart')::int is distinct from week_start
          or (day_rules->>'premiumStart')::int is distinct from month_start)) then
     if d<p_start then
       if holiday is not true then
         week_max:=week_max+28800; month_max:=month_max+86400;
         missing_week:=coalesce(missing_week,d); missing_month:=coalesce(missing_month,d);
       end if;
       prior_ok:=false; previous_used:=null; continue;
     end if;
     if issue is null then issue:=coalesce(x->>'reason','rules'); trouble:=d; end if;
     days:=days||jsonb_build_array(jsonb_build_object('workDate',d,'pin',x->>'pin','workedSeconds',null));
     continue;
   end if;
   night:=0; daily:=0; weekly:=0; excess:=0; on_holiday:=0; night_ot:=0; night_holiday:=0;
   day_used:=0; carry:=(x->>'carried')::int4multirange; spans:=(x->>'worked')::int4multirange;
   if not isempty(carry) and not prior_ok then
     if d>=p_start and issue is null then issue:='continuation'; trouble:=d-1; end if;
     if d<p_start then
       week_max:=week_max+28800; month_max:=month_max+86400;
       missing_week:=coalesce(missing_week,d); missing_month:=coalesce(missing_month,d);
       prior_ok:=false; continue;
     end if;
   end if;
   for span in
      select s,true from_previous from unnest(carry) s
      union all select s,false from unnest(spans-carry) s order by 1
   loop
      t:=lower(span.s); u:=upper(span.s); duration:=u-t;
      night_time:=greatest(0,least(u,18000)-t)+greatest(0,u-greatest(t,79200));
      night:=night+night_time;
      if holiday then
        on_holiday:=on_holiday+duration; night_holiday:=night_holiday+night_time;
      else
        eligible:=least(duration,greatest(0,28800-case when span.from_previous then previous_used else day_used end));
        extra:=greatest(0,eligible-greatest(0,week_limit-week_used));
        max_extra:=greatest(0,eligible-greatest(0,week_limit-week_max));
        ot:=duration-eligible+extra; ot_max:=duration-eligible+max_extra;
        if d>=p_start and issue is null then
          if max_extra<>extra then issue:='prior_week'; trouble:=missing_week;
          elsif greatest(0,ot-greatest(0,216000-month_used))<>greatest(0,ot_max-greatest(0,216000-month_max)) then
            issue:='prior_month'; trouble:=coalesce(missing_month,missing_week);
          end if;
        end if;
        if d<p_start and max_extra<>extra then missing_month:=coalesce(missing_month,missing_week); end if;
        daily:=daily+duration-eligible; weekly:=weekly+extra;
        excess:=excess+greatest(0,ot-greatest(0,216000-month_used));
        night_ot:=night_ot+greatest(0,least(u,18000)-(u-ot))+greatest(0,u-greatest(79200,u-ot));
        week_used:=week_used+eligible; week_max:=week_max+eligible;
        month_used:=month_used+ot; month_max:=month_max+ot_max;
      end if;
      if span.from_previous then previous_used:=previous_used+duration;
      else day_used:=day_used+duration; end if;
   end loop;
   previous_used:=case when not isempty(carry) and spans=carry then previous_used else day_used end; prior_ok:=true;
   if d>=p_start then
      -- Capture only predecessors that can affect this period. A first
      -- partial week does not by itself depend on the whole premium month.
      week_origin:=d-((extract(dow from d)::int-week_start+7)%7);
      if d=p_start and not isempty(carry) then dependency_from:=least(dependency_from,d-1); end if;
      if not holiday and not isempty(spans) and week_origin<p_start then
         dependency_from:=least(dependency_from,week_origin);
      end if;
      if daily+weekly>0 and month_day<p_start and d<(month_day+interval '1 month')::date then
         dependency_from:=since_day;
      end if;
      total_work:=total_work+(x->>'workedSeconds')::integer;
      total_night:=total_night+night; total_daily:=total_daily+daily;
      total_week:=total_week+weekly; total_excess:=total_excess+excess;
      total_holiday:=total_holiday+on_holiday; total_paid:=total_paid+(x->>'paidLeaveSeconds')::integer;
      days:=days||jsonb_build_array(jsonb_build_object('workDate',d,'pin',x->>'pin',
        'workedSeconds',x->'workedSeconds','visitCount',x->'visitCount','dutyStartDay',not isempty(spans-carry),
        'visitSeconds',x->'visitSeconds','internalSeconds',x->'internalSeconds',
        'supplementSeconds',x->'supplementSeconds','paidLeaveSeconds',x->'paidLeaveSeconds',
        'plannedSeconds',x->'plannedSeconds','overtimeSeconds',daily+weekly-excess,'over60Seconds',excess,
        'additionalWeeklySeconds',weekly,'dailySeconds',daily,'nightSeconds',night,
        'holidaySeconds',on_holiday,'overtimeNightSeconds',night_ot,'holidayNightSeconds',night_holiday));
   end if;
 end loop;
 if issue is null and p_end>(statement_timestamp() at time zone 'Asia/Tokyo')::date then
    issue:='future'; trouble:=p_end-1;
 end if;
 totals:=jsonb_build_object('status',case when issue is null then 'ready' else 'held' end,
   'reason',issue,'checkDate',trouble,'days',days,'workedSeconds',case when issue is null then total_work end,
   'overtimeSeconds',total_daily+total_week-total_excess,'over60Seconds',total_excess,
   'additionalWeeklySeconds',total_week,'dailySeconds',total_daily,'nightSeconds',total_night,
   'holidaySeconds',total_holiday,'paidLeaveSeconds',total_paid);
 return totals||case when p_collect then jsonb_build_object('evidence',evidence) else '{}'::jsonb end
   ||jsonb_build_object('pin',private.attendance_v2_month_close_hash(
    jsonb_build_array(p_org,p_staff,p_start,p_end,totals,
      (select jsonb_agg(slot order by slot->>0) from jsonb_array_elements(preceding) slot
        where (slot->>0)::date>=dependency_from))));
end $$;

create function private.attendance_period_preview(p_org uuid,p_staff uuid,p_start date,p_end date)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.attendance_period_facts(p_org,p_staff,p_start,p_end,false)
$$;

create function private.attendance_period_basis(p_org uuid,p_staff uuid,p_start date,p_end date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 preview jsonb:=private.attendance_period_preview(p_org,p_staff,p_start,p_end);
 seal private.attendance_period_closes;
begin
 select * into seal from private.attendance_period_closes
 where (organization_id,staff_id,period_start,period_end)=(p_org,p_staff,p_start,p_end)
 order by result_version desc limit 1;
 if preview->>'status'='ready' and seal.pin=preview->>'pin' and seal.snapshot=preview then
    return seal.snapshot||jsonb_build_object('closeId',seal.close_id,'resultVersion',seal.result_version);
 end if;
 return preview||jsonb_build_object('status','held','reason',coalesce(preview->>'reason',
   case when seal.close_id is null then 'unsealed' else 'stale' end),'closeId',null);
end $$;

-- Ordinary internal work approval is independent of payroll and of the
-- attendance stop setting. Only the exact creator with current create scope
-- may revise a returned submission. A reviewer without view gets no free text
-- from the original, only the minimum time evidence and the decision trail.
create function private.attendance_internal_author(p_org uuid,p_staff uuid,p_author uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(auth.uid()=p_author and (
   private.get_member_internal_work_scope(p_org,auth.uid(),'create')='all'
   or (private.get_member_internal_work_scope(p_org,auth.uid(),'create')='assigned'
      and private.get_actor_staff_id(p_org,auth.uid())=p_staff)),false)
$$;

create function public.read_attendance_internal(p_org uuid,p_start date,p_end date,p_staff uuid default null,
 p_author_only boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare result jsonb;
begin
 perform private.attendance_actor(p_org);
 if not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 62,false) then
    raise exception 'invalid_range' using errcode='22023'; end if;
 with candidates as materialized (
    select i.id,s.name,i.staff_id,i.start_at,i.end_at,i.work_hours,i.status,
      private.attendance_v2_month_close_hash(to_jsonb(i)) pin,
      (not p_author_only and private.attendance_can(p_org,i.staff_id,'internal_approve')) reviewer,
      private.attendance_internal_author(p_org,i.staff_id,i.recorded_by) author
    from public.internal_work_records i join public.staffs s on (i.organization_id,i.staff_id)=(s.organization_id,s.id)
    where i.organization_id=p_org and i.deleted_at is null and s.deleted_at is null
      and (p_staff is null or i.staff_id=p_staff) and i.start_at<p_end::timestamp at time zone 'Asia/Tokyo'
      and i.end_at>p_start::timestamp at time zone 'Asia/Tokyo'
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'staffId',c.staff_id,'pin',c.pin,
   'startAt',c.start_at,'endAt',c.end_at,'hours',c.work_hours,'status',c.status,
   'review',c.reviewer,'resubmit',c.author and c.status='remanded',
   'history',coalesce((select jsonb_agg(jsonb_build_object('at',h.recorded_at,'verb',h.verb,
      'reason',h.reason,'beforeStart',h.original->>'start_at','beforeEnd',h.original->>'end_at',
      'beforeHours',(h.original->>'work_hours')::numeric,'breakSeconds',
      coalesce((select sum(extract(epoch from upper(r)-lower(r)))::int from unnest(h.breaks) r),0))
      order by h.recorded_at desc) from private.attendance_internal_reviews h
       where (h.organization_id,h.staff_id,h.record_id)=(p_org,c.staff_id,c.id)),'[]'::jsonb))
    order by c.start_at desc,c.id),'[]'::jsonb)
 into result from candidates c where c.reviewer or (c.author and c.status='remanded');
 return result;
end $$;

create function public.review_attendance_internal(p_org uuid,p_staff uuid,p_record uuid,p_request uuid,
 p_pin text,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare
 op text:=p_command->>'verb'; note text:=nullif(btrim(p_command->>'reason'),'');
 r public.internal_work_records; revised public.internal_work_records;
 request_hash text:=private.attendance_v2_month_close_hash(jsonb_build_array(p_staff,p_record,p_pin,p_command));
 replay private.attendance_internal_reviews; result_id uuid;
 starts timestamptz; ends timestamptz; declared numeric;
 part jsonb; a timestamptz; b timestamptz; rest tstzmultirange:='{}'::tstzmultirange;
begin
 perform private.attendance_actor(p_org);
 if op is null or op not in ('approve','remand','resubmit') or p_request is null
    or length(note)>500 or (op<>'approve' and note is null) then
   raise exception 'invalid_review' using errcode='22023'; end if;
 perform private.attendance_lock_period(p_org,p_staff);
 select * into r from public.internal_work_records
    where (id,organization_id,staff_id)=(p_record,p_org,p_staff) and deleted_at is null for update;
 if not found or (case when op='resubmit' then private.attendance_internal_author(p_org,p_staff,r.recorded_by)
     else private.attendance_can(p_org,p_staff,'internal_approve') end) is not true
    or not exists(select from public.staffs where (organization_id,id)=(p_org,p_staff) and deleted_at is null) then
   raise exception 'internal_denied' using errcode='42501'; end if;
 select * into replay from private.attendance_internal_reviews
   where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request);
 if found then
   if replay.request_pin<>request_hash then raise exception 'request_changed' using errcode='CR409'; end if;
   return jsonb_build_object('status','already','id',replay.review_id);
 end if;
 if private.attendance_v2_month_close_hash(to_jsonb(r)) is distinct from p_pin then
   return '{"status":"stale"}'::jsonb; end if;
 if (op='approve' and r.status<>'pending') or (op='remand' and r.status not in ('pending','approved'))
   or (op='resubmit' and r.status<>'remanded') then
   return '{"status":"held","reason":"state"}'::jsonb; end if;
 starts:=r.start_at; ends:=r.end_at; declared:=r.work_hours;
 if op='resubmit' then
   starts:=(p_command->>'startAt')::timestamptz;
   ends:=(p_command->>'endAt')::timestamptz;
   declared:=(p_command->>'hours')::numeric;
   if not coalesce(isfinite(starts) and isfinite(ends) and starts<ends
      and declared>0 and declared<=24 and declared=round(declared,2)
      and date_trunc('second',starts)=starts and date_trunc('second',ends)=ends,false) then
      return '{"status":"held","reason":"interval"}'::jsonb; end if;
 elsif op='approve' then
   if not coalesce(isfinite(starts) and isfinite(ends) and starts<ends
       and date_trunc('second',starts)=starts and date_trunc('second',ends)=ends,false) then
      return '{"status":"held","reason":"interval"}'::jsonb; end if;
   for part in select value from jsonb_array_elements(p_command->'breaks') loop
     a:=(part->>'startAt')::timestamptz; b:=(part->>'endAt')::timestamptz;
     if not coalesce(starts<=a and a<b and b<=ends and date_trunc('second',a)=a and date_trunc('second',b)=b
         and not rest && tstzrange(a,b,'[)'),false) then
       return '{"status":"held","reason":"interval"}'::jsonb; end if;
     rest:=rest+tstzmultirange(tstzrange(a,b,'[)'));
   end loop;
   if round((extract(epoch from ends-starts)-coalesce((select sum(extract(epoch from upper(rr)-lower(rr)))
       from unnest(rest) rr),0))/3600,2) is distinct from declared then
      return '{"status":"held","reason":"source_conflict"}'::jsonb;
   end if;
 end if;
 update public.internal_work_records set start_at=starts,end_at=ends,work_hours=declared,
   status=case op when 'approve' then 'approved' when 'remand' then 'remanded' else 'pending' end,
   updated_at=clock_timestamp() where id=r.id returning * into revised;
 insert into private.attendance_internal_reviews(organization_id,staff_id,record_id,actor_id,request_id,request_pin,
    verb,reason,original,replacement,breaks)
 values(p_org,p_staff,p_record,auth.uid(),p_request,request_hash,op,note,to_jsonb(r),to_jsonb(revised),rest)
 returning review_id into result_id;
 perform private.attendance_work_audit(p_org,'internal_work.'||op,'internal_work_record',p_record,p_request);
 return jsonb_build_object('status','applied','id',result_id);
end $$;

-- Use the signed opening lots, movements and reversals of #299 in place.
-- Ordinary lots do not fabricate a workflow case, a second approver or a
-- payroll contract. Further debits are the live, approved applications only.
create function private.attendance_leave_lots(p_org uuid,p_staff uuid,p_day date)
returns table(id uuid,label text,valid_from date,expires date,full_day boolean,day_minutes int,half_boundary int,
  remaining int,hourly int,paid boolean,required int,due date)
language sql stable security invoker set search_path='' as $$
 with sc as (select private.attendance_staff_scope(p_org,p_staff,p_day) s),
 opening as (
   select g.grant_id id,g.label,g.valid_from,g.expires,true full_day,g.day_minutes,g.half_boundary,
     g.available_minutes balance,g.hourly_available hourly,g.paid,null::int required,null::date due
   from private.attendance_work_leave_grants g
   where (g.organization_id,g.staff_id)=(p_org,p_staff) and p_day>=g.valid_from and p_day<g.expires
   union all
   select e.entitlement_id,e.label,e.valid_from,e.expires,e.full_day,e.day_minutes,e.half_boundary,
     (x.b->>'remaining')::int,(x.b->>'hourly')::int,e.paid,(x.b->>'required')::int,e.due
   from private.attendance_v2_leave_entitlements e cross join sc
     cross join lateral (select private.attendance_v2_leave_balance(e) b) x
   where e.organization_id=p_org and e.employer_id=(sc.s->>'employerId')::uuid and e.worker_id=(sc.s->>'workerId')::uuid
     and e.valid_from<=p_day and e.expires>p_day and e.approved_at<=statement_timestamp()
     and (private.attendance_v2_leave_scope(e,p_day)).assignment_version=(sc.s->>'assignmentVersion')::bigint
 )
 select g.id,g.label,g.valid_from,g.expires,g.full_day,g.day_minutes,g.half_boundary,
    g.balance-coalesce(sum(a.charged_minutes),0)::int,
    g.hourly-coalesce(sum(a.charged_minutes) filter(where a.leave_unit='hour'),0)::int,g.paid,
    case when g.required is not null then greatest(0,g.required-coalesce(sum(a.charged_minutes*2/g.day_minutes)
      filter(where a.leave_unit<>'hour' and a.work_date<=g.due),0)::int) end,g.due
 from opening g left join private.attendance_work_events a on a.leave_id=g.id and a.state='confirmed'
    and a.organization_id=p_org
    and not exists(select from private.attendance_work_events n where n.prior_id=a.event_id)
 group by g.id,g.label,g.valid_from,g.expires,g.full_day,g.day_minutes,g.half_boundary,
    g.balance,g.hourly,g.paid,g.required,g.due
$$;

create function private.attendance_leave_charge(p_org uuid,p_staff uuid,p_day date,p_fact jsonb,
 p_lot uuid,p_unit text,p_lo integer,p_hi integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 lot record; lo int:=0; hi int:=86400; charge int; requested int4multirange; coverage int;
begin
 select * into lot from private.attendance_leave_lots(p_org,p_staff,p_day) x where x.id=p_lot;
 if not found or p_fact#>'{rule,statutory}' is distinct from 'false'::jsonb
   or p_fact#>>'{priorLeave,source}' is not null then return null; end if;
 if p_unit='hour' and lot.hourly is not null and p_lo>=0 and p_hi<=86400 and p_hi>p_lo and p_lo%60=0 and (p_hi-p_lo)%3600=0 then
    lo:=p_lo; hi:=p_hi; charge:=(hi-lo)/60;
    if charge>lot.hourly then return null; end if;
 elsif p_unit='day' and lot.full_day then charge:=lot.day_minutes;
 elsif p_unit in ('am','pm') and lot.half_boundary is not null then
    if p_unit='am' then hi:=lot.half_boundary*60; else lo:=lot.half_boundary*60; end if;
    charge:=lot.day_minutes/2;
 else return null;
 end if;
 requested:=int4multirange(int4range(lo,hi,'[)'));
 if lot.remaining<charge or requested && (p_fact->>'worked')::int4multirange
   or requested && (p_fact->>'absence')::int4multirange then return null; end if;
 coverage:=private.attendance_duration(requested*(p_fact->>'planned')::int4multirange);
 if coverage<=0 or (p_unit='hour' and coverage<>hi-lo) then return null; end if;
 return jsonb_build_object('charge',charge,'paid',case when lot.paid then coverage else 0 end,'lo',lo,'hi',hi);
end $$;

create function public.record_attendance_event(p_org uuid,p_staff uuid,p_day date,p_request uuid,
 p_pin text,p_as_employee boolean,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare
 op text:=p_command->>'verb'; k text:=p_command->>'kind'; event_state text;
 note text:=nullif(btrim(p_command->>'reason'),'');
 -- A decision already names an immutable pending event. The live day pin
 -- is a concurrency precondition and can advance inside one approved batch.
 request_hash text:=private.attendance_v2_month_close_hash(jsonb_build_array(p_staff,p_day,
    case when op not in ('approve','remand') then p_pin end,p_as_employee,p_command));
 target uuid:=(p_command->>'eventId')::uuid; prev private.attendance_work_events; replay private.attendance_work_events;
 d jsonb; basis text; who uuid:=auth.uid(); output_id uuid;
 lo int:=(p_command->>'start')::int; hi int:=(p_command->>'end')::int;
 eligible int4multirange:='{}'::int4multirange; requested int4multirange; punch text;
 stamp timestamp; today date; permitted text:=case when p_as_employee then 'own' else 'attendance' end;
 lot uuid:=(p_command->>'leaveId')::uuid; unit text:=p_command->>'unit'; leave_proof jsonb;
 charge int; paid int;
 continuity uuid; continuity_pin text; previous_duty jsonb; payload jsonb; outside_rows jsonb;
 cross_midnight boolean:=false;
 nonwork_id uuid; nonwork private.attendance_work_events; cancellation uuid; cancel_request uuid;
begin
 perform private.attendance_actor(p_org);
 if p_staff is null or p_as_employee is null or private.attendance_can(p_org,p_staff,permitted) is not true
   or (p_as_employee and private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from auth.uid()) then
   raise exception 'work_denied' using errcode='42501'; end if;
 if not coalesce(isfinite(p_day) and p_request is not null and op in ('submit','resubmit','approve','remand','cancel')
     and (target is null)=(op='submit') and coalesce(length(note),0)<=500,false) then
   raise exception 'invalid_event' using errcode='22023'; end if;
 perform private.attendance_lock_period(p_org,p_staff);
 if private.attendance_can(p_org,p_staff,permitted) is not true then raise exception 'work_denied' using errcode='42501'; end if;
 select * into replay from private.attendance_work_events
   where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request);
 if found then
   if replay.request_pin<>request_hash then raise exception 'request_changed' using errcode='CR409'; end if;
   return jsonb_build_object('status','already','id',replay.event_id);
 end if;
 if not private.attendance_enabled(p_org) then return '{"status":"held","reason":"stopped"}'::jsonb; end if;
 stamp:=clock_timestamp() at time zone 'Asia/Tokyo'; today:=stamp::date;
 d:=private.attendance_day_input(p_org,p_staff,p_day,false);
 if d->>'status'='excluded' then return '{"status":"held","reason":"outside"}'::jsonb; end if;
 if d->>'pin' is distinct from p_pin then return '{"status":"stale"}'::jsonb; end if;
 if op<>'submit' then
   select * into prev from private.attendance_live_events(p_org,p_staff,p_day) where event_id=target;
   if not found or prev.state='cancelled' then return '{"status":"stale"}'::jsonb; end if;
   if p_as_employee and (prev.originator<>who or op in ('approve','remand') or (prev.state='confirmed' and not (op='resubmit' and prev.kind='external'))) then
      raise exception 'work_denied' using errcode='42501'; end if;
   if (op in ('approve','remand') and prev.state<>'pending') or (op='resubmit' and prev.state<>'remanded' and not (prev.kind='external' and prev.state='confirmed')) then
      return '{"status":"held","reason":"state"}'::jsonb; end if;
   k:=prev.kind; who:=prev.originator;
   if op<>'resubmit' then
     lo:=prev.start_second; hi:=prev.end_second; lot:=prev.leave_id; unit:=prev.leave_unit;
     continuity:=prev.continuity_id; continuity_pin:=prev.continuity_pin; outside_rows:=prev.external_work;
     cross_midnight:=prev.cross_midnight;
     nonwork_id:=prev.nonwork_id;
     eligible:=prev.credited; basis:=prev.basis_pin; charge:=prev.charged_minutes; paid:=prev.leave_seconds;
   end if;
 end if;
 if k is null or k not in ('work','break','subtract','nonwork','clock-in','clock-out','leave','external') then
   raise exception 'invalid_kind' using errcode='22023'; end if;
 if (k='nonwork' and p_as_employee) or (k in ('clock-in','clock-out') and not p_as_employee and op<>'cancel') then
    raise exception 'work_denied' using errcode='42501'; end if;
 if (op in ('cancel','remand','resubmit') or (op='submit' and k in ('work','break','subtract')))
    and note is null then return '{"status":"held","reason":"reason"}'::jsonb; end if;
 if op='cancel' and k='external' then return '{"status":"held","reason":"state"}'::jsonb; end if;
 if op in ('cancel','remand') then
    event_state:=case when op='cancel' then 'cancelled' else 'remanded' end;
 else
   event_state:=case when p_as_employee and
     (k in ('subtract','break','leave') or k='work' and private.attendance_manual_approval(p_org)) then 'pending'
     else 'confirmed' end;
   if k<>'leave' then lot:=null; unit:=null; end if;
   basis:=d->>'sourcePin';
   if k='external' then
     if op in ('submit','resubmit') and not p_as_employee then
       raise exception 'work_denied' using errcode='42501'; end if;
     if p_day>=today then return '{"status":"held","reason":"future"}'::jsonb; end if;
     if op='submit' and exists(select from private.attendance_live_events(p_org,p_staff,p_day)
        where kind='external' and state<>'cancelled') then return '{"status":"held","reason":"state"}'::jsonb; end if;
     if op<>'approve' then outside_rows:=p_command->'intervals'; end if;
     payload:=private.attendance_v2_external_work_payload(
        case when outside_rows='[]'::jsonb then 'no-external-work' else 'intervals' end,outside_rows);
     if payload is null or (op='approve' and (payload->'complete'<>'true'::jsonb or exists(
       select from jsonb_array_elements(payload->'intervals') x
       where int4range((x->>'startSecond')::int,(x->>'endSecond')::int,'[)') && (d->>'worked')::int4multirange)))
       then return '{"status":"held","reason":"external_conflict"}'::jsonb; end if;
     outside_rows:=payload->'intervals'; lo:=null; hi:=null;
     if p_as_employee then event_state:='pending'; end if;
   elsif k in ('clock-in','clock-out') then
     if p_day<>today then return '{"status":"stale"}'::jsonb; end if;
     select e.kind into punch from private.attendance_work_events e
       where (e.organization_id,e.staff_id)=(p_org,p_staff) and e.kind in ('clock-in','clock-out')
         and e.state='confirmed' and not exists(select from private.attendance_work_events n where n.prior_id=e.event_id)
       order by e.revision desc limit 1;
     if (k='clock-in')=coalesce(punch='clock-in',false) then return '{"status":"held","reason":"punch"}'::jsonb; end if;
     lo:=floor(extract(epoch from stamp-today::timestamp))::integer; hi:=null;
   elsif k='nonwork' then
     if p_day>=today then return '{"status":"held","reason":"future"}'::jsonb; end if;
     if d->'nonwork'='true'::jsonb then return '{"status":"already"}'::jsonb; end if;
     if coalesce(d->>'reason','') not in ('unconfirmed','planned') then return '{"status":"held","reason":"state"}'::jsonb; end if;
     if exists(select from private.attendance_live_events(p_org,p_staff,p_day) e
       where e.kind in ('clock-in','clock-out') and e.state='confirmed') and note is null then
        return '{"status":"held","reason":"punch"}'::jsonb; end if;
     lo:=null; hi:=null;
   elsif k='leave' then
     basis:=d->>'scheduledPin';
     if op='approve' and prev.basis_pin<>basis then return '{"status":"held","reason":"schedule_changed"}'::jsonb; end if;
     -- A carried entitlement follows its verified worker even when the
     -- local roster key changes. Lock the existing lot before computing
     -- remaining minutes from both historical and ordinary postings.
     if event_state='confirmed' then
       perform 1 from private.attendance_v2_leave_entitlements e
        where (e.entitlement_id,e.organization_id,e.employer_id,e.worker_id)=
          (lot,p_org,(d#>>'{scope,employerId}')::uuid,(d#>>'{scope,workerId}')::uuid) for update;
     end if;
     leave_proof:=private.attendance_leave_charge(p_org,p_staff,p_day,d,lot,unit,lo,hi);
     if leave_proof is null then return '{"status":"held","reason":"leave_coverage"}'::jsonb; end if;
     lo:=(leave_proof->>'lo')::int; hi:=(leave_proof->>'hi')::int;
     charge:=(leave_proof->>'charge')::int; paid:=(leave_proof->>'paid')::int;
     eligible:=int4multirange(int4range(lo,hi,'[)'));
   else
     if not coalesce(lo>=0 and hi<=86400 and hi>lo,false) then return '{"status":"held","reason":"interval"}'::jsonb; end if;
     if p_day::timestamp+hi*interval '1 second'>stamp then return '{"status":"held","reason":"future"}'::jsonb; end if;
     requested:=int4multirange(int4range(lo,hi,'[)'));
     if k='work' then
       if requested && (d->>'absence')::int4multirange then
          return '{"status":"held","reason":"nonwork_conflict"}'::jsonb; end if;
       if d->'nonwork'='true'::jsonb then
         select * into strict nonwork from private.attendance_live_events(p_org,p_staff,p_day)
           where kind='nonwork' and state='confirmed';
         if p_as_employee then
           -- Correcting a manager's nonwork decision always needs review,
           -- even when ordinary work supplements are self-confirming.
           nonwork_id:=nonwork.event_id;
           event_state:='pending';
         elsif op<>'approve' or nonwork_id is distinct from nonwork.event_id then
           return '{"status":"held","reason":"nonwork_conflict"}'::jsonb;
         end if;
       end if;
       eligible:=requested-((d->>'primary')::int4multirange+(d->>'additions')::int4multirange);
       if op='approve' then eligible:=eligible*prev.credited; end if;
       if isempty(eligible) then return '{"status":"held","reason":"duplicate"}'::jsonb; end if;
       if op<>'approve' then
         continuity:=(p_command->>'continuityId')::uuid;
         continuity_pin:=p_command->>'continuityPin';
         cross_midnight:=coalesce(p_command->'continueAtMidnight'='true'::jsonb,false);
       end if;
       if lo<=coalesce(upper((d->>'carried')::int4multirange),0)
         and (not p_as_employee or private.attendance_payee(p_org,p_staff,p_day-1,p_day)=auth.uid()) then
         previous_duty:=private.attendance_previous_duty(p_org,p_staff,p_day);
       end if;
       if cross_midnight then
         -- Capture the local declaration even when the previous evidence
         -- is not available. Only the private aggregate can classify it.
         -- An old proof never silently adopts a replacement when reviewed.
         if lo<>0 or not (eligible @> 0) or d#>>'{scope,assignmentVersion}' is null
            or (op<>'approve' and (previous_duty is not null or continuity is not null
              or continuity_pin is not null or p_command->'separateDuty'='true'::jsonb)) then
           return '{"status":"held","reason":"continuation_choice"}'::jsonb;
         end if;
         continuity_pin:=coalesce(continuity_pin,private.attendance_transfer_pin(p_org,p_staff,p_day));
       elsif continuity is not null or continuity_pin is not null then
         if previous_duty is null or p_command->'separateDuty'='true'::jsonb
           or (continuity is not null and continuity::text is distinct from previous_duty->>'eventId')
           or (continuity_pin is not null and continuity_pin is distinct from previous_duty->>'pin') then
           return '{"status":"held","reason":"continuation"}'::jsonb;
         end if;
         continuity_pin:=previous_duty->>'pin';
         continuity:=(previous_duty->>'eventId')::uuid;
       elsif op<>'approve' and (previous_duty is not null or (lo=0 and d#>>'{scope,assignmentVersion}' is not null))
          and p_command->'separateDuty' is distinct from 'true'::jsonb then
         return '{"status":"held","reason":"continuation_choice"}'::jsonb;
       end if;
     else
       basis:=d->>'adjustmentPin';
       if (op='approve' and prev.basis_pin<>basis) or not requested <@ (d->>'worked')::int4multirange
          or d->>'reason'='correction_changed' then return '{"status":"held","reason":"correction_changed"}'::jsonb; end if;
       eligible:=requested;
     end if;
   end if;
 end if;
 -- Retire the exact nonwork decision and approve the replacement in the
 -- same transaction. Neither remand nor a failed/duplicate approval can
 -- cancel it. Cancelling the new work later cannot resurrect nonwork.
 if op='approve' and nonwork.event_id is not null then
   cancel_request:=gen_random_uuid();
   insert into private.attendance_work_events(organization_id,staff_id,work_date,actor_id,originator,request_id,
     request_pin,prior_id,kind,state,basis_pin,reason)
   values(p_org,p_staff,p_day,auth.uid(),nonwork.originator,cancel_request,
     private.attendance_v2_month_close_hash(jsonb_build_array(p_request,target,nonwork.event_id)),
     nonwork.event_id,'nonwork','cancelled',nonwork.basis_pin,prev.reason)
   returning event_id into cancellation;
   perform private.attendance_work_audit(p_org,'attendance.nonwork.cancel','attendance_work_event',cancellation,p_request);
 end if;
 insert into private.attendance_work_events(organization_id,staff_id,work_date,actor_id,originator,request_id,request_pin,
    prior_id,kind,state,start_second,end_second,credited,basis_pin,reason,leave_id,leave_unit,charged_minutes,leave_seconds,
    continuity_id,continuity_pin,external_work,nonwork_id,cross_midnight)
 values(p_org,p_staff,p_day,auth.uid(),who,p_request,request_hash,target,k,event_state,
    lo,hi,eligible,basis,note,lot,unit,charge,paid,continuity,continuity_pin,outside_rows,nonwork_id,cross_midnight)
 returning event_id into output_id;
 perform private.attendance_work_audit(p_org,'attendance.'||k||'.'||op,'attendance_work_event',output_id,p_request);
 return jsonb_build_object('status','applied','id',output_id,'state',event_state,
   'creditedSeconds',private.attendance_duration(eligible))
   ||case when op in ('approve','remand') then
       jsonb_build_object('nextPin',private.attendance_day_input(p_org,p_staff,p_day,false)->>'pin')
     else '{}'::jsonb end;
end $$;

create function public.close_attendance_period(p_org uuid,p_staff uuid,p_start date,p_end date,p_pin text,
 p_request uuid,p_prior text default '',p_reason text default '')
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 note text:=nullif(btrim(p_reason),'');
 request_hash text:=private.attendance_v2_month_close_hash(jsonb_build_array(p_staff,p_start,p_end,p_pin,p_prior,note));
 replay private.attendance_period_closes; prior private.attendance_period_closes;
 head jsonb; origins jsonb; result_id uuid;
begin
 perform private.attendance_actor(p_org);
 if p_staff is null or private.attendance_can(p_org,p_staff,'attendance') is not true then
    raise exception 'work_denied' using errcode='42501'; end if;
 if p_request is null or length(note)>500 then raise exception 'invalid_request' using errcode='22023'; end if;
 perform private.attendance_lock_period(p_org,p_staff);
 select * into replay from private.attendance_period_closes
   where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request);
 if found then
   if replay.request_pin<>request_hash then raise exception 'request_changed' using errcode='CR409'; end if;
   return jsonb_build_object('status','already','id',replay.close_id);
 end if;
 if not private.attendance_enabled(p_org) then return '{"status":"held","reason":"stopped"}'::jsonb; end if;
 select * into prior from private.attendance_period_closes
    where (organization_id,staff_id,period_start,period_end)=(p_org,p_staff,p_start,p_end)
    order by result_version desc limit 1;
 head:=private.attendance_period_facts(p_org,p_staff,p_start,p_end,true);
 origins:=head->'evidence';
 head:=head-'evidence';
 if head->>'status'<>'ready' then return jsonb_build_object('status','held','reason',head->>'reason'); end if;
 if head->>'pin' is distinct from p_pin then return '{"status":"stale"}'::jsonb; end if;
 if prior.pin=p_pin then return jsonb_build_object('status','already','id',prior.close_id); end if;
 if coalesce(prior.close_id::text,'') is distinct from p_prior then return '{"status":"stale"}'::jsonb; end if;
 if prior.close_id is not null and note is null then return '{"status":"held","reason":"reason"}'::jsonb; end if;
 -- Local source/version references remain with each immutable seal. External
 -- assignments are represented only by the employer proof in the day pin.
 if private.attendance_can(p_org,p_staff,'attendance') is not true then
    raise exception 'work_denied' using errcode='42501'; end if;
 insert into private.attendance_period_closes(organization_id,staff_id,period_start,period_end,pin,snapshot,evidence,
   actor_id,request_id,request_pin,prior_id,reason)
 values(p_org,p_staff,p_start,p_end,p_pin,head,origins,auth.uid(),p_request,request_hash,prior.close_id,note)
 returning close_id into result_id;
 perform private.attendance_work_audit(p_org,case when prior.close_id is null then 'attendance.close' else 'attendance.reclose' end,
   'attendance_period_close',result_id,p_request);
 return jsonb_build_object('status','applied','id',result_id);
end $$;

create function private.attendance_settings_revision(p_org uuid)
returns text language sql stable security invoker set search_path='' as $$
 select private.attendance_v2_month_close_hash(jsonb_build_array(p_org,
   (select jsonb_agg(rule_id order by rule_id) from private.attendance_work_rules where organization_id=p_org),
   (select jsonb_agg(holiday_id order by holiday_id) from private.attendance_work_holidays where organization_id=p_org),
   (select jsonb_agg(limit_id order by limit_id) from private.attendance_work_limits where organization_id=p_org),
   (select jsonb_agg(grant_id order by grant_id) from private.attendance_work_leave_grants where organization_id=p_org)))
$$;

create function public.read_attendance_work_settings(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
 perform private.attendance_actor(p_org);
 if private.attendance_can(p_org,null,'work_settings') is not true then
    raise exception 'work_denied' using errcode='42501'; end if;
 select jsonb_build_object('pin',private.attendance_settings_revision(p_org),
    'rules',coalesce((select jsonb_agg(jsonb_build_object('effectiveFrom',effective_from,'weekStart',week_start,
       'weeklyHours',weekly_hours,'premiumStart',premium_start,'holiday',holiday,'at',recorded_at)
       order by effective_from desc,recorded_at desc) from private.attendance_work_rules
       where organization_id=p_org),'[]'),
    'holidays',coalesce((select jsonb_agg(jsonb_build_object('workDate',h.work_date,'statutory',h.statutory,
       'reason',h.reason,'staffId',h.staff_id,'name',s.name,'kind',h.change_kind,'pairedDate',h.paired_date,
       'originalSide',h.original_side,'at',h.recorded_at) order by h.work_date desc,h.recorded_at desc)
       from private.attendance_work_holidays h left join public.staffs s on (s.organization_id,s.id)=(h.organization_id,h.staff_id)
       where h.organization_id=p_org),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.sort_order,s.name,s.id)
       from public.staffs s where s.organization_id=p_org and s.deleted_at is null and s.archived_at is null),'[]'),
    'limits',coalesce((select jsonb_agg(jsonb_build_object('name',s.name,'startsOn',l.period_from,
       'until',l.period_until,'target',l.target_seconds,'cap',l.overtime_cap,
       'rest',l.minimum_rest,'run',l.maximum_run,'off',l.minimum_off,'general',l.general_limits,
       'staffId',s.id,'at',l.recorded_at)
       order by l.recorded_at desc) from private.attendance_work_limits l
       join public.staffs s on (s.organization_id,s.id)=(l.organization_id,l.staff_id)
       where l.organization_id=p_org),'[]'),
    'grants',coalesce((select jsonb_agg(jsonb_build_object('name',s.name,'label',g.label,'paid',g.paid,
       'startsOn',g.valid_from,'until',g.expires,'minutes',g.available_minutes,'at',g.recorded_at)
       order by g.recorded_at desc) from private.attendance_work_leave_grants g
       join public.staffs s on (s.organization_id,s.id)=(g.organization_id,g.staff_id)
       where g.organization_id=p_org),'[]')) into result;
 return result;
end $$;

-- One command records both ends. Replacing just one end would change
-- the meaning of another period. Withdrawal likewise appends two rows.
create function private.attendance_write_holidays(p_org uuid,p_request uuid,p_hash text,p_values jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 staff uuid:=(p_values->>'staffId')::uuid;
 original_day date:=(p_values->>'effectiveFrom')::date;
 replacement_day date:=(p_values->>'replacement')::date;
 action text:=case when p_values->>'kind'='holiday' then 'designation' else p_values->>'action' end;
 why text:=nullif(btrim(p_values->>'reason'),'');
 head private.attendance_work_holidays; peer private.attendance_work_holidays;
 original jsonb; replacement jsonb; calendar jsonb; actual jsonb;
 original_statutory boolean; replacement_statutory boolean;
 proof jsonb; ended timestamptz; decided timestamptz;
 root uuid:=gen_random_uuid(); pair uuid;
begin
 if why is null then return '{"status":"held","reason":"reason"}'::jsonb; end if;
 if action is null or (action='designation' and p_values->>'kind'<>'holiday')
    or action not in ('designation','predesignated_substitute','retroactive_rest','restore')
    or (action<>'designation' and (staff is null or replacement_day is null or not isfinite(replacement_day)
       or original_day=replacement_day)) then return '{"status":"held","reason":"holiday_pair"}'::jsonb; end if;
 if staff is not null then
   if private.attendance_can(p_org,staff,'attendance') is not true then
     raise exception 'work_denied' using errcode='42501'; end if;
   if (private.attendance_staff_scope(p_org,staff,original_day))->>'eligible' is distinct from 'true'
      or (action<>'designation' and
        (private.attendance_staff_scope(p_org,staff,replacement_day))->>'eligible' is distinct from 'true')
      then return '{"status":"held","reason":"outside"}'::jsonb; end if;
 end if;
 select * into head from private.attendance_work_holidays h where h.organization_id=p_org and h.work_date=original_day
   and h.staff_id is not distinct from staff order by h.recorded_at desc,h.holiday_id desc limit 1;
 if action<>'designation' then
   select * into peer from private.attendance_work_holidays h where h.organization_id=p_org and h.work_date=replacement_day
     and h.staff_id=staff order by h.recorded_at desc,h.holiday_id desc limit 1;
 end if;
 if action='restore' then
   if not coalesce(head.change_kind in ('predesignated_substitute','retroactive_rest')
       and head.change_kind=peer.change_kind and head.pair_id=peer.pair_id
       and head.paired_date=peer.work_date and peer.paired_date=head.work_date
       and head.original_side and not peer.original_side,false)
       then return '{"status":"held","reason":"holiday_pair"}'::jsonb; end if;
   -- A designation recorded before the pair was explicitly verified as a
   -- statutory holiday followed by a non-statutory replacement.
   original_statutory:=true; replacement_statutory:=false;
   proof:=jsonb_build_object('reverses',head.pair_id);
 elsif head.change_kind in ('predesignated_substitute','retroactive_rest')
    or peer.change_kind in ('predesignated_substitute','retroactive_rest') then
   return '{"status":"held","reason":"holiday_overlap"}'::jsonb;
 elsif action='designation' then
   insert into private.attendance_work_holidays(holiday_id,organization_id,staff_id,work_date,statutory,reason,
      actor_id,request_id,request_pin)
    values(root,p_org,staff,original_day,(p_values->>'statutory')::boolean,why,auth.uid(),p_request,p_hash);
   return jsonb_build_object('status','applied','id',root);
 else
   original:=private.attendance_rule_at(p_org,original_day,staff);
   replacement:=private.attendance_rule_at(p_org,replacement_day,staff);
   if original->'statutory' is distinct from 'true'::jsonb or replacement->'statutory' is distinct from 'false'::jsonb
     then return '{"status":"held","reason":"holiday_pair"}'::jsonb; end if;
   proof:=jsonb_build_object('original',original,'replacement',replacement);
   if action='predesignated_substitute' then
      -- The replacement must have an actual assignment. An empty roster
      -- alone cannot establish that it is a normal scheduled workday.
      if isempty(private.attendance_planned(p_org,staff,replacement_day)) then
         return '{"status":"held","reason":"holiday_plan"}'::jsonb; end if;
      proof:=proof||jsonb_build_object('replacementPlan',private.attendance_planned(p_org,staff,replacement_day)::text);
   else
      actual:=private.attendance_day(p_org,staff,original_day);
      if actual->>'status' is distinct from 'ready' or coalesce((actual->>'workedSeconds')::int,0)<=0
        or actual->>'continues'<>'{}' then return '{"status":"held","reason":"holiday_work"}'::jsonb; end if;
      select (original_day::timestamp at time zone 'Asia/Tokyo')+max(upper(s))*interval '1 second'
        into ended from unnest((actual->>'worked')::int4multirange) s;
      proof:=proof||jsonb_build_object('workPin',actual->'pin');
   end if;
   decided:=clock_timestamp();
   calendar:=jsonb_build_object('status','approved','days',jsonb_build_array(
      jsonb_build_object('day',original_day,'statutoryHoliday',true,'version',root),
      jsonb_build_object('day',replacement_day,'statutoryHoliday',false,'scheduledHoliday',false,'version',root)),
      'adjustments',jsonb_build_array(jsonb_build_object('kind',action,'decidedAt',decided,'originalDutyEndedAt',ended,
        'originalDay',original_day,'replacementDay',replacement_day,'originalVersion',root,'replacementVersion',root)));
   -- Reuse the confirmed #296 distinction, including the strict JST
   -- midnight cutoff. A later rest does not remove a holiday premium.
   original_statutory:=(private.attendance_v2_classify_holiday_day(calendar,original_day)->>'statutoryHoliday')::boolean;
   replacement_statutory:=(private.attendance_v2_classify_holiday_day(calendar,replacement_day)->>'statutoryHoliday')::boolean;
   if original_statutory is null or replacement_statutory is null then
     return '{"status":"held","reason":"holiday_timing"}'::jsonb; end if;
   proof:=proof||jsonb_build_object('adjustments',calendar->'adjustments');
 end if;
 pair:=root;
 insert into private.attendance_work_holidays(holiday_id,organization_id,staff_id,work_date,statutory,reason,actor_id,
    request_id,request_pin,change_kind,pair_id,paired_date,original_side,pair_proof)
 values
   (root,p_org,staff,original_day,original_statutory,why,auth.uid(),p_request,p_hash,action,pair,replacement_day,true,proof),
   (gen_random_uuid(),p_org,staff,replacement_day,replacement_statutory,why,auth.uid(),gen_random_uuid(),p_hash,
       action,pair,original_day,false,proof);
 return jsonb_build_object('status','applied','id',root);
end $$;

create function public.set_attendance_work_settings(p_org uuid,p_request uuid,p_pin text,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 k text:=p_command->>'kind'; d date:=(p_command->>'effectiveFrom')::date;
 staff uuid:=(p_command->>'staffId')::uuid; expiry date:=(p_command->>'until')::date;
 label_text text:=nullif(btrim(p_command->>'label'),'');
 request_hash text:=private.attendance_v2_month_close_hash(jsonb_build_array(p_pin,p_command));
 replay record; result_id uuid; response jsonb;
begin
 perform private.attendance_actor(p_org);
 if private.attendance_can(p_org,null,'work_settings') is not true then
   raise exception 'work_denied' using errcode='42501'; end if;
 if not coalesce(k in ('rule','holiday','holiday_pair','grant','limit') and isfinite(d) and p_request is not null,false) then
   raise exception 'invalid_settings' using errcode='22023'; end if;
 if k in ('holiday','holiday_pair') and staff is not null then
   if private.attendance_can(p_org,staff,'attendance') is not true then
     raise exception 'work_denied' using errcode='42501'; end if;
   perform private.attendance_lock_resources(p_org,staff,true);
 else
   perform pg_advisory_xact_lock(hashtextextended('attendance-rules:'||p_org::text,0));
 end if;
 select * into replay from (
    select rule_id id,request_pin from private.attendance_work_rules
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
    union all select holiday_id,request_pin from private.attendance_work_holidays
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
    union all select limit_id,request_pin from private.attendance_work_limits
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
    union all select grant_id,request_pin from private.attendance_work_leave_grants
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
 ) recent;
 if found then
   if replay.request_pin<>request_hash then raise exception 'request_changed' using errcode='CR409'; end if;
   return jsonb_build_object('status','already','id',replay.id);
 end if;
 if private.attendance_settings_revision(p_org) is distinct from p_pin then return '{"status":"stale"}'::jsonb; end if;
 if k='rule' then
   if p_command->>'regime' is distinct from 'ordinary' then return '{"status":"held","reason":"rules"}'::jsonb; end if;
   insert into private.attendance_work_rules(organization_id,effective_from,week_start,weekly_hours,premium_start,
     holiday,actor_id,request_id,request_pin)
   values(p_org,d,(p_command->>'weekStart')::int,(p_command->>'weeklyHours')::int,(p_command->>'premiumStart')::int,
     (p_command->>'holiday')::int,auth.uid(),p_request,request_hash) returning rule_id into result_id;
 elsif k in ('holiday','holiday_pair') then
   response:=private.attendance_write_holidays(p_org,p_request,request_hash,p_command);
   if response->>'status'<>'applied' then return response; end if;
   result_id:=(response->>'id')::uuid;
 elsif k='limit' then
   if staff is null or private.attendance_can(p_org,staff,'attendance') is not true then
     raise exception 'work_denied' using errcode='42501'; end if;
   if (private.attendance_staff_scope(p_org,staff,d))->>'eligible' is distinct from 'true'
      or (private.attendance_staff_scope(p_org,staff,expiry-1))->>'eligible' is distinct from 'true' then
     return '{"status":"held","reason":"outside"}'::jsonb; end if;
   if exists(select from private.attendance_work_limits r where (r.organization_id,r.staff_id)=(p_org,staff)
     and (r.period_from,r.period_until)<>(d,expiry) and r.period_from<expiry and d<r.period_until) then
     return '{"status":"held","reason":"limit_overlap"}'::jsonb; end if;
   insert into private.attendance_work_limits(organization_id,staff_id,period_from,period_until,target_seconds,
      overtime_cap,minimum_rest,maximum_run,minimum_off,general_limits,actor_id,request_id,request_pin)
   values(p_org,staff,d,expiry,(p_command->>'target')::int,(p_command->>'cap')::int,
      (p_command->>'rest')::int,(p_command->>'run')::int,(p_command->>'off')::int,
      (p_command->>'general')::boolean,auth.uid(),p_request,request_hash) returning limit_id into result_id;
 else
   if staff is null or private.attendance_can(p_org,staff,'attendance') is not true then
      raise exception 'work_denied' using errcode='42501'; end if;
   if (private.attendance_staff_scope(p_org,staff,d))->>'eligible' is distinct from 'true' then
      return '{"status":"held","reason":"outside"}'::jsonb; end if;
   if exists(select from private.attendance_work_leave_grants g where (g.organization_id,g.staff_id,g.label)=(p_org,staff,label_text)
      and daterange(g.valid_from,g.expires,'[)') && daterange(d,expiry,'[)'))
      or exists(select from private.attendance_leave_lots(p_org,staff,d) g where g.label=label_text) then
      return '{"status":"held","reason":"leave_overlap"}'::jsonb; end if;
   insert into private.attendance_work_leave_grants(organization_id,staff_id,valid_from,expires,kind,label,paid,
      day_minutes,available_minutes,half_boundary,hourly_available,actor_id,request_id,request_pin)
   values(p_org,staff,d,expiry,p_command->>'type',label_text,(p_command->>'paid')::boolean,
      (p_command->>'dayMinutes')::int,(p_command->>'minutes')::int,(p_command->>'halfBoundary')::int,
      (p_command->>'hourly')::int,auth.uid(),p_request,request_hash)
   returning grant_id into result_id;
 end if;
 perform private.attendance_work_audit(p_org,'attendance.setting.'||k,'attendance_work_setting',result_id,p_request);
 return jsonb_build_object('status','applied','id',result_id);
end $$;


-- UI projection is deliberately separate from the worker/period contract.
-- It contains neither another office's detail nor any payroll data.
create function private.attendance_present_day(p_org uuid,p_staff uuid,p_day date,p_detail boolean,p_employee boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 fact jsonb; card jsonb; history jsonb; evidence jsonb; lots jsonb; can_open boolean; item jsonb; previous_duty jsonb;
begin
 if p_employee and private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from auth.uid() then
    return jsonb_build_object('workDate',p_day,'status','excluded','reason','outside','workedSeconds',null); end if;
 fact:=private.attendance_day_input(p_org,p_staff,p_day,false);
 if fact->>'status'='excluded' then return fact-'pin'; end if;
 card:=jsonb_build_object('workDate',p_day,'pin',fact->'pin','status',fact->'status','reason',fact->'reason',
    'workedSeconds',fact->'workedSeconds','plannedSeconds',fact->'plannedSeconds','nonwork',fact->'nonwork',
    'holiday',fact#>'{rule,statutory}','holidayKind',fact#>'{rule,holidayKind}',
    'pairedDate',fact#>'{rule,pairedDate}','originalSide',fact#>'{rule,originalSide}',
    'paidLeaveSeconds',fact->'paidLeaveSeconds','fullLeave',fact->'fullLeave',
    'pending',coalesce((select jsonb_agg(e.event_id order by e.revision) from private.attendance_live_events(p_org,p_staff,p_day) e
      where e.state='pending'),'[]'));
 if not p_detail then return card; end if;
 evidence:='[]'::jsonb;
 for item in select value from jsonb_array_elements(fact->'sources') loop
    if item->>'kind'='visit' then
      can_open:=private.can_record_action_for_client(p_org,(item->>'client_id')::uuid,'view')
         and private.has_management_permission(p_org,auth.uid(),'reports');
    else
      can_open:=private.get_member_internal_work_scope(p_org,auth.uid(),'view')='all'
        or (private.get_member_internal_work_scope(p_org,auth.uid(),'view')='assigned'
            and p_staff=private.get_actor_staff_id(p_org,auth.uid()));
    end if;
    evidence:=evidence||jsonb_build_array(jsonb_build_object('kind',item->'kind','state',item->'state',
      'start',item->'starts','end',item->'ends','origin',item->'origin','continued',item->'continued',
      'continues',item->'finish','revision',left(item->>'version_pin',10),
      'breaks',private.attendance_duration((item->>'breaks')::int4multirange),
      'claim',case when can_open and not p_employee and item->>'kind'='visit' and item->>'state'='approved'
        and private.attendance_can_claim(p_org,p_staff,(item->>'source_id')::uuid)
          then private.attendance_claim_state(p_org,(item->>'source_id')::uuid) end,
      'recordId',case when can_open then item->'source_id' end,'clientId',case when can_open then item->'client_id' end));
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.event_id,'previous',e.prior_id,'kind',e.kind,'state',e.state,
    'actor',p.name,'at',e.recorded_at,'reason',e.reason,'start',e.start_second,'end',e.end_second,
    'seconds',private.attendance_duration(e.credited),'mine',e.originator=auth.uid(),
    'external',e.external_work,'continuityId',e.continuity_id,'continued',e.continuity_pin is not null or e.cross_midnight,
    'nonworkCorrection',e.nonwork_id is not null,
    'unit',e.leave_unit,'leaveId',e.leave_id,'minutes',e.charged_minutes,
    'active',not exists(select from private.attendance_work_events n where n.prior_id=e.event_id))
    order by e.revision desc),'[]') into history
 from private.attendance_work_events e left join public.profiles p on p.id=e.actor_id and p.deleted_at is null
 where (e.organization_id,e.staff_id,e.work_date)=(p_org,p_staff,p_day);
 select coalesce(jsonb_agg(to_jsonb(g) order by expires,id),'[]') into lots
    from private.attendance_leave_lots(p_org,p_staff,p_day) g;
 if not p_employee or private.attendance_payee(p_org,p_staff,p_day-1,p_day)=auth.uid() then
   previous_duty:=private.attendance_previous_duty(p_org,p_staff,p_day);
 end if;
 return card||jsonb_build_object('previousDuty',previous_duty->'eventId','previousDutyPin',previous_duty->'pin',
   'allowMidnight',fact#>>'{scope,assignmentVersion}' is not null,
   'continuationUntil',coalesce(upper((fact->>'carried')::int4multirange),0),
   'sources',evidence,'history',history,'lots',lots,
    'visitSeconds',fact->'visitSeconds','internalSeconds',fact->'internalSeconds','supplementSeconds',fact->'supplementSeconds',
    'intervals',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'worked')::int4multirange) r),'[]'),
    'plans',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'planned')::int4multirange) r),'[]'));
end $$;

-- A local manager may seal a worker's period. The formal employer-wide
-- quantities, including overtime derived from its other offices, are never
-- a local attendance disclosure. Project each historical seal from its
-- own local evidence, even if an assignment has since ended or changed.
create function private.attendance_office_totals(p_evidence jsonb,p_result jsonb)
returns jsonb language sql immutable strict security invoker set search_path='' as $$
 with local_times as (
   select coalesce(bool_or(x#>>'{scope,assignmentVersion}' is not null),false) scoped,
     coalesce(sum((x->>'workedSeconds')::int),0) worked,
     coalesce(sum(private.attendance_duration((x->>'worked')::int4multirange * '{[0,18000),[79200,86400)}'::int4multirange)),0) night,
     coalesce(sum((x->>'workedSeconds')::int) filter(where x#>>'{rule,statutory}'='true'),0) holiday,
     coalesce(sum((x->>'paidLeaveSeconds')::int),0) paid
   from jsonb_array_elements(p_evidence) x
 )
 select jsonb_build_object('officeOnly',scoped,'workedSeconds',case when p_result->>'status'='ready' then worked end,
   'nightSeconds',night,'holidaySeconds',holiday,'paidLeaveSeconds',paid,
   'overtimeSeconds',case when not scoped then p_result->'overtimeSeconds' end,
   'over60Seconds',case when not scoped then p_result->'over60Seconds' end,
   'additionalWeeklySeconds',case when not scoped then p_result->'additionalWeeklySeconds' end,
   'dailySeconds',case when not scoped then p_result->'dailySeconds' end)
 from local_times
$$;

create function private.attendance_close_view(p_org uuid,p_staff uuid,p_start date,p_end date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare current_result jsonb:=private.attendance_period_facts(p_org,p_staff,p_start,p_end,true);
 history jsonb;
begin
 select coalesce(jsonb_agg(private.attendance_office_totals(c.evidence,c.snapshot)||
   jsonb_build_object('id',c.close_id,'version',c.edition,'at',c.sealed_at,
    'actor',p.name,'reason',c.reason,'current',c.latest and c.pin=current_result->>'pin',
    'previousSeconds',(select sum((e->>'workedSeconds')::int) from jsonb_array_elements(prior.evidence) e),
    'changes',coalesce((select jsonb_agg(jsonb_build_object('workDate',x->'workDate',
        'before',y->'workedSeconds','after',x->'workedSeconds') order by x->>'workDate')
       from jsonb_array_elements(c.evidence) x join jsonb_array_elements(prior.evidence) y
         on x->'workDate'=y->'workDate' where x->'pin'<>y->'pin'),'[]'))
    order by c.result_version desc),'[]') into history
 from (
    select h.*,row_number() over(order by h.result_version) edition,
      row_number() over(order by h.result_version desc)=1 latest
    from private.attendance_period_closes h
    where (h.organization_id,h.staff_id,h.period_start,h.period_end)=(p_org,p_staff,p_start,p_end)
 ) c
 left join private.attendance_period_closes prior on prior.close_id=c.prior_id
 left join public.profiles p on p.id=c.actor_id and p.deleted_at is null;
 return jsonb_build_object('status',current_result->'status','reason',current_result->'reason',
    'checkDate',case when current_result->>'checkDate' is not null and
      private.attendance_staff_scope(p_org,p_staff,(current_result->>'checkDate')::date)->>'eligible'='true'
      then current_result->'checkDate' end,'pin',current_result->'pin','history',history)
   ||private.attendance_office_totals(current_result->'evidence',current_result);
end $$;

-- #300 retains the attested opening and dependency cutoff. This reader
-- resolves its own daily and weekly time, so no legacy rule lookup is
-- needed for a weekly opening. Include ordinary roster-key receipts too.
create function private.attendance_limit_checks(r private.attendance_v2_work_agreements,
 p_staff uuid,p_ot integer,p_holiday integer)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare since_day date; history boolean:=false;
begin
 if r.opening_basis is not null and r.approved_at<=statement_timestamp() then
   r.week_regular:=null;
   since_day:=private.attendance_v2_limit_reference_start(r);
   history:=since_day<r.period_from and not exists(
     select from private.attendance_v2_dependency_receipts h
      where h.organization_id=r.organization_id and h.worker_id=p_staff
        and (h.employer_id=r.employer_id or h.employer_id is null)
        and h.effect in ('time','mode') and h.captured_at>r.approved_at
        and h.effective_from<r.period_from and h.effective_until>since_day
   ) and not exists(
     -- A local detail grant cannot disclose another office's cumulative
     -- history, even indirectly through an annual or rolling warning.
     select from private.attendance_v2_identity_live_revisions(r.employer_id,r.worker_id,statement_timestamp()) x
      where x.kind='assignment' and x.staff_id=r.worker_id
        and (x.organization_id,x.legacy_staff_id) is distinct from (r.organization_id,p_staff)
        and x.effective_from<r.period_from and (x.effective_until is null or x.effective_until>since_day)
   );
 end if;
 return private.attendance_v2_agreement_checks(r,p_ot,p_holiday,history);
end $$;

-- Warn from real confirmed days and the matching settings version. Keep
-- shifts separate and mark missing evidence; a projected shift cannot close
-- a day or supply hours to salary. Old #300 agreements retain their checks.
create function private.attendance_limit_view(p_org uuid,p_staff uuid,p_start date,p_end date,p_employee boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
 policy jsonb; r private.attendance_v2_work_agreements; d date; fact jsonb; preview jsonb;
 result jsonb:='[]'::jsonb; checks jsonb; alerts text[]; last_day date;
 actual int; planned int; missing int; missing_plan int; off_count int; run_count int; longest int;
 gap int; prior_end int; first_start int; last_end int; incomplete boolean; over boolean;
begin
 for policy in
   with current_limits as (
      select distinct on (period_from,period_until) a.* from private.attendance_work_limits a
       where (a.organization_id,a.staff_id)=(p_org,p_staff) and a.period_from<p_end and p_start<a.period_until
       order by period_from,period_until,recorded_at desc,limit_id desc
   )
   select to_jsonb(l) from current_limits l
   union all
   select to_jsonb(h) from private.attendance_v2_work_agreements h
    cross join lateral (select private.attendance_staff_scope(p_org,p_staff,h.period_from) sc) x
    where h.organization_id=p_org and h.period_from<p_end and p_start<h.period_until and h.active
     and (h.employer_id,h.worker_id)=((x.sc->>'employerId')::uuid,(x.sc->>'workerId')::uuid)
     and h.approved_at<=statement_timestamp()
     and not exists(select from private.attendance_v2_work_agreements n where n.agreement_id=h.agreement_id and n.version>h.version)
     and not exists(select from current_limits n where n.period_from<h.period_until and h.period_from<n.period_until)
 loop
   r:=jsonb_populate_record(null::private.attendance_v2_work_agreements,policy);
   if p_employee and private.attendance_payee(p_org,p_staff,r.period_from,r.period_until) is distinct from auth.uid()
     then continue; end if;
   actual:=0; planned:=0; missing:=0; missing_plan:=0; off_count:=0; run_count:=0; longest:=0;
   gap:=null; prior_end:=null; alerts:='{}'::text[]; checks:='{}'::jsonb; incomplete:=false;
   last_day:=least(r.period_until,today);
   for i in 0..(r.period_until-r.period_from-1) loop
     d:=r.period_from+i;
     fact:=private.attendance_day_input(p_org,p_staff,d,false);
     if d>=today then
       if coalesce((fact->>'plannedSeconds')::int,0)>0 then planned:=planned+(fact->>'forecastSeconds')::int;
       elsif coalesce(fact->>'nonwork','false')<>'true' then missing_plan:=missing_plan+1; end if;
       continue;
     end if;
     if fact->>'status'<>'ready' then
       missing:=missing+1; prior_end:=null; run_count:=0; continue;
     end if;
     if (fact->>'workedSeconds')::int=0 then
       off_count:=off_count+1; run_count:=0; continue;
     end if;
     actual:=actual+(fact->>'workedSeconds')::int;
     run_count:=run_count+1; longest:=greatest(longest,run_count);
     select min(lower(s)),max(upper(s)) into first_start,last_end from unnest((fact->>'worked')::int4multirange) s;
     if prior_end is not null and (fact->>'carried')='{}' then
       gap:=least(gap,i*86400+first_start-prior_end);
     end if;
     prior_end:=i*86400+last_end;
   end loop;
   if r.period_from<last_day and (r.overtime_cap is not null or r.general_limits or r.annual_cap is not null) then
      preview:=private.attendance_period_facts(p_org,p_staff,r.period_from,last_day,false,true);
      -- An unknown 60-hour premium split does not invalidate a proven
      -- minimum of overtime. Never suppress a known breach for that reason.
      if preview->>'status'='ready' or (preview->>'reason'='prior_month' and missing=0) then
        incomplete:=preview->>'status'='held';
        checks:=private.attendance_limit_checks(r,p_staff,(preview->>'dailySeconds')::int+
           (preview->>'additionalWeeklySeconds')::int,(preview->>'holidaySeconds')::int);
      else incomplete:=true; end if;
   end if;
   if actual>r.target_seconds then alerts:=array_append(alerts,'actual'); end if;
   if actual+planned>r.target_seconds and planned>0 then alerts:=array_append(alerts,'forecast'); end if;
   if gap<r.minimum_rest then alerts:=array_append(alerts,'rest'); end if;
   if longest>r.maximum_run then alerts:=array_append(alerts,'run'); end if;
   if last_day=r.period_until and missing=0 and off_count<r.minimum_off then alerts:=array_append(alerts,'off'); end if;
   select coalesce(bool_or(value='true'::jsonb),false),incomplete or coalesce(bool_or(value='null'::jsonb),false)
   into over,incomplete from jsonb_each(checks);
   if over then alerts:=array_append(alerts,'cap'); end if;
   result:=result||jsonb_build_array(jsonb_build_object('start',r.period_from,'end',r.period_until,
     'target',r.target_seconds,'cap',r.overtime_cap,'actual',actual,'planned',planned,'off',off_count,'run',longest,
     'rest',gap,'missing',missing,'missingPlan',missing_plan,'alerts',alerts,
     'incomplete',incomplete or missing>0 or missing_plan>0));
 end loop;
 return result;
end $$;

create function public.read_attendance_work(p_org uuid,p_start date,p_end date,p_as_employee boolean,
 p_selected text default '',p_filter text default '',p_group text default '',p_page integer default 0)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 selected_id uuid:=nullif(p_selected,'')::uuid; detail boolean:=p_as_employee or selected_id is not null;
 result jsonb; actor public.organization_members; has_access boolean;
begin
 actor:=private.attendance_actor(p_org);
 if not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 62
    and p_page between 0 and 100000 and length(p_filter)<=100 and p_as_employee is not null,false) then
   raise exception 'invalid_range' using errcode='22023'; end if;
 if p_as_employee then
   select id into selected_id from public.staffs s where s.organization_id=p_org and s.user_id=auth.uid()
      and private.attendance_can(p_org,s.id,'own') and (selected_id is null or s.id=selected_id);
   has_access:=selected_id is not null;
 else
   has_access:=private.attendance_can(p_org,selected_id,'attendance')
      or private.attendance_can(p_org,selected_id,'internal_approve')
      or (selected_id is null and exists(select from public.staffs s where s.organization_id=p_org
        and (private.attendance_can(p_org,s.id,'attendance') or private.attendance_can(p_org,s.id,'internal_approve'))));
 end if;
 if has_access is not true then raise exception 'work_denied' using errcode='42501'; end if;
 with allowed as materialized (
    select s.id,s.name,s.sort_order,s.user_id=actor.user_id mine,
        p_as_employee or private.attendance_can(p_org,s.id,'attendance') can_work,
        not p_as_employee and private.attendance_can(p_org,s.id,'internal_approve') can_review,
        private.attendance_staff_scope(p_org,s.id,p_start) sc
    from public.staffs s where s.organization_id=p_org and s.deleted_at is null
       and (selected_id is null or s.id=selected_id)
 ), roster as materialized (
    select * from allowed where can_work or can_review
 ), filtered as materialized (
    select * from roster s where detail or ((p_group='' or s.sc->>'groupId'=p_group)
       and position(lower(btrim(p_filter)) in lower(s.name))>0)
 ), page as (
    select * from filtered order by sort_order,name,id limit 12 offset case when detail then 0 else p_page*12 end
 )
 select jsonb_build_object('enabled',private.attendance_enabled(p_org),'manualApproval',private.attendance_manual_approval(p_org),
    'canConfigure',not p_as_employee and private.attendance_can(p_org,null,'work_settings'),
    'count',(select count(*) from filtered),
    'groups',coalesce((select jsonb_agg(distinct jsonb_build_object('id',sc->'groupId','name',sc->'groupName'))
       from roster where can_work and sc->>'groupId' is not null),'[]'),
    'staff',coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'mine',coalesce(s.mine,false),
       'group',case when s.can_work then s.sc->'groupName' end,
       'manage',s.can_work and not p_as_employee,'review',s.can_review,'from',case when s.can_work then s.sc->'from' end,
       'until',case when s.can_work then s.sc->'until' end,
       'days',case when s.can_work then (select jsonb_agg(
          private.attendance_present_day(p_org,s.id,p_start+i,detail,p_as_employee) order by i)
          from generate_series(0,p_end-p_start-1) i) else '[]'::jsonb end,
       'limits',case when s.can_work and detail then private.attendance_limit_view(p_org,s.id,p_start,p_end,p_as_employee)
          else '[]'::jsonb end,
       'period',case when s.can_work and detail and not p_as_employee then
          private.attendance_close_view(p_org,s.id,p_start,p_end) end,
       'punch',case when p_as_employee then (select e.kind from private.attendance_work_events e
          where (e.organization_id,e.staff_id)=(p_org,s.id) and e.kind in ('clock-in','clock-out') and e.state='confirmed'
            and not exists(select from private.attendance_work_events n where n.prior_id=e.event_id)
          order by e.revision desc limit 1) end)
       order by s.sort_order,s.name,s.id),'[]'))
 into result from page s;
 if not private.is_session_active_at_write() then raise exception 'work_denied' using errcode='42501'; end if;
 return result;
end $$;


revoke all on function
 private.attendance_lock_resources(uuid,uuid,boolean),
 private.attendance_lock_period(uuid,uuid),
 private.attendance_work_audit(uuid,text,text,uuid,uuid),
 private.attendance_duration(int4multirange),
 private.attendance_rule_at(uuid,date,uuid),
 private.attendance_write_holidays(uuid,uuid,text,jsonb),
 private.attendance_planned(uuid,uuid,date),
 private.attendance_claim_state(uuid,uuid),
 private.attendance_can_claim(uuid,uuid,uuid),
 private.attendance_source_rows(uuid,uuid,date),
 private.attendance_live_events(uuid,uuid,date),
 private.attendance_previous_duty(uuid,uuid,date,boolean),
 private.attendance_transfer_pin(uuid,uuid,date),
 private.attendance_day_input(uuid,uuid,date,boolean),
 private.attendance_external_at(uuid,uuid,date,jsonb),
 private.attendance_day(uuid,uuid,date),
 private.attendance_employer_day(uuid,uuid,date),
 private.attendance_preceding_day(uuid,uuid,date),
 private.attendance_premium_month(date,jsonb),
 private.attendance_preceding_from(date,jsonb),
 private.attendance_period_preview(uuid,uuid,date,date),
 private.attendance_period_facts(uuid,uuid,date,date,boolean,boolean),
 private.attendance_office_totals(jsonb,jsonb),
 private.attendance_period_basis(uuid,uuid,date,date),
 private.attendance_internal_author(uuid,uuid,uuid),
 private.attendance_leave_lots(uuid,uuid,date),
 private.attendance_leave_charge(uuid,uuid,date,jsonb,uuid,text,integer,integer),
 private.attendance_settings_revision(uuid),
 private.attendance_present_day(uuid,uuid,date,boolean,boolean),
 private.attendance_limit_checks(private.attendance_v2_work_agreements,uuid,integer,integer),
 private.attendance_limit_view(uuid,uuid,date,date,boolean),
 private.attendance_close_view(uuid,uuid,date,date)
 from public,anon,authenticated,service_role,mcp_import;

do $$
declare f regprocedure;
begin
 foreach f in array array[
   'public.read_attendance_internal(uuid,date,date,uuid,boolean)'::regprocedure,
   'public.review_attendance_internal(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure,
   'public.record_attendance_event(uuid,uuid,date,uuid,text,boolean,jsonb)'::regprocedure,
   'public.close_attendance_period(uuid,uuid,date,date,text,uuid,text,text)'::regprocedure,
   'public.read_attendance_work_settings(uuid)'::regprocedure,
   'public.set_attendance_work_settings(uuid,uuid,text,jsonb)'::regprocedure,
   'public.read_attendance_work(uuid,date,date,boolean,text,text,text,integer)'::regprocedure
 ] loop
   execute format('revoke all on function %s from public,anon,authenticated,service_role,mcp_import',f);
   execute format('grant execute on function %s to authenticated',f);
 end loop;
end $$;


-- Lookup after a lost network response. A request id is not a capability.
-- Only the original actor with a still-valid right to the same target sees it.
create function public.read_attendance_work_receipts(p_org uuid,p_requests uuid[])
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
 perform private.attendance_actor(p_org);
 if not coalesce(cardinality(p_requests) between 1 and 100,false) then
   raise exception 'invalid_range' using errcode='22023'; end if;
 with candidates as (
   select e.request_id,e.event_id id from private.attendance_work_events e
     where (e.organization_id,e.actor_id)=(p_org,auth.uid()) and e.request_id=any(p_requests)
       and (private.attendance_can(p_org,e.staff_id,'attendance') or
         (private.attendance_can(p_org,e.staff_id,'own') and private.attendance_payee(p_org,e.staff_id,e.work_date,e.work_date+1)=auth.uid()))
   union all select h.request_id,h.review_id from private.attendance_internal_reviews h
     where (h.organization_id,h.actor_id)=(p_org,auth.uid()) and h.request_id=any(p_requests)
       and (private.attendance_can(p_org,h.staff_id,'internal_approve')
          or private.attendance_internal_author(p_org,h.staff_id,(h.original->>'recorded_by')::uuid))
   union all select v.request_id,v.id from private.attendance_work_claims v
     where (v.organization_id,v.actor_id)=(p_org,auth.uid()) and v.request_id=any(p_requests)
       and private.attendance_can_claim(p_org,v.staff_id,v.report_id)
   union all select c.request_id,c.close_id from private.attendance_period_closes c
     where (c.organization_id,c.actor_id)=(p_org,auth.uid()) and c.request_id=any(p_requests)
       and private.attendance_can(p_org,c.staff_id,'attendance')
   union all select request_id,rule_id from private.attendance_work_rules where (organization_id,actor_id)=(p_org,auth.uid())
      and request_id=any(p_requests) and private.attendance_can(p_org,null,'work_settings')
   union all select request_id,holiday_id from private.attendance_work_holidays where (organization_id,actor_id)=(p_org,auth.uid())
      and request_id=any(p_requests) and private.attendance_can(p_org,null,'work_settings')
   union all select request_id,limit_id from private.attendance_work_limits where (organization_id,actor_id)=(p_org,auth.uid())
      and request_id=any(p_requests) and private.attendance_can(p_org,null,'work_settings')
   union all select request_id,grant_id from private.attendance_work_leave_grants where (organization_id,actor_id)=(p_org,auth.uid())
      and request_id=any(p_requests) and private.attendance_can(p_org,null,'work_settings')
 )
 select coalesce(jsonb_agg(jsonb_build_object('request',request_id,'id',id)),'[]') into result from candidates;
 return result;
end $$;
revoke all on function public.read_attendance_work_receipts(uuid,uuid[]) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_work_receipts(uuid,uuid[]) to authenticated;

create function public.record_attendance_visit_claim(p_org uuid,p_staff uuid,p_day date,p_report uuid,
 p_request uuid,p_pin text,p_billed integer,p_burden integer,p_reason text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 existing private.attendance_work_claims; report public.reports; previous uuid; revision uuid;
 note text:=nullif(btrim(p_reason),''); grantor uuid:=auth.uid(); result_id uuid; provider uuid;
 request_hash text:=private.attendance_v2_month_close_hash(jsonb_build_array(p_staff,p_day,p_report,p_pin,p_billed,p_burden,note));
begin
 perform private.attendance_actor(p_org);
 if private.attendance_can_claim(p_org,p_staff,p_report) is not true then
   raise exception 'work_denied' using errcode='42501'; end if;
 if not coalesce(p_billed between 0 and 86400 and p_burden between 0 and 86400 and (p_burden>0)=(note is not null)
     and isfinite(p_day) and p_request is not null,false) then
    raise exception 'invalid_claim' using errcode='22023'; end if;
 -- A claim belongs to all providers of one report. Do not lock, modify or
 -- duplicate its clinical content. Each provider's close uses the same key.
 for provider in select a.staff_id from public.report_actual_staffs a where a.report_id=p_report order by a.staff_id loop
    perform private.attendance_lock_period(p_org,provider);
 end loop;
 if private.attendance_can_claim(p_org,p_staff,p_report) is not true then
   raise exception 'work_denied' using errcode='42501'; end if;
 select * into existing from private.attendance_work_claims
    where (organization_id,actor_id,request_id)=(p_org,grantor,p_request);
 if found then
   if existing.request_pin<>request_hash then raise exception 'request_changed' using errcode='CR409'; end if;
   return jsonb_build_object('status','already','id',existing.id);
 end if;
 if not private.attendance_enabled(p_org) then return '{"status":"held","reason":"stopped"}'::jsonb; end if;
 if (private.attendance_day_input(p_org,p_staff,p_day,false))->>'pin' is distinct from p_pin then
   return '{"status":"stale"}'::jsonb; end if;
 select * into report from public.reports r where r.id=p_report and r.deleted_at is null and r.status='approved'
   and exists(select from private.attendance_source_rows(p_org,p_staff,p_day) x
      where x.source_id=p_report and x.kind='visit' and x.state='approved');
 if not found then return '{"status":"stale"}'::jsonb; end if;
 select id into previous from private.attendance_work_claims c where c.organization_id=p_org and c.report_id=p_report
    and not exists(select from private.attendance_work_claims n where n.previous_id=c.id);
 select v.id into strict revision from public.record_versions v
   where (v.organization_id,v.resource_id,v.resource_type)=(p_org,p_report,'report') order by v.version_number desc limit 1;
 insert into private.attendance_work_claims(organization_id,staff_id,work_date,report_id,provision_revision,approval_revision,
   previous_id,actor_id,request_id,request_pin,billed_seconds,burden_id,burden_seconds,reason)
 values(p_org,p_staff,p_day,p_report,report.current_revision_id,revision,previous,grantor,p_request,request_hash,
   p_billed,case when p_burden>0 then gen_random_uuid() end,p_burden,note) returning id into result_id;
 perform private.attendance_work_audit(p_org,'attendance.claim.confirm','attendance_work_claim',result_id,p_request);
 return jsonb_build_object('status','applied','id',result_id);
end $$;
revoke all on function public.record_attendance_visit_claim(uuid,uuid,date,uuid,uuid,text,integer,integer,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.record_attendance_visit_claim(uuid,uuid,date,uuid,uuid,text,integer,integer,text)
 to authenticated;
