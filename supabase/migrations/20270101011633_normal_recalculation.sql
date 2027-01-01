-- #455 / #282. Reuse the immutable dependency and result ledgers. A local
-- staff ID is enough to remember work before any employer/terms are known.
-- This is a scheduling key, never a payee or evidence of eligibility.
alter table private.attendance_v2_recalc_targets
  alter column employer_id drop not null,
  add constraint attendance_local_target check (employer_id is not null or
    (office_id=organization_id and case_id is null and
      ((period_kind='day' and effect='time' and period_until=period_start+1
        and window_start=period_start and window_until=period_until)
       or (period_kind='payroll-period' and effect='payroll'
        and window_start=period_start-38 and window_until=period_until))));
create index attendance_local_targets
  on private.attendance_v2_recalc_targets(organization_id,worker_id,effect,period_start,period_until)
  where employer_id is null;

-- Never infer employer_id from an account or drop a source that predates
-- enrolment. Keep every legacy receipt's original shape enforced.
alter table private.attendance_v2_dependency_receipts
  add column local_tx xid8,
  drop constraint attendance_v2_dependency_receipts_check1,
  add constraint attendance_dependency_scope check (
    case when local_tx is null then
      (effect='mode' and employer_id is null and office_id is null and worker_id is null)
      or (effect<>'mode' and employer_id is not null and (worker_id is not null
        or (source_kind='office-source' and office_id is not null)))
    else
      employer_id is null and office_id is not null and office_id=organization_id
      and source_key ~ '^local:[0-9a-f]{64}$'
      and (source_kind='office-source' or (worker_id is not null and source_kind in
        ('actual','schedule','identity-employment','identity-assignment','identity-payroll','payroll-source','payroll-rate')))
    end);
create unique index attendance_receipts_recovery on private.attendance_v2_dependency_receipts(local_tx,source_key)
  where local_tx is not null;

-- Daily reconciliation only reads committed local receipts, never all staff
-- or source history. A long transaction can delay the safe upper bound but
-- cannot create a gap. An interrupted batch resumes from the exact last key.
create table private.attendance_recalc_recovery (
  singleton boolean primary key default true check(singleton),
  cycle date not null,
  after_tx xid8 not null,
  after_key text not null,
  until_tx xid8
);
alter table private.attendance_recalc_recovery enable row level security;
alter table private.attendance_recalc_recovery force row level security;
revoke all on private.attendance_recalc_recovery
  from public,anon,authenticated,service_role,mcp_import;

create function private.recalc_target(p_org uuid,p_staff uuid,p_start date,p_end date,p_effect text)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare id uuid;
begin
  if p_org is null or p_staff is null or p_start is null or p_end is null
    or p_start<date '1000-01-01' or p_end>date '9999-12-01' or p_start>=p_end
    or p_effect not in ('time','payroll')
    or (p_effect='payroll' and (p_start<date '1000-02-08' or p_end-p_start>62))
  then return null; end if;
  select t.target_id into id from private.attendance_v2_recalc_targets t
    where t.employer_id is null and
      (t.organization_id,t.worker_id,t.effect,t.period_start,t.period_until)=(p_org,p_staff,p_effect,p_start,p_end);
  if id is null then
    insert into private.attendance_v2_recalc_targets
      (organization_id,office_id,worker_id,period_kind,period_start,period_until,window_start,window_until,effect)
    values(p_org,p_org,p_staff,case p_effect when 'time' then 'day' else 'payroll-period' end,
      p_start,p_end,case p_effect when 'time' then p_start else p_start-38 end,p_end,p_effect)
    on conflict do nothing returning target_id into id;
    if id is null then
      select t.target_id into strict id from private.attendance_v2_recalc_targets t
       where t.employer_id is null and
        (t.organization_id,t.worker_id,t.effect,t.period_start,t.period_until)=(p_org,p_staff,p_effect,p_start,p_end);
    end if;
  end if;
  return id;
end $$;

-- A changed generation invalidates an in-flight computation. A duplicate
-- delivery in the recovery scan does not disturb retries, holds or results.
create function private.recalc_mark(p_id uuid,p_recover xid8 default null)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_id is null then return; end if;
  -- Skip covered rows before the UPSERT: ON CONFLICT ... WHERE false
  -- would otherwise retain a row lock during the rest of the sweep.
  if p_recover is not null and exists(
    select from private.attendance_recalc_progress where target_id=p_id
      and (state='queued' or pg_visible_in_snapshot(p_recover,checked_snapshot))
  ) then return; end if;
  insert into private.attendance_recalc_progress as prev(target_id) values(p_id)
  on conflict(target_id) do update set
    generation=excluded.generation,state='queued',attempts=0,reason=null,worked_seconds=null,input_pin=null,
    contract_pins=null,contract_reasons=null,
    pending_since=case when prev.due_at is null then excluded.pending_since else prev.pending_since end,
    due_at=least(prev.due_at,excluded.due_at)
  where p_recover is null or (prev.state<>'queued' and
    pg_visible_in_snapshot(p_recover,prev.checked_snapshot) is not true);
end $$;

-- Payroll uses only the real contract window. Contract-free days still have
-- their own attendance target; new terms rediscover these exact dates.
create function private.recalc_enrol_payroll(p_org uuid,p_staff uuid,p_day date)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare b record; id uuid;
begin
  for b in select distinct period_start,period_end from private.payroll_bounds(p_org,p_staff,p_day)
  loop
    id:=private.recalc_target(p_org,p_staff,b.period_start,b.period_end,'payroll');
    if id is not null then
      insert into private.attendance_recalc_progress(target_id) values(id) on conflict do nothing;
    end if;
  end loop;
end $$;

-- Start from the issuing office's roster row. Both assignment and actual
-- employment must be live on the source day. A receiving office may start
-- *later* in that worker's week or premium month. Never follow user IDs.
create index attendance_recalc_assignment_subject on private.attendance_v2_identity_revisions
  (organization_id,legacy_staff_id,effective_from) where kind='assignment';
create index attendance_recalc_overnight_subject on private.attendance_work_events
  (organization_id,staff_id,work_date) where cross_midnight and state in ('confirmed','pending');
create view private.recalc_work_links with (security_invoker=true) as
  select a.organization_id,a.legacy_staff_id,a.employer_id,a.staff_id,
    greatest(a.effective_from,e.effective_from) lo,
    least(a.effective_until,e.effective_until,'infinity'::date) hi
  from private.attendance_v2_identity_revisions a
  join private.attendance_v2_identity_revisions e on (e.employer_id,e.staff_id,e.entity_id)
    =(a.employer_id,a.staff_id,a.employment_contract_id)
  where a.kind='assignment' and e.kind='employment' and a.state='approved' and e.state='approved'
    and a.approved_at<=statement_timestamp() and e.approved_at<=statement_timestamp()
    and not exists(select from private.attendance_v2_identity_revisions n
      where n.replaces_version in (a.version,e.version) and n.approved_at<=statement_timestamp())
    and greatest(a.effective_from,e.effective_from)<least(a.effective_until,e.effective_until,'infinity'::date);
revoke all on private.recalc_work_links from public,anon,authenticated,service_role,mcp_import;

-- Only live transfer declarations depend on another office's midnight
-- proof. A pending declaration may not yet have a pin: a later approval
-- still has to reach it. No times or provenance leave this private view.
create view private.recalc_transferred_duties with (security_invoker=true) as
  select b.organization_id,b.legacy_staff_id,b.employer_id,b.staff_id,e.work_date
  from private.recalc_work_links b join private.attendance_work_events e
    on (e.organization_id,e.staff_id)=(b.organization_id,b.legacy_staff_id)
  where e.cross_midnight and e.state in ('confirmed','pending') and e.work_date>=b.lo and e.work_date<b.hi
    and not exists(select from private.attendance_work_events n where n.prior_id=e.event_id);
revoke all on private.recalc_transferred_duties from public,anon,authenticated,service_role,mcp_import;

-- Only jobs already requested at the destination. The supplied change must
-- precede the last active day there and touch a possible premium dependency.
create function private.recalc_linked_targets(p_employer uuid,p_worker uuid,p_from date,p_until date)
returns table(target_id uuid,organization_id uuid,staff_id uuid,starts date,ends date)
language sql stable security invoker set search_path='' as $$
  select distinct t.target_id,t.organization_id,t.worker_id,t.period_start,t.period_until
  from private.recalc_work_links b join private.attendance_v2_recalc_targets t
    on (t.organization_id,t.worker_id)=(b.organization_id,b.legacy_staff_id)
  where (b.employer_id,b.staff_id)=(p_employer,p_worker)
    and t.employer_id is null and t.effect='payroll'
    and b.lo<t.period_until and b.hi>t.period_start
    and greatest(p_from,t.window_start)<least(p_until,t.period_until,b.hi)
    and (p_until>greatest(t.period_start,b.lo) or p_until>coalesce(private.attendance_preceding_from(
      greatest(t.period_start,b.lo),private.attendance_rule_at(t.organization_id,greatest(t.period_start,b.lo),t.worker_id)),
      t.window_start))
$$;

-- Only the affected staff/days plus registered dependent payroll windows.
-- Never enqueue unobserved years when a setting has an open-ended interval.
create function private.recalc_deliver(r private.attendance_v2_dependency_receipts,p_recovery boolean)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare
  target record;
  d date;
  seen xid8:=case when p_recovery then r.local_tx end;
begin
  if r.local_tx is null then return; end if;
  if r.source_kind='identity-payroll' then
    perform private.recalc_mark(t.target_id,seen)
      from private.attendance_v2_recalc_targets t
      where t.employer_id is null and t.effect='payroll' and
        (t.organization_id,t.worker_id,t.period_start,t.period_until)=
        (r.organization_id,r.worker_id,r.effective_from,r.effective_until);
    return;
  end if;
  if r.source_kind='actual' then
    d:=r.effective_from;
    while d<r.effective_until loop
      perform private.recalc_mark(private.recalc_target(r.organization_id,r.worker_id,d,d+1,'time'),seen);
      d:=d+1;
    end loop;
  end if;
  for target in
    select t.target_id,t.period_start,t.effect
    from private.attendance_v2_recalc_targets t
    where t.employer_id is null and t.organization_id=r.organization_id
      and (r.worker_id is null or t.worker_id=r.worker_id)
      and t.period_until>r.effective_from
      and (case when r.effect='payroll' or r.source_kind='identity-assignment'
        then t.period_start else t.window_start end)<r.effective_until
      and (t.effect='payroll' or r.source_kind not in ('actual','payroll-source','payroll-rate'))
    order by t.target_id
  loop
    perform private.recalc_mark(target.target_id,seen);
  end loop;
  -- Employee-day displays stay local. Canonical identity changes relay
  -- their own prior and current scopes, even when a link is withdrawn.
  if r.effect='time' and r.source_kind<>'identity-assignment' then
    for target in
      select distinct dest.target_id from private.recalc_work_links a
      cross join lateral private.recalc_linked_targets(a.employer_id,a.staff_id,
        greatest(r.effective_from,a.lo),least(r.effective_until,a.hi)) dest
      where a.organization_id=r.organization_id and (r.worker_id is null or a.legacy_staff_id=r.worker_id)
        and a.lo<r.effective_until and a.hi>r.effective_from
        and (dest.organization_id<>r.organization_id or dest.staff_id<>r.worker_id)
      order by 1
    loop
      perform private.recalc_mark(target.target_id,seen);
    end loop;
  end if;
  if r.source_kind='payroll-rate' then
    -- Each contractual closing cycle covers a prefix or suffix of a month.
    -- Check both edges of the set of registered days, across all contracts.
    for target in
      select min(period_start) lo,max(period_start) hi from private.attendance_v2_recalc_targets
      where employer_id is null and organization_id=r.organization_id and worker_id=r.worker_id
        and effect='time' and period_start>=r.effective_from and period_start<r.effective_until
      group by date_trunc('month',period_start::timestamp)
    loop
      perform private.recalc_enrol_payroll(r.organization_id,r.worker_id,target.lo);
      if target.lo<>target.hi then
        perform private.recalc_enrol_payroll(r.organization_id,r.worker_id,target.hi);
      end if;
    end loop;
  elsif r.source_kind='payroll-source' then
    perform private.recalc_enrol_payroll(r.organization_id,r.worker_id,r.effective_from);
    perform private.recalc_enrol_payroll(r.organization_id,r.worker_id,r.effective_until-1);
  end if;
end $$;

create function private.recalc_dispatch()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform private.recalc_deliver(new,false);
  return new;
end $$;
create trigger attendance_dispatch after insert on private.attendance_v2_dependency_receipts
  for each row when (new.local_tx is not null) execute function private.recalc_dispatch();

-- Collapse repeated touches of one interval by one statement. Source IDs,
-- names, medical data and amounts are never copied to the dispatch stream.
create function private.recalc_capture(p_kind text,p_org uuid,p_staff uuid,p_from date,p_until date)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare tx xid8;
begin
  if p_org is null or (p_kind<>'office-source' and p_staff is null)
    or p_from is null or p_until is null or p_from>=p_until then return; end if;
  tx:=pg_current_xact_id();
  insert into private.attendance_v2_dependency_receipts
    (source_kind,source_key,organization_id,office_id,worker_id,effective_from,effective_until,effect,local_tx)
  values(p_kind,'local:'||private.attendance_v2_month_close_hash(jsonb_build_array(
      tx::text,statement_timestamp(),p_kind,p_org,p_staff,p_from,p_until)),p_org,p_org,p_staff,p_from,p_until,
    case when p_kind in ('payroll-source','payroll-rate','identity-payroll') then 'payroll' else 'time' end,tx)
  on conflict(source_kind,source_key) do nothing;
end $$;

-- Only an actual extension of the preceding shift binds the following
-- day to that shift. An independent 00:00 start has no such dependency.
create function private.recalc_following_duty(p_org uuid,p_staff uuid,p_day date,p_from date default null)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare link record;
begin
  if p_day is null or (p_from is null and not isfinite(p_day)) then return; end if;
  if isfinite(p_day) and exists(select from private.attendance_live_events(p_org,p_staff,p_day)
      where state='confirmed' and continuity_pin is not null and not cross_midnight) then
    perform private.recalc_capture('schedule',p_org,p_staff,p_day,p_day+1);
  end if;
  -- The receiving assignment can start at midnight. Intersect the old
  -- assignment with the previous day, never with the new calendar day.
  for link in
    select distinct d.organization_id,d.legacy_staff_id,d.work_date
    from private.recalc_work_links a join private.recalc_transferred_duties d using(employer_id,staff_id)
    where a.organization_id=p_org and a.legacy_staff_id=p_staff and d.organization_id<>p_org
      and d.work_date>greatest(a.lo,coalesce(p_from,p_day-1)) and d.work_date<=least(a.hi,p_day)
    order by 1,2,3
  loop
    perform private.recalc_capture('identity-assignment',link.organization_id,link.legacy_staff_id,
      link.work_date,link.work_date+1);
  end loop;
end $$;

-- Preserve the affected roster key separately from the worker ID. Replacing
-- an assignment may *remove* the very link which conveyed the dependency.
-- Record exact destination periods while the changed identity is known.
create function private.recalc_identity_change()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  person uuid:=new.staff_id;
  employer uuid:=new.employer_id;
  contract uuid;
  source_org uuid;
  source_staff uuid;
  revision private.attendance_v2_identity_revisions;
  prior private.attendance_v2_identity_revisions;
  affected daterange;
  changes datemultirange;
  previous_scope datemultirange:='{}'::datemultirange;
  link record;
begin
  if tg_table_name='attendance_v2_identity_incidents' then
    select datemultirange(daterange(impact_from,impact_until)) into strict changes
      from private.attendance_v2_identity_incidents where version=new.version;
  else
    select * into strict revision from private.attendance_v2_identity_revisions where version=new.version;
    changes:=datemultirange(daterange(revision.effective_from,revision.effective_until));
    if revision.replaces_version is not null then
      select * into strict prior from private.attendance_v2_identity_revisions where version=revision.replaces_version;
      if prior.state='approved' then
        previous_scope:=datemultirange(daterange(prior.effective_from,prior.effective_until));
      end if;
    end if;
    if revision.state<>'approved' then changes:='{}'::datemultirange; end if;
    if revision.kind='assignment' then
      -- The assignment revision itself is part of the daily proof.
      changes:=changes+previous_scope;
      source_org:=revision.organization_id;
      source_staff:=revision.legacy_staff_id;
      perform private.attendance_lock_period(source_org,source_staff);
      -- First assignment replaces the default, unbounded local roster.
      if not exists(select from private.attendance_v2_identity_revisions a
        where a.kind='assignment' and (a.organization_id,a.legacy_staff_id)=(source_org,source_staff)
          and a.version<revision.version) then
        perform private.recalc_capture('identity-assignment',source_org,source_staff,'-infinity','infinity');
      else
        for affected in select unnest(changes) loop
          perform private.recalc_capture('identity-assignment',source_org,source_staff,
            lower(affected),coalesce(upper(affected),'infinity'));
          perform private.recalc_following_duty(source_org,source_staff,upper(affected));
        end loop;
      end if;
    else
      -- Employment bounds only determine eligibility. A shifted start
      -- cannot affect an unchanged day of the same assignment.
      changes:=(previous_scope-changes)+(changes-previous_scope);
      contract:=revision.entity_id;
    end if;
  end if;
  -- A corrected canonical identity can remove the old link. Use the
  -- preserved worker key even if no longer present in recalc_work_links.
  -- The employer/staff proof covers both dates but affects no unrelated day.
  for link in
    select distinct d.organization_id,d.legacy_staff_id,d.work_date
    from private.recalc_transferred_duties d where d.employer_id=employer
      and (person is null or d.staff_id=person) and d.organization_id is distinct from source_org
      and (changes @> (d.work_date-1) or (revision.kind in ('employer','staff') and changes @> d.work_date))
    order by 1,2,3
  loop
    perform private.attendance_lock_period(link.organization_id,link.legacy_staff_id);
    perform private.recalc_capture('identity-employment',link.organization_id,link.legacy_staff_id,
      link.work_date,link.work_date+1);
  end loop;
  if revision.kind in ('employer','staff') then return null; end if;
  for affected in select unnest(changes) loop
    if source_org is null then
      -- Employment or incident can be narrowed, restored or withdrawn.
      -- The new employment interval alone would omit the former part.
      for link in
        select distinct a.organization_id,a.legacy_staff_id,
          greatest(a.effective_from,lower(affected)) lo,least(a.effective_until,upper(affected),'infinity'::date) hi
        from private.attendance_v2_identity_live_revisions(employer,person,statement_timestamp()) a
        where a.kind='assignment' and (contract is null or a.employment_contract_id=contract)
          and daterange(a.effective_from,a.effective_until) && affected order by 1,2,3,4
      loop
        perform private.attendance_lock_period(link.organization_id,link.legacy_staff_id);
        perform private.recalc_capture('identity-assignment',link.organization_id,link.legacy_staff_id,link.lo,link.hi);
        perform private.recalc_following_duty(link.organization_id,link.legacy_staff_id,link.hi);
      end loop;
    end if;
    for link in
      select t.* from private.recalc_linked_targets(employer,person,lower(affected),coalesce(upper(affected),'infinity')) t
      where (t.organization_id,t.staff_id) is distinct from (source_org,source_staff)
        or t.starts>=upper(affected)
      order by t.target_id
    loop
      perform private.recalc_capture('identity-payroll',link.organization_id,link.staff_id,link.starts,link.ends);
    end loop;
  end loop;
  return null;
end $$;
create trigger attendance_assignment_revised after insert on private.attendance_v2_identity_revisions
  for each row when (new.kind in ('assignment','employment','employer','staff')) execute function private.recalc_identity_change();
create trigger attendance_incident_revised after insert on private.attendance_v2_identity_incidents
  for each row execute function private.recalc_identity_change();

-- Preserve exact JST boundaries. Raw writes take only the same short staff
-- lock as finalization, never the scheduler lock or a payroll calculation.
create function private.recalc_interval(p_org uuid,p_staff uuid,p_start timestamptz,
  p_end timestamptz,p_fallback date,p_kind text default 'actual')
returns void language plpgsql volatile security invoker set search_path='' as $$
declare lo date; hi date;
begin
  if p_org is null or p_staff is null then return; end if;
  lo:=case when isfinite(p_start) then (p_start at time zone 'Asia/Tokyo')::date else p_fallback end;
  if lo is null or lo not between date '1000-01-01' and date '9999-11-30' then return; end if;
  hi:=case when isfinite(p_end) and p_end>p_start then
    least(((p_end-interval '1 microsecond') at time zone 'Asia/Tokyo')::date,date '9999-11-30')+1
    else lo+1 end;
  perform private.attendance_lock_period(p_org,p_staff);
  -- A malformed, multi-year interval must not generate an unbounded number
  -- of days on the writer. Invalidate registered coverage and both edges.
  if p_kind='actual' and hi-lo>62 then
    perform private.recalc_capture('actual',p_org,p_staff,lo,lo+1);
    perform private.recalc_capture('actual',p_org,p_staff,hi-1,hi);
    p_kind:='schedule';
  end if;
  perform private.recalc_capture(p_kind,p_org,p_staff,lo,hi);
  if p_kind='actual' and p_end=hi::timestamp at time zone 'Asia/Tokyo' then
    perform private.recalc_following_duty(p_org,p_staff,hi);
  end if;
end $$;

create function private.recalc_internal_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare item record;
begin
  for item in
    select distinct * from (values
      (old.organization_id,old.staff_id,old.start_at,old.end_at),
      (new.organization_id,new.staff_id,new.start_at,new.end_at)
    ) as i(org,staff,starts,ends) where i.staff is not null order by 1,2,3,4
  loop
    perform private.recalc_interval(item.org,item.staff,item.starts,item.ends,null);
  end loop;
  return null;
end $$;
create trigger attendance_internal_changed after insert or update or delete on public.internal_work_records
  for each row execute function private.recalc_internal_change();

-- Assignment and report rows can be replaced in either order. Capture
-- both old and new scopes, without falling back to helper_id or a name.
create function private.recalc_provider_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare item record;
begin
  for item in
    select distinct c.organization_id org,i.staff_id staff,r.start_at,r.end_at,r.service_date
    from (values(old.report_id,old.staff_id),(new.report_id,new.staff_id)) i(report_id,staff_id)
    join public.reports r on r.id=i.report_id join public.clients c on c.id=r.client_id
    where r.status<>'draft' order by 1,2,3,4
  loop
    perform private.recalc_interval(item.org,item.staff,item.start_at,item.end_at,item.service_date);
  end loop;
  return null;
end $$;
create function private.recalc_visit_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare item record;
begin
  for item in
    select distinct c.organization_id org,a.staff_id staff,i.start_at,i.end_at,i.service_date
    from (values(old.id,old.client_id,old.start_at,old.end_at,old.service_date,old.status),
      (new.id,new.client_id,new.start_at,new.end_at,new.service_date,new.status))
      i(report_id,client_id,start_at,end_at,service_date,status)
    join public.clients c on c.id=i.client_id join public.report_actual_staffs a on a.report_id=i.report_id
    where i.status<>'draft' order by 1,2,3,4
  loop
    perform private.recalc_interval(item.org,item.staff,item.start_at,item.end_at,item.service_date);
  end loop;
  return null;
end $$;
create trigger attendance_visit_changed after insert or update of client_id,service_date,start_at,end_at,
  status,approved_by,approved_at,deleted_at,current_revision_id,current_version or delete on public.reports
  for each row execute function private.recalc_visit_change();
create trigger attendance_assignment_changed after insert or update or delete on public.report_actual_staffs
  for each row execute function private.recalc_provider_change();

-- #290. The reconciliation belongs to the visit. Its revised evidence
-- can affect all actual providers and both dates of an overnight delivery.
create function private.recalc_work_claim_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare item record;
begin
  for item in
    select a.staff_id,r.start_at,r.end_at,r.service_date from public.reports r
    join public.clients c on c.id=r.client_id and c.organization_id=new.organization_id
    join public.report_actual_staffs a on a.report_id=r.id
    where r.id=new.report_id
    union select new.staff_id,null::timestamptz,null::timestamptz,new.work_date
    order by 1
  loop
    perform private.recalc_interval(new.organization_id,item.staff_id,item.start_at,item.end_at,item.service_date);
  end loop;
  return null;
end $$;
create trigger attendance_claim_changed after insert on private.attendance_work_claims
  for each row execute function private.recalc_work_claim_change();

-- A schedule may change evidence for an existing leave or correction. It is
-- not a worked interval and must never create work for unrelated staff.
create function private.recalc_schedule_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare entry jsonb; sid uuid; item record; starts timestamptz; ends timestamptz;
begin
  for entry in select distinct v from (values(to_jsonb(old)),(to_jsonb(new))) x(v) where v is not null loop
    starts:=(entry->>'start_at')::timestamptz;
    ends:=(entry->>'end_at')::timestamptz;
    if tg_table_name='shift_segment_staffs' then
      select g.shift_id,g.start_at,g.end_at into sid,starts,ends from public.shift_segments g
        where g.id=(entry->>'segment_id')::uuid;
      if not found then continue; end if; -- old scope captured before the cascade
    elsif tg_table_name='shifts' then
      sid:=(entry->>'id')::uuid;
    else
      sid:=(entry->>'shift_id')::uuid;
      if tg_table_name='shift_staffs' and exists(select from public.shift_segments where shift_id=sid)
        then continue; end if;
    end if;
    for item in
      with affected as (
        select (entry->>'staff_id')::uuid as id where entry->>'staff_id' is not null
        union
        -- A first segment supersedes the entire unsegmented shift.
        select staff_id from public.shift_staffs where shift_id=sid and entry->>'staff_id' is null
          and not exists(select from public.shift_segments where shift_id=sid)
        union
        select a.staff_id from public.shift_segment_staffs a
          where tg_table_name='shift_segments' and a.segment_id=(entry->>'id')::uuid
        union
        select a.staff_id from public.shift_segments g join public.shift_segment_staffs a on a.segment_id=g.id
          where tg_table_name='shifts' and g.shift_id=sid
      )
      select distinct a.id staff,coalesce((entry->>'organization_id')::uuid,s.organization_id) org,
        s.start_at,s.end_at from public.shifts s cross join affected a where s.id=sid order by 1
    loop
      if tg_table_name='shift_segments' and tg_op='INSERT' then
        perform private.recalc_interval(item.org,item.staff,item.start_at,item.end_at,null,'schedule');
      else
        perform private.recalc_interval(item.org,item.staff,coalesce(starts,item.start_at),coalesce(ends,item.end_at),
          null,'schedule');
      end if;
    end loop;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger attendance_schedule_changed after update of organization_id,start_at,end_at,status,deleted_at
  on public.shifts for each row execute function private.recalc_schedule_change();
-- refresh_shift_staffs_from_trigger rebuilds a redundant whole-shift mirror.
-- Its nested writes must not enlarge a segment to the entire overnight shift.
create trigger attendance_shift_staff_changed after insert or update or delete
  on public.shift_staffs for each row when (pg_trigger_depth()=0) execute function private.recalc_schedule_change();
-- Observe the prior unsegmented shift on first insert, and every old
-- segment's assignments while they are still visible before ON DELETE CASCADE.
create trigger attendance_segment_changing before insert or delete
  on public.shift_segments for each row execute function private.recalc_schedule_change();
create trigger attendance_segment_changed after update of shift_id,start_at,end_at
  on public.shift_segments for each row execute function private.recalc_schedule_change();
create trigger attendance_segment_staff_changed after insert or update or delete
  on public.shift_segment_staffs for each row execute function private.recalc_schedule_change();

create function private.recalc_staff_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare org uuid;
begin
  if (new.organization_id,new.user_id,new.employment_type,new.work_style,new.archived_at,new.deleted_at)
      is not distinct from (old.organization_id,old.user_id,old.employment_type,old.work_style,old.archived_at,old.deleted_at)
  then return null; end if;
  for org in select distinct v from (values(old.organization_id),(new.organization_id)) i(v) order by v loop
    perform private.attendance_lock_period(org,new.id);
    perform private.recalc_capture('identity-employment',org,new.id,'-infinity','infinity');
    perform private.recalc_following_duty(org,new.id,'infinity','-infinity');
  end loop;
  return null;
end $$;
create trigger attendance_staff_changed after update of organization_id,user_id,employment_type,work_style,archived_at,deleted_at
  on public.staffs for each row execute function private.recalc_staff_change();

create function private.recalc_event_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  perform private.recalc_capture('actual',new.organization_id,new.staff_id,new.work_date,new.work_date+1);
  if new.kind in ('work','subtract','break') and ((new.state='confirmed' and new.end_second=86400)
    or exists(select from private.attendance_work_events
      where event_id=new.prior_id and state='confirmed' and end_second=86400)) then
    perform private.recalc_following_duty(new.organization_id,new.staff_id,new.work_date+1);
  end if;
  return null;
end $$;
create trigger attendance_recalc_evidence after insert on private.attendance_work_events
  for each row execute function private.recalc_event_change();

create function private.recalc_holiday_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  -- Both sides of a substitution have their own row, including a
  -- reversal. A staff-specific calendar never dirties other employees.
  perform private.recalc_capture(case when new.staff_id is null then 'office-source' else 'schedule' end,
    new.organization_id,new.staff_id,new.work_date,new.work_date+1);
  return null;
end $$;
create trigger attendance_recalc_evidence after insert on private.attendance_work_holidays
  for each row execute function private.recalc_holiday_change();

create function private.recalc_rule_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare hi date;
begin
  select min(effective_from) into hi from private.attendance_work_rules
    where organization_id=new.organization_id and effective_from>new.effective_from;
  perform private.recalc_capture('office-source',new.organization_id,null,new.effective_from,coalesce(hi,'infinity'));
  return null;
end $$;
create trigger attendance_recalc_evidence after insert on private.attendance_work_rules
  for each row execute function private.recalc_rule_change();

create function private.recalc_office_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare previous private.attendance_office_settings;
begin
  select * into previous from private.attendance_office_settings
    where organization_id=new.organization_id and version<new.version order by version desc limit 1;
  -- Pausing/resuming alone never enrolls unaffected history.
  if new.employer_id is distinct from previous.employer_id then
    perform private.recalc_capture('office-source',new.organization_id,null,'-infinity','infinity');
  end if;
  return null;
end $$;
create trigger attendance_recalc_evidence after insert on private.attendance_office_settings
  for each row execute function private.recalc_office_change();

create function private.recalc_employment_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare employment private.attendance_staff_settings;
begin
  select * into employment from private.attendance_staff_settings where employment_id=new.employment_id
    and version<new.version order by version desc limit 1;
  if found then
    perform private.recalc_capture('identity-employment',employment.organization_id,employment.staff_id,
      coalesce(employment.starts_on,'-infinity'),coalesce(employment.ends_before,'infinity'));
    perform private.recalc_following_duty(employment.organization_id,employment.staff_id,
      coalesce(employment.ends_before,'infinity'),coalesce(employment.starts_on,'-infinity'));
  else
    -- The default, pre-employment roster was unbounded. An explicit
    -- start/end can now exclude a day previously covered by that default.
    if not exists(select from private.attendance_staff_settings where organization_id=new.organization_id
      and staff_id=new.staff_id and version<new.version) then
      perform private.recalc_capture('identity-employment',new.organization_id,new.staff_id,'-infinity','infinity');
      perform private.recalc_following_duty(new.organization_id,new.staff_id,'infinity','-infinity');
      return null;
    end if;
  end if;
  perform private.recalc_capture('identity-employment',new.organization_id,new.staff_id,
    coalesce(new.starts_on,'-infinity'),coalesce(new.ends_before,'infinity'));
  perform private.recalc_following_duty(new.organization_id,new.staff_id,
    coalesce(new.ends_before,'infinity'),coalesce(new.starts_on,'-infinity'));
  return null;
end $$;
create trigger attendance_recalc_evidence after insert on private.attendance_staff_settings
  for each row execute function private.recalc_employment_change();

create function private.recalc_terms_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare prior private.attendance_v2_statement_terms; hi date;
begin
  if new.supersedes is not null then
    select * into prior from private.attendance_v2_statement_terms where mandate_id=new.supersedes;
    perform private.recalc_capture('payroll-rate',prior.organization_id,prior.staff_id,prior.effective_from,
      coalesce(prior.effective_until,'infinity'));
  end if;
  select min(starts) into hi from private.payroll_schedule(new.organization_id,new.staff_id)
    where contract_id=new.contract_id and starts>new.effective_from;
  perform private.recalc_capture('payroll-rate',new.organization_id,new.staff_id,new.effective_from,
    coalesce(least(hi,new.effective_until),'infinity'));
  return null;
end $$;
create trigger attendance_recalc_terms after insert on private.attendance_v2_statement_terms
  for each row when (new.staff_id is not null) execute function private.recalc_terms_change();

create function private.recalc_period_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  perform private.recalc_capture('payroll-source',new.organization_id,new.staff_id,new.period_start,new.period_end);
  return null;
end $$;
create trigger attendance_recalc_evidence after insert on private.attendance_period_closes
  for each row execute function private.recalc_period_change();
create trigger attendance_recalc_evidence after insert on private.payroll_period_inputs
  for each row execute function private.recalc_period_change();

-- Retain the fixed-template receiver and resource checks. No staff, pay,
-- source or error details are included in the notification.
CREATE OR REPLACE FUNCTION private.create_notification(
  p_user_id uuid, p_organization_id uuid, p_event_type text,
  p_resource_id uuid DEFAULT NULL, p_actor_id uuid DEFAULT NULL, p_dedupe_key uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  templates constant jsonb := $notification_templates${
  "report.submitted": { "category": "action_required", "priority": "high", "title": "記録の承認待ち", "content": "提出された記録を確認してください。", "resourceType": "report", "linkUrl": "/app/reports" },
  "report.approved": { "category": "info", "priority": "normal", "title": "記録が承認されました", "content": "提出した記録が承認されました。", "resourceType": "report", "linkUrl": "/app/reports" },
  "report.remanded": { "category": "action_required", "priority": "high", "title": "記録が差し戻されました", "content": "内容を確認して修正してください。", "resourceType": "report", "linkUrl": "/app/reports" },
  "deletion_request.created": { "category": "action_required", "priority": "high", "title": "削除申請の確認待ち", "content": "削除申請を確認してください。", "resourceType": "deletion_request", "linkUrl": "/app/reports/deletion-requests" },
  "deletion_request.approved": { "category": "info", "priority": "normal", "title": "削除申請が承認されました", "content": "申請の結果を確認してください。", "resourceType": "deletion_request", "linkUrl": "/app/reports/deletion-requests" },
  "deletion_request.rejected": { "category": "action_required", "priority": "high", "title": "削除申請が却下されました", "content": "申請の結果を確認してください。", "resourceType": "deletion_request", "linkUrl": "/app/reports/deletion-requests" },
  "shift.assigned": { "category": "info", "priority": "normal", "title": "シフトが割り当てられました", "content": "担当シフトを確認してください。", "resourceType": "shift", "linkUrl": "/app/shifts/my" },
  "shift.unassigned": { "category": "action_required", "priority": "normal", "title": "シフトの担当が解除されました", "content": "担当シフトの変更を確認してください。", "resourceType": "shift", "linkUrl": "/app/shifts/my" },
  "shift.time_changed": { "category": "action_required", "priority": "high", "title": "シフトの時間が変更されました", "content": "変更後のシフトを確認してください。", "resourceType": "shift", "linkUrl": "/app/shifts/my" },
  "shift.cancelled": { "category": "action_required", "priority": "high", "title": "シフトが中止されました", "content": "担当シフトの変更を確認してください。", "resourceType": "shift", "linkUrl": "/app/shifts/my" },
  "shift.reopened": { "category": "action_required", "priority": "high", "title": "シフトが再開されました", "content": "担当シフトの変更を確認してください。", "resourceType": "shift", "linkUrl": "/app/shifts/my" },
  "google_calendar.sync_failed": { "category": "warning", "priority": "high", "title": "Googleカレンダーの同期に失敗しました", "content": "未同期のシフトを確認してください。", "resourceType": null, "linkUrl": "/app/shifts/manage" },
  "backup.failed": { "category": "warning", "priority": "critical", "title": "バックアップに失敗しました", "content": "バックアップの状態を確認してください。", "resourceType": null, "linkUrl": "/app/backup" },
  "account.permissions_changed": { "category": "action_required", "priority": "normal", "title": "権限が変更されました", "content": "事業所で利用できる機能が変更されました。", "resourceType": "account", "linkUrl": null },
  "account.removed_from_organization": { "category": "action_required", "priority": "high", "title": "事業所の所属が解除されました", "content": "この事業所へのアクセス権がなくなりました。", "resourceType": "account", "linkUrl": null },
  "business.pending_reports": { "category": "action_required", "priority": "normal", "title": "未承認の記録があります", "content": "未承認の記録を確認してください。", "resourceType": null, "linkUrl": "/app/reports" },
  "business.unassigned_shifts": { "category": "action_required", "priority": "normal", "title": "未割当のシフトがあります", "content": "担当が未割当のシフトを確認してください。", "resourceType": null, "linkUrl": "/app/shifts/manage" },
  "attendance.pending": { "category": "action_required", "priority": "high", "title": "勤怠の確認依頼", "content": "未確認の勤務内容を確認してください。", "resourceType": "attendance", "linkUrl": "/app/attendance-v2" },
  "attendance.handoff": { "category": "action_required", "priority": "high", "title": "勤怠の対応依頼", "content": "担当範囲の勤務内容と必要な対応を確認してください。", "resourceType": "attendance", "linkUrl": "/app/attendance-v2" },
  "attendance.limit": { "category": "warning", "priority": "high", "title": "勤務時間の確認", "content": "勤務時間に確認が必要な項目があります。現在の担当範囲を確認してください。", "resourceType": "attendance", "linkUrl": "/app/attendance-v2" },
  "attendance.recalculation_failed": { "category": "warning", "priority": "high", "title": "勤怠・給与の再計算", "content": "自動再試行で解消できなかった処理があります。再計算の状態を確認してください。", "resourceType": null, "linkUrl": "/app/attendance-v2/recalculation" }
}$notification_templates$::jsonb;
  template jsonb;
  notification_id uuid;
  destination text;
  client_id uuid;
BEGIN
  template := templates -> p_event_type;
  IF template IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid_notification_event' USING ERRCODE = '22023';
  END IF;
  IF p_organization_id IS NULL THEN
    IF p_event_type <> 'backup.failed' OR p_actor_id IS NOT NULL OR p_resource_id IS NOT NULL THEN
      RAISE EXCEPTION 'notification_organization_required' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_organization_id) THEN
      RAISE EXCEPTION 'notification_organization_invalid' USING ERRCODE = '22023';
    END IF;
    IF p_event_type <> 'account.removed_from_organization' AND NOT EXISTS (
      SELECT 1 FROM public.organization_members WHERE organization_id = p_organization_id AND user_id = p_user_id
    ) THEN
      RAISE EXCEPTION 'notification_receiver_not_member' USING ERRCODE = '42501';
    END IF;
    IF p_actor_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.organization_members WHERE organization_id = p_organization_id AND user_id = p_actor_id
    ) THEN
      RAISE EXCEPTION 'notification_actor_not_member' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_resource_id IS NOT NULL THEN
    CASE template ->> 'resourceType'
      WHEN 'report' THEN
        IF NOT EXISTS (SELECT 1 FROM public.reports r JOIN public.clients c ON c.id = r.client_id
          WHERE r.id = p_resource_id AND c.organization_id = p_organization_id) THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      WHEN 'shift' THEN
        IF NOT EXISTS (SELECT 1 FROM public.shifts WHERE id = p_resource_id AND organization_id = p_organization_id) THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      WHEN 'deletion_request' THEN
        IF NOT EXISTS (SELECT 1 FROM public.deletion_requests WHERE id = p_resource_id AND organization_id = p_organization_id) THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      WHEN 'account' THEN
        IF p_resource_id <> p_user_id THEN
          RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '42501';
        END IF;
      ELSE
        RAISE EXCEPTION 'notification_resource_invalid' USING ERRCODE = '22023';
    END CASE;
  END IF;
  destination := template ->> 'linkUrl';
  IF p_resource_id IS NOT NULL AND template ->> 'resourceType' = 'report' THEN
    SELECT r.client_id INTO client_id FROM public.reports r WHERE r.id = p_resource_id;
    destination := '/app/record/' || client_id::text || '?reportId=' || p_resource_id::text;
    IF p_dedupe_key IS NOT NULL THEN destination := destination || '&draftKey=' || p_dedupe_key::text; END IF;
  ELSIF p_resource_id IS NOT NULL AND template ->> 'resourceType' = 'deletion_request' THEN
    destination := destination || '?requestId=' || p_resource_id::text;
  END IF;
  INSERT INTO public.notifications (user_id, organization_id, type, event_type, category, priority,
    title, content, resource_type, resource_id, actor_id, dedupe_key, link_url)
  VALUES (p_user_id, p_organization_id, p_event_type, p_event_type, template ->> 'category', template ->> 'priority',
    template ->> 'title', template ->> 'content',
    CASE WHEN p_resource_id IS NOT NULL THEN template ->> 'resourceType' END,
    p_resource_id, p_actor_id, p_dedupe_key, destination)
  ON CONFLICT (user_id, organization_id, event_type, dedupe_key) WHERE dedupe_key IS NOT NULL
    DO NOTHING RETURNING id INTO notification_id;
  RETURN notification_id;
END;
$$;

-- Preserve the existing narrowly scoped service notification grant.
revoke all on function private.create_notification(uuid,uuid,text,uuid,uuid,uuid)
  from public,anon,authenticated,mcp_import;
grant execute on function private.create_notification(uuid,uuid,text,uuid,uuid,uuid) to service_role;

create function private.recalc_notify(p_org uuid,p_episode uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare receiver uuid;
begin
  for receiver in
    select m.user_id from public.organization_members m
    join public.profiles p on p.id=m.user_id and p.deleted_at is null
    join auth.users u on u.id=m.user_id and u.deleted_at is null
    where m.organization_id=p_org and m.role='owner'
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and private.attendance_active_member(p_org,m.user_id)
    for share of p,m,u
  loop
    perform private.create_notification(receiver,p_org,'attendance.recalculation_failed',null,null,p_episode);
  end loop;
end $$;

-- Process a single generation. A day is read-only until its final check.
-- Payroll writes immutable candidates, so it must follow the same order as
-- apply_payroll_operation: office, worker, then the unique candidate key.
-- Never lock a target/progress row while waiting for the employee.
create function private.recalc_process(p_id uuid,p_manual boolean default false)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare
  t private.attendance_v2_recalc_targets;
  job private.attendance_recalc_progress;
  latest private.attendance_v2_recalc_events;
  result jsonb;
  snap pg_snapshot;
  version_at_start bigint;
  state_after text;
  basis_after text;
  next_check timestamptz;
  finished timestamptz;
  attempt integer;
  revision_after bigint;
  failure_code text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('recalc:'||p_id::text,455)) then return 'busy'; end if;
  select * into t from private.attendance_v2_recalc_targets where target_id=p_id and employer_id is null;
  if not found or private.attendance_enabled(t.organization_id) is not true then return 'paused'; end if;
  select * into job from private.attendance_recalc_progress where target_id=p_id;
  if not found or (not p_manual and (job.due_at is null or job.due_at>clock_timestamp())) then return 'idle'; end if;
  select version into version_at_start from private.attendance_office_settings
    where organization_id=t.organization_id order by version desc limit 1;
  snap:=pg_current_snapshot();
  begin
    if t.effect='time' then
      result:=private.attendance_day(t.organization_id,t.worker_id,t.period_start);
    end if;
    perform 1 from public.organizations where id=t.organization_id and deleted_at is null for share;
    if not found then raise sqlstate 'P0455'; end if;
    perform private.attendance_lock_period(t.organization_id,t.worker_id);
    if private.attendance_enabled(t.organization_id) is not true
      or version_at_start is distinct from (select version from private.attendance_office_settings
        where organization_id=t.organization_id order by version desc limit 1)
      or not exists(select from private.attendance_recalc_progress
        where target_id=t.target_id and generation=job.generation)
    then raise sqlstate 'P0455'; end if;
    if t.effect='payroll' then
      result:=private.payroll_refresh(t.organization_id,t.worker_id,t.period_start,t.period_start,t.period_until);
    end if;
    if result->>'status' is null or result->>'status' not in ('ready','excluded','held')
      or (result->>'status'='ready' and result->>'pin' is null) then
      raise exception 'invalid computation result' using errcode='22023';
    end if;
    state_after:=case when result->>'status'='ready' then 'current' else result->>'status' end;
    basis_after:=private.attendance_v2_month_close_hash(jsonb_build_array(
      t.target_id,state_after,result->'pin',result->'reason'));
    if t.effect='payroll' and state_after='held' and t.period_until>(statement_timestamp() at time zone 'Asia/Tokyo')::date then
      next_check:=t.period_until::timestamp at time zone 'Asia/Tokyo';
    end if;

    finished:=clock_timestamp();
    update private.attendance_recalc_progress set state=state_after,due_at=next_check,
      attempts=0,checked_at=finished,checked_snapshot=snap,reason=result->>'reason',
      input_pin=case when state_after='current' then result->>'pin' end,
      contract_pins=result->'contractPins',contract_reasons=result->'contractReasons',
      worked_seconds=case when t.effect='time' and state_after='current' then (result->>'workedSeconds')::int end
    where target_id=t.target_id and generation=job.generation;
    if not found then raise sqlstate 'P0455'; end if;

    if t.effect='time' then
      perform private.recalc_enrol_payroll(t.organization_id,t.worker_id,t.period_start);
    end if;
    select * into latest from private.attendance_v2_recalc_events e
      where e.target_id=t.target_id order by e.revision desc limit 1;
    if latest.basis is distinct from basis_after and not exists (
      select from private.attendance_v2_recalc_events e
      where e.target_id=t.target_id and e.basis=basis_after and e.status<>'failed')
    then
      insert into private.attendance_v2_recalc_events
        (target_id,revision,basis,status,attempt,digest,recorded_at,pending_since)
      values(t.target_id,coalesce(latest.revision,0)+1,basis_after,
        case when state_after<>'current' then 'held' when t.effect='time' then 'observed' else 'candidate' end,
        job.attempts+1,case when state_after='current' and t.effect='payroll' then result->>'pin' end,
        finished,job.pending_since);
      if state_after='current' then return 'changed'; end if;
    end if;
    return case when state_after<>'current' then 'held' else 'unchanged' end;
  exception
    when sqlstate 'P0455' then return 'stale';
    when others then
      -- The subtransaction has rolled back completely. Persist only the
      -- SQLSTATE, never server error text, personal data or amounts.
      failure_code:=sqlstate;
  end;

  perform 1 from public.organizations where id=t.organization_id and deleted_at is null for share;
  if not found or private.attendance_enabled(t.organization_id) is not true
    or version_at_start is distinct from (select version from private.attendance_office_settings
      where organization_id=t.organization_id order by version desc limit 1)
  then return 'stale'; end if;
  attempt:=least(job.attempts+1,5);
  finished:=clock_timestamp();
  next_check:=case when attempt<5 then finished+make_interval(mins=>5*(1<<(attempt-1))) end;
  update private.attendance_recalc_progress set state=case when attempt=5 then 'failed' else 'retry' end,
    attempts=attempt,due_at=next_check,reason=failure_code,checked_at=finished,
    checked_snapshot=snap,worked_seconds=null,input_pin=null,contract_pins=null,contract_reasons=null
  where target_id=t.target_id and generation=job.generation;
  if not found then return 'stale'; end if;
  select coalesce(max(revision),0)+1 into revision_after from private.attendance_v2_recalc_events
    where target_id=t.target_id;
  insert into private.attendance_v2_recalc_events
    (target_id,revision,basis,status,attempt,retry_at,recorded_at,pending_since)
  values(t.target_id,revision_after,private.attendance_v2_month_close_hash(
    jsonb_build_array(t.target_id,job.generation,attempt,failure_code)),'failed',attempt,
    coalesce(next_check,'infinity'),finished,job.pending_since);
  if attempt=5 then perform private.recalc_notify(t.organization_id,job.generation); end if;
  return 'failed';
end $$;

create function private.recalc_recover()
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_recalc_recovery;
  r private.attendance_v2_dependency_receipts;
  n integer:=0;
  cycle_day date:=((clock_timestamp() at time zone 'Asia/Tokyo')-interval '3 hours 2 minutes')::date;
begin
  select * into c from private.attendance_recalc_recovery where singleton;
  if c.until_tx is null then
    if c.cycle>=cycle_day then return 0; end if;
    c.cycle:=cycle_day;
    c.after_tx:=coalesce(c.after_tx,'0'::xid8);
    c.after_key:=coalesce(c.after_key,'');
    c.until_tx:=pg_snapshot_xmin(pg_current_snapshot());
  end if;
  for r in
    select * from private.attendance_v2_dependency_receipts
    where local_tx is not null and (local_tx,source_key)>(c.after_tx,c.after_key)
      and local_tx<c.until_tx
    order by local_tx,source_key limit 128
  loop
    perform private.recalc_deliver(r,true);
    c.after_tx:=r.local_tx;
    c.after_key:=r.source_key;
    n:=n+1;
  end loop;
  if n<128 then
    c.after_tx:=c.until_tx;
    c.after_key:='';
    c.until_tx:=null;
  end if;
  insert into private.attendance_recalc_recovery(cycle,after_tx,after_key,until_tx)
    values(c.cycle,c.after_tx,c.after_key,c.until_tx)
    on conflict(singleton) do update set cycle=excluded.cycle,after_tx=excluded.after_tx,
      after_key=excluded.after_key,until_tx=excluded.until_tx;
  return n;
end $$;

-- The same scheduler admission check guards both delivery and computation.
create function private.recalc_claim_batch(p_limit integer)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_limit is null or p_limit not between 1 and 20 or auth.uid() is not null or auth.role() is not null
    or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
  then return false; end if;
  return pg_try_advisory_xact_lock(hashtextextended('attendance-v2-period-worker',455));
end $$;

-- Replace the old unconditional contract scan in place.
create or replace function private.attendance_v2_period_tick(p_limit integer default 8)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare due timestamptz; id uuid; outcome text; processed int:=0; changed int:=0; failed int:=0; held int:=0;
begin
  if not private.recalc_claim_batch(p_limit) then return null; end if;
  due:=clock_timestamp();
  for id in
    select p.target_id from private.attendance_recalc_progress p
    join private.attendance_v2_recalc_targets t using(target_id)
    join public.organizations o on o.id=t.organization_id and o.deleted_at is null
    where p.due_at<=due and t.employer_id is null
      and private.attendance_enabled(t.organization_id)
    order by p.due_at,p.target_id limit p_limit
  loop
    outcome:=private.recalc_process(id);
    if outcome in ('idle','busy','paused') then continue; end if;
    processed:=processed+1;
    if outcome='changed' then changed:=changed+1;
    elsif outcome='failed' then failed:=failed+1;
    elsif outcome='held' then held:=held+1; end if;
  end loop;
  return jsonb_build_object('processed',processed,'changed',changed,'failed',failed,'held',held);
end $$;

-- Called as a top-level CALL by pg_cron, never via PostgREST. Commit each
-- target independently so even a long payroll calculation cannot hold the
-- preceding employee's lock. A crashed step leaves its exact job pending.
create procedure private.attendance_recalc_run(p_limit integer)
language plpgsql security invoker as $$
declare result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 20 then return; end if;
  for step in 1..p_limit loop
    if not private.recalc_claim_batch(p_limit) then return; end if;
    -- Recovery can create progress rows for multiple employees. Release
    -- those locks before any worker can wait on an active source writer.
    perform private.recalc_recover();
    commit;
    result:=private.attendance_v2_period_tick(1);
    commit;
    exit when result is null or (result->>'processed')::int=0;
  end loop;
end $$;
revoke all on procedure private.attendance_recalc_run(integer) from public,anon,authenticated,service_role,mcp_import;
revoke all on function private.attendance_v2_period_tick(integer) from public,anon,authenticated,service_role,mcp_import;

-- Internal projection for a previously authorized, exact payroll/attendance
-- window. Never use a cached result as authorization or evidence of closure.
create function public.read_attendance_recalculation(p_org uuid,p_staff uuid default null,p_day date default null,p_effect text default 'time')
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  people jsonb;
  periods jsonb;
  failures jsonb;
  work boolean;
  pay boolean;
begin
  perform private.attendance_actor(p_org);
  if p_day is null or p_day not between date '1001-01-01' and date '9998-12-31'
    or p_effect is null or p_effect not in ('time','payroll')
  then raise exception 'recalc_period' using errcode='22023'; end if;
  if p_staff is not null and private.attendance_can(p_org,p_staff,
    case p_effect when 'time' then 'attendance' else 'payroll_manage' end) is not true
  then raise exception 'attendance_denied' using errcode='42501'; end if;
  work:=private.attendance_can(p_org,null,'attendance');
  pay:=private.attendance_can(p_org,null,'payroll_manage');
  with access as materialized (
    select s.id,s.name,s.archived_at,
      work or private.attendance_can(p_org,s.id,'attendance') as time_allowed,
      pay or private.attendance_can(p_org,s.id,'payroll_manage') as pay_allowed
    from public.staffs s where s.organization_id=p_org and s.deleted_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'archived',archived_at is not null,
    'time',time_allowed,'payroll',pay_allowed) order by archived_at nulls first,name,id),'[]') into people
  from access where time_allowed or pay_allowed;
  if people='[]' and not (work or pay) then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
  if p_staff is null then
    periods:='[]';
  elsif p_effect='time' then
    periods:=jsonb_build_array(jsonb_build_object('start',p_day,'end',p_day+1)||
      (private.recalc_status(p_org,p_staff,p_day,p_day+1,'time')-array['pin','contractPins','contractReasons']));
  else
    select coalesce(jsonb_agg(jsonb_build_object('start',b.period_start,'end',b.period_end)||
      (private.recalc_status(p_org,p_staff,b.period_start,b.period_end,'payroll')-array['pin','contractPins','contractReasons'])
      order by b.period_start,b.period_end),'[]') into periods
    from (select distinct period_start,period_end from private.payroll_bounds(p_org,p_staff,p_day)) b;
  end if;
  -- The failure notification is intentionally generic. Its destination
  -- rechecks per-staff permission at read time before showing a retry link.
  select coalesce(jsonb_agg(to_jsonb(f)),'[]') into failures from (
    select t.worker_id as staff,t.effect,t.period_start as day
    from private.attendance_recalc_progress p join private.attendance_v2_recalc_targets t using(target_id)
    where p.state='failed' and t.employer_id is null and t.organization_id=p_org
      and private.attendance_can(p_org,t.worker_id,
        case t.effect when 'time' then 'attendance' else 'payroll_manage' end)
    order by p.checked_at,t.target_id limit 20
  ) f;
  return jsonb_build_object('enabled',private.attendance_enabled(p_org),'people',people,
    'periods',periods,'failures',failures);
end $$;

-- A manual request may create a historical target, never a missing rate or
-- employment. Replay of a committed request re-reads its authorized state.
create function public.rerun_attendance_calculation(p_org uuid,p_staff uuid,p_day date,p_effect text,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  action text:=case p_effect when 'time' then 'attendance' when 'payroll' then 'payroll_manage' end;
  prior text;
  request_pin text;
  item record;
  id uuid;
  outcome text;
  response jsonb;
begin
  perform private.attendance_actor(p_org);
  if action is null or p_staff is null or private.attendance_can(p_org,p_staff,action) is not true
  then raise exception 'attendance_denied' using errcode='42501'; end if;
  if p_day is null or p_day not between date '1001-01-01' and date '9998-12-31' or p_request is null
  then raise exception 'recalc_period' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('recalc-request:'||p_request::text,455));
  request_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_staff,p_day,p_effect));
  select a.details->>'requestPin' into prior from public.audit_events a
    where a.organization_id=p_org and a.actor_id=auth.uid() and a.request_id=p_request::text
      and a.action_type='attendance.recalculation.requested' limit 1;
  if found then
    if prior is distinct from request_pin then raise exception 'recalc_replay' using errcode='22023'; end if;
    return public.read_attendance_recalculation(p_org,p_staff,p_day,p_effect);
  end if;
  if private.attendance_enabled(p_org) is not true then
    raise exception 'recalc_paused' using errcode='55000';
  end if;
  -- An initial manual request and a first source correction may create
  -- the same target. Source writers take the employee lock before INSERT.
  perform private.attendance_lock_period(p_org,p_staff);
  for item in
    select p_day as starts,p_day+1 as ends where p_effect='time'
    union
    select b.period_start,b.period_end from private.payroll_bounds(p_org,p_staff,p_day) b
      where p_effect='payroll'
    order by 1,2
  loop
    id:=private.recalc_target(p_org,p_staff,item.starts,item.ends,p_effect);
    insert into private.attendance_recalc_progress(target_id) values(id) on conflict do nothing;
    outcome:=private.recalc_process(id,true);
    if outcome in ('busy','stale','paused') then
      raise exception 'recalc_retry' using errcode='40001';
    end if;
  end loop;
  if outcome is null and p_effect='payroll' then
    -- Preserve this one historical request until terms arrive. A payroll
    -- manager cannot use it to read or approve any attendance detail.
    id:=private.recalc_target(p_org,p_staff,p_day,p_day+1,'time');
    insert into private.attendance_recalc_progress(target_id) values(id) on conflict do nothing;
  end if;
  if not private.is_session_active_at_write() or private.attendance_can(p_org,p_staff,action) is not true then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,
    request_id,session_id,details)
  values(p_org,auth.uid(),'attendance.recalculation.requested','staff',p_staff::text,'success',
    p_request::text,auth.jwt()->>'session_id',jsonb_build_object('requestPin',request_pin,'effect',p_effect));
  response:=public.read_attendance_recalculation(p_org,p_staff,p_day,p_effect);
  return response;
end $$;

revoke all on function public.read_attendance_recalculation(uuid,uuid,date,text),
  public.rerun_attendance_calculation(uuid,uuid,date,text,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_recalculation(uuid,uuid,date,text),
  public.rerun_attendance_calculation(uuid,uuid,date,text,uuid) to authenticated;
revoke all on function
  private.recalc_target(uuid,uuid,date,date,text),private.recalc_mark(uuid,xid8),
  private.recalc_enrol_payroll(uuid,uuid,date),private.recalc_deliver(private.attendance_v2_dependency_receipts,boolean),
  private.recalc_linked_targets(uuid,uuid,date,date),private.recalc_following_duty(uuid,uuid,date,date),
  private.recalc_identity_change(),private.recalc_dispatch(),private.recalc_capture(text,uuid,uuid,date,date),
  private.recalc_interval(uuid,uuid,timestamptz,timestamptz,date,text),
  private.recalc_internal_change(),private.recalc_visit_change(),private.recalc_provider_change(),private.recalc_work_claim_change(),
  private.recalc_schedule_change(),
  private.recalc_staff_change(),private.recalc_event_change(),private.recalc_holiday_change(),
  private.recalc_rule_change(),private.recalc_office_change(),private.recalc_employment_change(),
  private.recalc_terms_change(),private.recalc_period_change(),private.recalc_notify(uuid,uuid),
  private.recalc_process(uuid,boolean),private.recalc_recover(),private.recalc_claim_batch(integer)
  from public,anon,authenticated,service_role,mcp_import;
