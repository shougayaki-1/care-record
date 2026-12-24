-- #291: independently authorized review workbench, including prior work
-- dates outside today's grant scope. No new approval operation is created.
-- Freeze bounded current grant-pair candidates, lock canonical employers
-- in stable order, then check the existing review grants at an exact date.
create function private.attendance_v2_pending_review_scope(p_org uuid,p_from date,p_until date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp(); today date:=(t at time zone 'Asia/Tokyo')::date;
  raw jsonb; scopes jsonb:='[]'::jsonb; item record; mode_pin bigint; proof jsonb;
begin
  if p_org is null or p_from is null or p_until is null or p_from>=p_until
    or p_from<date '1000-01-01' or p_until>least(today+1,date '9999-12-31')
    or not private.attendance_v2_manual_initial_session_at(t) then return null; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.employer_id,c.binding_version,c.work_date),'[]'::jsonb)
    into raw from (
      select distinct d.employer_id,d.binding_version,least(d.scope_until,a.scope_until,p_until)-1 as work_date
      from private.attendance_v2_privilege_events d
      join private.attendance_v2_privilege_events a on
        (a.organization_id,a.employer_id,a.binding_version,a.holder_actor_id,a.kind,a.relation)
        =(d.organization_id,d.employer_id,d.binding_version,d.holder_actor_id,'grant','other')
        and a.operation='attendance-approve'
      where (d.organization_id,d.holder_actor_id,d.kind,d.relation,d.operation)
        =(p_org,auth.uid(),'grant','other','attendance-view-detail')
        and (private.attendance_v2_privilege_current_event(d.version,t)).version=d.version
        and (private.attendance_v2_privilege_current_event(a.version,t)).version=a.version
        and greatest(d.scope_from,a.scope_from,p_from)<least(d.scope_until,a.scope_until,p_until)
      order by d.employer_id,d.binding_version,work_date limit 129) c;
  -- Bound authorization work without counting or exposing broader scopes.
  -- A very broad/ambiguous scope must be narrowed by date.
  if pg_catalog.jsonb_array_length(raw)>128 or pg_catalog.jsonb_array_length(raw)=0 then return null; end if;
  for item in select distinct s.employer_id from pg_catalog.jsonb_to_recordset(raw)
    as s(employer_id uuid,binding_version bigint,work_date date) order by s.employer_id loop
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=item.employer_id for share;
    if not found then return null; end if;
  end loop;
  select c.state_version into mode_pin from private.attendance_v2_office_controls c
    where c.organization_id=p_org and c.mode='formal' for share;
  if mode_pin is null or not private.attendance_v2_manual_revision_browser(p_org) then return null; end if;
  for item in select * from pg_catalog.jsonb_to_recordset(raw)
    as s(employer_id uuid,binding_version bigint,work_date date) loop
    proof:=private.attendance_v2_manual_review_grants(p_org,item.employer_id,item.binding_version,item.work_date,mode_pin);
    if proof is not null then scopes:=scopes||pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(item)); end if;
  end loop;
  if pg_catalog.jsonb_array_length(scopes)=0 or not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('scopes',scopes,'modeVersion',mode_pin);
end $$;

-- The root navigation receives only the latest authorized month, not
-- worker names, case existence, a count or a particular approval result.
create function public.read_attendance_v2_pending_review_entry(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare today date:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  scope jsonb; latest date;
begin
  scope:=private.attendance_v2_pending_review_scope(p_organization_id,date '1000-01-01',least(today+1,date '9999-12-31'));
  if scope is null then return null; end if;
  select max(s.work_date) into latest from pg_catalog.jsonb_to_recordset(scope->'scopes')
    as s(employer_id uuid,binding_version bigint,work_date date);
  if latest is null then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','month',pg_catalog.to_char(latest,'YYYY-MM'));
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

create function public.list_attendance_v2_pending_review_work_page(
  p_organization_id uuid,p_period_start date,p_work_date date default null,p_after_case_id uuid default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare today date:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  from_day date; until_day date; scope jsonb; k record;
  s private.attendance_v2_manual_initial_submissions%rowtype;
  base jsonb; revision jsonb; kind text; worker_label text;
  cursor_employer uuid; cursor_day date; last_admitted uuid; next_case uuid;
  admitted integer:=0; examined integer:=0; cases jsonb:='[]'::jsonb;
  mode_pin bigint;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-12-01'
    or extract(day from p_period_start)<>1 or p_period_start>today
    or (p_work_date is not null and (p_work_date<p_period_start or p_work_date>=p_period_start+interval '1 month' or p_work_date>today))
    then return null; end if;
  from_day:=coalesce(p_work_date,p_period_start);
  until_day:=least(coalesce(p_work_date+1,(p_period_start+interval '1 month')::date),today+1,date '9999-12-31');
  scope:=private.attendance_v2_pending_review_scope(p_organization_id,from_day,until_day);
  if scope is null then return null; end if;
  mode_pin:=(scope->>'modeVersion')::bigint;
  -- A cursor must still belong to this exact authorized date range and
  -- reviewed source. It remains a navigation reference, never permission.
  if p_after_case_id is not null then
    select x.* into s from private.attendance_v2_manual_initial_submissions x
      where (x.organization_id,x.receipt_id,x.mode_version)=(p_organization_id,p_after_case_id,mode_pin)
        and x.work_date>=from_day and x.work_date<until_day
        and exists(select 1 from pg_catalog.jsonb_to_recordset(scope->'scopes')
          as q(employer_id uuid,binding_version bigint,work_date date) where q.employer_id=x.employer_id
            and private.attendance_v2_manual_review_binding_matches(x,q.binding_version,pg_catalog.clock_timestamp()));
    if not found then return null; end if;
    base:=private.attendance_v2_manual_review_state(p_organization_id,p_after_case_id);
    if base->>'status' is distinct from 'ready' then return null; end if;
    cursor_employer:=s.employer_id; cursor_day:=s.work_date;
  end if;

  -- Only candidates in the frozen, employer-locked grant set are visited.
  -- Limit raw examination to 200 and expensive detail projections to 20
  -- authorized candidates (lookahead 21). Narrow to an exact day if the
  -- workspace is too broad; never disclose a raw unauthorized cursor.
  for k in select x.revision,x.receipt_id,x.employer_id,x.work_date
    from private.attendance_v2_manual_initial_submissions x
    where x.organization_id=p_organization_id and x.mode_version=mode_pin
      and x.work_date>=from_day and x.work_date<until_day
      and (p_after_case_id is null or x.employer_id>cursor_employer or
        (x.employer_id=cursor_employer and (x.work_date<cursor_day or
          (x.work_date=cursor_day and x.receipt_id>p_after_case_id))))
      and exists(select 1 from pg_catalog.jsonb_to_recordset(scope->'scopes')
        as q(employer_id uuid,binding_version bigint,work_date date) where q.employer_id=x.employer_id
          and private.attendance_v2_manual_review_binding_matches(x,q.binding_version,pg_catalog.clock_timestamp()))
      and (not exists(select 1 from private.attendance_v2_manual_initial_reviews r where r.source_revision=x.revision)
        or 'submit'=(select r.action from private.attendance_v2_manual_revision_events r
          where r.initial_revision=x.revision order by r.version desc limit 1))
    order by x.employer_id,x.work_date desc,x.receipt_id limit 201 loop
    examined:=examined+1;
    if examined>200 then return null; end if;
    base:=private.attendance_v2_manual_review_state(p_organization_id,k.receipt_id);
    if base->>'status' is distinct from 'ready' then continue; end if;
    admitted:=admitted+1;
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=k.receipt_id;
    kind:=null;
    if base->>'decisionState'='pending' then
      -- Same existing first-decision restriction: a sealed period cannot
      -- receive a new original decision through this workbench.
      if not exists(select 1 from private.attendance_v2_close_heads h
        join private.attendance_v2_manual_initial_submissions x on x.revision=k.revision
        where h.organization_id=p_organization_id and h.staff_id in(x.worker_id,x.legacy_staff_id)
          and h.close_kind='attendance' and h.period_start<=x.work_date and h.period_end_exclusive>x.work_date
          and h.last_sealed_result_version is not null) then kind:='initial'; end if;
    else
      revision:=private.attendance_v2_manual_revision_state(p_organization_id,null,k.receipt_id,false);
      if revision->>'status'='ready' and revision->>'state'='pending' and revision->'canReview'='true'::jsonb
        then kind:='correction'; end if;
    end if;
    if kind is null then continue; end if;
    worker_label:=base->>'workerLabel';
    if worker_label is null or worker_label<>pg_catalog.btrim(worker_label)
      or char_length(worker_label) not between 1 and 120 or worker_label ~ '[[:cntrl:]]' then return null; end if;
    cases:=cases||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'caseId',k.receipt_id,'workDate',k.work_date,'workerLabel',worker_label,'kind',kind));
  end loop;
  if not private.attendance_v2_manual_revision_browser(p_organization_id)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',cases,'nextCaseId',next_case);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_pending_review_scope(uuid,date,date),
  public.read_attendance_v2_pending_review_entry(uuid),
  public.list_attendance_v2_pending_review_work_page(uuid,date,date,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_pending_review_entry(uuid),
  public.list_attendance_v2_pending_review_work_page(uuid,date,date,uuid) to authenticated;
