-- #291 T44-46. A comparison for one selected, completed JST day only.
-- Keep #240 own-view, #263 display receipts and #393 approved inputs
-- independent of all submit/review permissions. No new source or writer.
create function private.attendance_v2_manual_comparable_day(p_day date, p_intervals jsonb, p_seconds integer)
returns boolean language sql stable security invoker set search_path='' as $$
  -- #214 requires an explicit, complete sequence, including breaks.
  -- At either midnight #393 holds possible overnight continuity.
  select coalesce(p_seconds>0
    and private.attendance_v2_manual_initial_interval_seconds(p_day,p_intervals)=p_seconds
    and (p_intervals->0->>'startSecond')::bigint>extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint
    and (p_intervals->-1->>'endSecond')::bigint<extract(epoch from (p_day+1)::timestamp at time zone 'Asia/Tokyo')::bigint,false)
$$;

create function private.attendance_v2_own_manual_daily_sample(
  p_org uuid,p_day date,p_at timestamptz,p_authority jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  employer uuid:=(p_authority->>'employer')::uuid;
  worker uuid:=(p_authority->>'worker')::uuid;
  office uuid:=(p_authority->>'office')::uuid;
  legacy uuid:=(p_authority->>'legacyStaff')::uuid;
  mode_pin bigint:=(p_authority->>'modeVersion')::bigint;
  assignment bigint:=(p_authority->'person'->>'assignment')::bigint;
  employment bigint:=(p_authority->'person'->>'employment')::bigint;
  scope_pin jsonb; daily jsonb; entry jsonb; actual jsonb; rules jsonb; calendar jsonb;
  s private.attendance_v2_manual_initial_submissions%rowtype;
  initial private.attendance_v2_manual_initial_reviews%rowtype;
  draft private.attendance_v2_manual_revision_events%rowtype;
  previous_draft jsonb; approved_at timestamptz; previous_at timestamptz;
  calendar_at timestamptz; valid_since timestamptz; old_seconds integer; seconds integer;
begin
  scope_pin:=private.attendance_v2_approved_actual_day_scope(
    p_org,employer,office,worker,assignment,employment,p_day,mode_pin,p_at);
  if (scope_pin->>'actor',scope_pin->>'legacyStaff',scope_pin->'selection'->>'sourceSelection')
    is distinct from (auth.uid()::text,legacy::text,'manual') then return null; end if;
  daily:=private.attendance_v2_self_verified_day(p_org,legacy,employer,worker,office,p_day,p_at,mode_pin,false);
  entry:=daily->'entry';
  if not coalesce(entry->>'state' in ('pending','verified-work'),false) then return null; end if;
  seconds:=(entry->>'seconds')::integer;
  old_seconds:=(entry->>'previousApprovedSeconds')::integer;
  select x.* into strict s from private.attendance_v2_manual_initial_submissions x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version,x.actor_id,x.legacy_staff_id)
      =(p_org,employer,office,worker,p_day,mode_pin,auth.uid(),legacy);
  if s.person_pins-'authorizationDate' is distinct from scope_pin->'personPins'
    or s.confirmed_by_subject_at>p_at or seconds is null
    or (to_jsonb(s.selection_revision),to_jsonb(s.selection_head_version),to_jsonb(s.office_binding_version))
       is distinct from (scope_pin->'selection'->'selectionRevision',scope_pin->'selection'->'headVersion',scope_pin->'office'->'bindingVersion')
    then return null; end if;
  select x.* into initial from private.attendance_v2_manual_initial_reviews x
    where x.source_revision=s.revision and x.decided_at<=p_at;

  if entry->>'state'='pending' then
    -- Do not narrow a competing employer-wide source to this office.
    if exists(select 1 from private.attendance_v2_manual_initial_submissions x
        where (x.employer_id,x.worker_id,x.work_date)=(employer,worker,p_day) and x.revision<>s.revision)
      or exists(select 1 from private.attendance_v2_nonwork_cases n
        join private.attendance_v2_nonwork_confirmations f using(case_id)
        where (n.employer_id,n.worker_id,n.work_date)=(employer,worker,p_day)
          and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=n.case_id))
    then return null; end if;
    if initial.version is null then
      if not private.attendance_v2_manual_comparable_day(p_day,s.intervals,seconds) then return null; end if;
    else
      -- #263 has already validated the tip, initial decision and historical policy.
      select x.* into strict draft from private.attendance_v2_manual_revision_events x
        where x.initial_revision=s.revision order by x.version desc limit 1;
      if (draft.action,draft.actor_id,draft.initial_review_version,draft.worked_seconds)
           is distinct from ('submit'::text,auth.uid(),initial.version,seconds)
        or not private.attendance_v2_manual_comparable_day(p_day,draft.intervals,seconds) then return null; end if;
    end if;
  else
    actual:=private.attendance_v2_approved_actual_day_snapshot(
      p_org,employer,office,worker,assignment,employment,p_day,mode_pin,p_at);
    if (actual->>'status',actual->>'sourceKind',actual->'workedSeconds',actual->>'employerCoverage')
         is distinct from ('confirmed'::text,'manual'::text,entry->'seconds','verified-single-office'::text)
      or initial.version is null then return null; end if;
    if actual->'sourceRevision'=to_jsonb(s.revision) and actual->'approvalRevision'=to_jsonb(initial.version)
      and initial.state='approved' then
      approved_at:=initial.decided_at;
    else
      select a.recorded_at into strict approved_at from private.attendance_v2_manual_revision_events a
        where (a.version,a.previous_version,a.initial_revision,a.initial_review_version,a.action,a.organization_id,a.mode_version)
          =((actual->>'approvalRevision')::bigint,(actual->>'sourceRevision')::bigint,s.revision,initial.version,'approve',p_org,mode_pin)
          and a.actor_id<>auth.uid();
    end if;
  end if;

  rules:=private.resolve_attendance_v2_ordinary_rule_version(
    p_org,employer,office,worker,assignment,employment,p_day,p_day+1,mode_pin,null);
  if (rules->>'status',rules->>'regime',rules->'dailyLimitSeconds')
    is distinct from ('resolved'::text,'ordinary'::text,'28800'::jsonb) then return null; end if;
  -- #396 checks the approved shift-designation pins when applicable.
  -- A substitution involving another day cannot be inferred from this day.
  calendar:=private.resolve_attendance_v2_holiday_calendar(
    p_org,employer,office,worker,assignment,employment,p_day,p_day+1,mode_pin,null);
  if (calendar->>'status',calendar->'ruleVersion',calendar->'adjustments',calendar->'days'->0->'day',
      calendar->'days'->0->'statutoryHoliday') is distinct from
    ('approved'::text,rules->'ruleVersion','[]'::jsonb,to_jsonb(p_day),'false'::jsonb)
    or jsonb_array_length(calendar->'days')<>1 then return null; end if;
  select v.confirmed_at into strict calendar_at from private.attendance_v2_holiday_calendar_versions v
    where v.version=(calendar->'days'->0->>'version')::bigint;
  if rules->>'approvedAt' is null then return null; end if;
  valid_since:=greatest(calendar_at,(rules->>'approvedAt')::timestamptz);
  if valid_since>p_at or (entry->>'state'='verified-work' and
      (approved_at is null or approved_at<valid_since or approved_at>p_at)) then return null; end if;

  -- #263 uses the last approved revision while a correction is pending.
  -- After approval its historical display receipt is the initial approval.
  -- Never apply a later rule/calendar retroactively to that receipt.
  if old_seconds is not null then
    if draft.version is not null then
      select a.recorded_at,d.intervals into previous_at,previous_draft
        from private.attendance_v2_manual_revision_events a
        join private.attendance_v2_manual_revision_events d on d.version=a.previous_version
        where a.initial_revision=s.revision and a.version<draft.version and a.action='approve'
        order by a.version desc limit 1;
    end if;
    if previous_at is null and initial.state='approved' then
      previous_at:=initial.decided_at;
      previous_draft:=s.intervals;
    end if;
    if previous_at is null or previous_at<valid_since or previous_at>p_at
      or not private.attendance_v2_manual_comparable_day(p_day,previous_draft,old_seconds)
    then old_seconds:=null; end if;
  end if;
  return jsonb_build_object('workDate',p_day,'state',entry->'state','seconds',seconds,
    'previousApprovedSeconds',old_seconds,'dailyLimitSeconds',rules->'dailyLimitSeconds',
    'evidencePin',private.attendance_v2_month_close_hash(jsonb_build_array(
      scope_pin,daily,actual,rules,calendar,approved_at,previous_at,previous_draft)));
end $$;

create function public.read_attendance_v2_own_manual_daily_comparison(
  p_organization_id uuid,p_work_date date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare first_day date; authority jsonb; first_read jsonb; current_read jsonb; today date;
begin
  if p_organization_id is null or p_work_date is null or p_work_date not between date '1000-01-01' and date '9999-11-30'
    or p_mode_version is null or p_grant_version is null then return null; end if;
  first_day:=date_trunc('month',p_work_date::timestamp)::date;
  authority:=private.attendance_v2_self_verified_authority(p_organization_id,first_day);
  today:=(authority->'authorization'->>'authorizationDate')::date;
  if authority is null or today is null or p_work_date>=today or
    (authority->'modeVersion',authority->'grantVersion') is distinct from (to_jsonb(p_mode_version),to_jsonb(p_grant_version))
    then return null; end if;
  first_read:=private.attendance_v2_own_manual_daily_sample(p_organization_id,p_work_date,clock_timestamp(),authority);
  if first_read is null then return null; end if;
  current_read:=private.attendance_v2_own_manual_daily_sample(p_organization_id,p_work_date,clock_timestamp(),authority);
  if first_read is distinct from current_read
    or private.attendance_v2_self_verified_authority(p_organization_id,first_day) is distinct from authority
    or (clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return current_read;
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_manual_comparable_day(date,jsonb,integer),
  private.attendance_v2_own_manual_daily_sample(uuid,date,timestamptz,jsonb),
  public.read_attendance_v2_own_manual_daily_comparison(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_manual_daily_comparison(uuid,date,bigint,bigint) to authenticated;
