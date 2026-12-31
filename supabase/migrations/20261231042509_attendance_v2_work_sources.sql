-- #288. Reuse the visit-duty submission, independent review, correction and
-- #455 freshness checks. An internal record is evidence, never an approval.
-- No trigger on the V1 write path and no copy of the source rows.
create function private.attendance_v2_internal_day(p_org uuid,p_legacy uuid,p_day date,p_at timestamptz)
returns jsonb language sql stable strict security invoker set search_path='' as $$
 with bounds as (
   select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi
 ), items as materialized (
   select r.id,r.start_at,r.end_at,r.work_hours,r.status,r.created_at,r.updated_at,r.recorded_by,
     extract(epoch from r.start_at-b.lo) s,extract(epoch from r.end_at-b.lo) e
   from public.internal_work_records r cross join bounds b
   where r.organization_id=p_org and r.staff_id=p_legacy and r.deleted_at is null
     and ((r.start_at<b.hi and r.end_at>b.lo) or
          (r.start_at>=b.lo and r.start_at<b.hi and r.end_at<=r.start_at))
   order by r.start_at,r.end_at,r.id limit 65
 )
 select case when count(*)=0 then '{}'::jsonb
   when count(*)>64 or not bool_and(status in ('pending','approved') and created_at<=p_at and updated_at<=p_at
     and s>=0 and s<e and e<=86400 and s=trunc(s) and e=trunc(e) and work_hours between 0.01 and 24)
   then null
   else jsonb_build_object(
    'version',private.attendance_v2_month_close_hash(jsonb_agg(jsonb_build_array(id,recorded_by,
      extract(epoch from created_at),extract(epoch from updated_at),status,s,e,work_hours) order by id)),
    'intervals',jsonb_agg(jsonb_build_object('startSecond',s::integer,'endSecond',e::integer,
      'declaredSeconds',(work_hours*3600)::integer) order by start_at,end_at,id)) end
 from items
$$;

-- Apply the internal version AFTER any verified equivalent service revision.
-- A change to an internal record must never inherit an equivalence for a visit.
alter function private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz)
 rename to attendance_v2_service_meta;
create function private.attendance_v2_visit_duty_native_meta(p_org uuid,p_legacy uuid,p_day date,p_at timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare m jsonb; i jsonb;
begin
 m:=private.attendance_v2_service_meta(p_org,p_legacy,p_day,p_at);
 i:=private.attendance_v2_internal_day(p_org,p_legacy,p_day,p_at);
 if m is null or i is null then return null; end if;
 if not (i ? 'version') then return m; end if;
 return jsonb_set(m,'{fingerprint}',to_jsonb(private.attendance_v2_month_close_hash(
   jsonb_build_array('internal-v1',m->'fingerprint',i->'version'))));
end$$;

alter function private.attendance_v2_visit_duty_source_snapshot(jsonb,date,timestamptz)
 rename to attendance_v2_service_snapshot;
create function private.attendance_v2_visit_duty_source_snapshot(p_auth jsonb,p_day date,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare org uuid:=(p_auth->>'organization')::uuid; legacy uuid:=(p_auth#>>'{scope,legacyStaff}')::uuid;
 s jsonb; i jsonb; access_scope text;
begin
 i:=private.attendance_v2_internal_day(org,legacy,p_day,p_at);
 s:=private.attendance_v2_service_snapshot(p_auth,p_day,p_at);
 if s is null or i is null or i is distinct from private.attendance_v2_internal_day(org,legacy,p_day,p_at)
   then return null; end if;
 if not (i ? 'version') then return s; end if;
 -- Preserve both the V2 grant (caller) and the native internalWork.view
 -- permission. No label, actor, raw ID or inaccessible row digest in UI.
 access_scope:=private.get_member_internal_work_scope(org,auth.uid(),'view');
 if (access_scope='all' or (access_scope='assigned' and
   legacy=private.get_actor_staff_id(org,auth.uid()))) is not true then
   return jsonb_build_object('status','partial','intervals',s->'intervals',
     'revisionPin',private.attendance_v2_month_close_hash(jsonb_build_array('unavailable',org,legacy,p_day,s->'intervals')));
 end if;
 return s||jsonb_build_object('internal',i->'intervals');
end$$;

alter function private.attendance_v2_visit_duty_eligible(jsonb,jsonb)
 rename to attendance_v2_service_eligible;
create function private.attendance_v2_visit_duty_eligible(p_payload jsonb,p_source jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare work int4multirange; span int4range; x jsonb;
begin
 if private.attendance_v2_service_eligible(p_payload,p_source) is not true then return false;end if;
 if not (p_source ? 'internal') then return true;end if;
 if p_payload->>'kind'<>'work' or jsonb_typeof(p_source->'internal')<>'array'
    or jsonb_array_length(p_source->'internal') not between 1 and 64 then return false;end if;
 select range_agg(int4range((v->>'startSecond')::int,(v->>'endSecond')::int,'[)')) into work
 from jsonb_array_elements(p_payload->'intervals') v where v->>'kind'='work';
 for x in select value from jsonb_array_elements(p_source->'internal') loop
   span:=int4range((x->>'startSecond')::int,(x->>'endSecond')::int,'[)');
   -- For a quantity discrepancy only an explicit breakdown of actual
   -- work and breaks matching the reported amount can clear the hold.
   if (select coalesce(sum(upper(r)-lower(r)),0) from unnest(work * int4multirange(span)) r)
      is distinct from (x->>'declaredSeconds')::int then return false;end if;
 end loop;
 return true;
exception when data_exception then return false;
end$$;

-- #220: a separate protected non-work ticket must also fail closed if
-- subsequent internal evidence is found. No inferred non-work days.
alter function private.attendance_v2_nonwork_pin(private.attendance_v2_nonwork_cases)
 rename to attendance_v2_nonwork_document_pin;
create function private.attendance_v2_nonwork_pin(c private.attendance_v2_nonwork_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 if private.attendance_v2_internal_day(c.organization_id,c.legacy_staff_id,c.work_date,clock_timestamp())
   is distinct from '{}'::jsonb then return null; end if;
 return private.attendance_v2_nonwork_document_pin(c);
end$$;
revoke all on function private.attendance_v2_internal_day(uuid,uuid,date,timestamptz),
 private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz),
 private.attendance_v2_visit_duty_source_snapshot(jsonb,date,timestamptz),
 private.attendance_v2_visit_duty_eligible(jsonb,jsonb),
 private.attendance_v2_nonwork_pin(private.attendance_v2_nonwork_cases)
 from public,anon,authenticated,service_role,mcp_import;

-- The job and authorized limit calculator consume the employer's actual
-- once. No cross-office evidence, wages or allocation returned to a browser.
-- p_refresh is reserved for the scoped reconciliation job.
create function private.attendance_v2_employer_day(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,
 p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_refresh boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d jsonb; src jsonb; v bigint; elapsed int; spans int8multirange; local_seconds int; n int;
 stamp timestamptz:=clock_timestamp();
begin
 if p_day is null or p_day >= (stamp at time zone 'Asia/Tokyo')::date
   or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls
   where (organization_id,mode,state_version)=(p_org,'formal',p_mode) for share;
 if not found then return null;end if;
 select count(*) into n from private.attendance_v2_identity_live_revisions(p_employer,p_worker,stamp) x
 where x.kind='assignment' and x.staff_id=p_worker and x.effective_from<=p_day
   and (x.effective_until is null or x.effective_until>p_day);
 if n=1 then
   d:=private.attendance_v2_approved_actual_day_snapshot(p_org,p_employer,p_office,p_worker,
     p_assignment,p_employment,p_day,p_mode,clock_timestamp());
   if d->>'status' is distinct from 'confirmed' or d->>'sourcePin' is null
    or d is distinct from private.attendance_v2_approved_actual_day_snapshot(p_org,p_employer,p_office,p_worker,
      p_assignment,p_employment,p_day,p_mode,clock_timestamp()) then return null;end if;
   return jsonb_build_object('workedSeconds',d->'workedSeconds','localSeconds',d->'workedSeconds',
     'pin',d->'sourcePin','allocationPending',false,'multiple',false);
 end if;
 if n<2 then return null;end if;
 src:=private.attendance_v2_multi_office_sources(p_org,p_employer,p_worker,p_day);
 if src is null or jsonb_array_length(src)<>n then return null; end if;
 select (x#>>'{actual,workedSeconds}')::int into strict local_seconds from jsonb_array_elements(src) x
 where (x->>'organization',x->>'office',x->>'mode',x#>>'{actual,assignmentVersion}',x#>>'{actual,employmentVersion}')
  =(p_org::text,p_office::text,p_mode::text,p_assignment::text,p_employment::text);
 select version into v from private.attendance_v2_multi_office_days
 where (organization_id,employer_id,worker_id,work_date)=(p_org,p_employer,p_worker,p_day)
 order by version desc limit 1;
 if p_refresh then
   v:=private.attendance_v2_refresh_multi_office_day(p_org,p_employer,p_worker,p_day,v,src);
 end if;
 elapsed:=private.attendance_v2_current_multi_office_seconds(p_org,p_employer,p_worker,p_day,v);
 if elapsed is null or src is distinct from private.attendance_v2_multi_office_sources(p_org,p_employer,p_worker,p_day)
   then return null;end if;
 select range_agg(int8range((i->>'startSecond')::bigint,(i->>'endSecond')::bigint,'[)')) into spans
 from jsonb_array_elements(src) r cross join lateral jsonb_array_elements(r#>'{actual,intervals}') i where i->>'kind'='work';
 return jsonb_build_object('workedSeconds',elapsed,'localSeconds',local_seconds,'version',v,
   'pin',private.attendance_v2_month_close_hash(jsonb_build_array(v,src)),'multiple',true,
   'allocationPending',(select sum((x#>>'{actual,workedSeconds}')::int)>elapsed from jsonb_array_elements(src) x),
   'spans',spans::text);
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_employer_day(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,boolean)
 from public,anon,authenticated,service_role,mcp_import;
