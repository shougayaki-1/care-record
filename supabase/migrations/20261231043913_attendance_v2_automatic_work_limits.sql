-- #300 / B02. Signed operational settings, not a public release of a
-- comparison. Partial periods (e.g. on hiring) are explicit. Only the
-- applicable period and its attested opening balances are needed.
create table private.attendance_v2_work_agreements (
 version bigint primary key default nextval('private.attendance_v2_gate_version'),
 agreement_id uuid not null, organization_id uuid not null, employer_id uuid not null, worker_id uuid not null,
 binding_version bigint not null references private.attendance_v2_privilege_bindings,
 mode_version bigint not null, evidence uuid not null unique, approved_by uuid not null,
 approved_at timestamptz not null check(isfinite(approved_at)), active boolean not null,
 period_from date not null, period_until date not null,
 target_seconds int check(target_seconds between 1 and 2678400),
 first_percent int not null default 80, second_percent int not null default 90,
 minimum_rest int check(minimum_rest>=0), maximum_run int check(maximum_run>0),
 minimum_off int check(minimum_off between 0 and 31),
 overtime_cap int check(overtime_cap between 0 and 2678400), general_limits boolean,
 annual_from date, annual_cap int check(annual_cap>=0),
 special_cap int, special_count_limit int check(special_count_limit between 0 and 12),
 special_procedure uuid,
 -- Certified seconds, previous months in most-recent-first order. Missing
 -- history never becomes zero. Invalidate openings on prior corrections.
 opening_basis uuid, week_regular int check(week_regular between 0 and 158400),
 year_overtime int check(year_overtime between 0 and 31622400),
 year_special_count int check(year_special_count between 0 and 11),
 previous_combined int[] check(array_ndims(previous_combined)=1 and array_lower(previous_combined,1)=1 and cardinality(previous_combined)<=5
    and 0<=all(previous_combined) and 2678400>=all(previous_combined)),
 hold_excess boolean not null default false,
 check(isfinite(period_from) and isfinite(period_until) and period_until-period_from between 1 and 31),
 check(first_percent>0 and first_percent<second_percent and second_percent<=100),
 check(annual_from is null or (annual_from<=period_from and period_until<=annual_from+interval '1 year')),
 check(special_cap is null or (overtime_cap is not null and special_cap between overtime_cap and 2678400
    and special_count_limit is not null)),
 check(opening_basis is not null or (week_regular is null and year_overtime is null
    and year_special_count is null and previous_combined is null))
);
create index work_agreement_scope on private.attendance_v2_work_agreements
 (organization_id,employer_id,worker_id,agreement_id,version desc);
alter table private.attendance_v2_work_agreements enable row level security;
alter table private.attendance_v2_work_agreements force row level security;
revoke all on private.attendance_v2_work_agreements from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_work_agreements before update or delete or truncate on private.attendance_v2_work_agreements
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_work_agreement_changed()
returns trigger language plpgsql security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings;
begin
 perform 1 from private.attendance_v2_identity_employers where employer_id=new.employer_id for no key update;
 select * into strict b from private.attendance_v2_privilege_bindings where version=new.binding_version
  and (organization_id,employer_id,staff_id,binding_kind)=(new.organization_id,new.employer_id,new.worker_id,'worker');
 if new.approved_at>clock_timestamp() or exists(select from private.attendance_v2_work_agreements r
   where r.agreement_id=new.agreement_id and (r.organization_id,r.employer_id,r.worker_id,r.period_from,r.period_until)
   is distinct from (new.organization_id,new.employer_id,new.worker_id,new.period_from,new.period_until))
 then raise check_violation;end if;
 perform private.attendance_v2_capture_dependency_change('rule','work-limit:'||new.version,new.organization_id,
   new.employer_id,b.office_id,new.worker_id,new.period_from,new.period_until,'time');
 return new;
end $$;
create trigger work_agreement_changed after insert on private.attendance_v2_work_agreements
 for each row execute function private.attendance_v2_work_agreement_changed();

create function private.attendance_v2_work_agreement_current(r private.attendance_v2_work_agreements)
returns boolean language sql volatile security invoker set search_path='' as $$
 select r.active and r.approved_at<=clock_timestamp()
 and not exists(select from private.attendance_v2_work_agreements n where n.agreement_id=r.agreement_id and n.version>r.version)
 and not exists(select from private.attendance_v2_work_agreements x
   where (x.organization_id,x.employer_id,x.worker_id,x.mode_version)=(r.organization_id,r.employer_id,r.worker_id,r.mode_version)
     and x.agreement_id<>r.agreement_id and x.active and x.period_from<r.period_until and x.period_until>r.period_from
     and not exists(select from private.attendance_v2_work_agreements n where n.agreement_id=x.agreement_id and n.version>x.version))
 and exists(select from private.attendance_v2_office_controls where (organization_id,state_version,mode)=(r.organization_id,r.mode_version,'formal'))
 and exists(select from private.attendance_v2_privilege_bindings b where b.version=r.binding_version
    and b.payroll_version is null and b.valid_from<=r.period_from and b.valid_until>=r.period_until
    and not exists(select from private.attendance_v2_identity_revisions a
      where a.version in (b.assignment_version,b.employment_version)
       and (a.effective_from>r.period_from or a.effective_until<r.period_until))
    and private.attendance_v2_privilege_binding_is_current(b.version,clock_timestamp()))
 and not exists(select from private.attendance_v2_identity_incident_state(r.employer_id,r.worker_id,r.period_from,r.period_until,clock_timestamp()) i where i.blocked)
$$;

-- Source days never overlap: closed days use #288 approved actuality only,
-- the current/open days use #294 confirmed shifts, excluding approved leave.
-- An unavailable day's elapsed time is unknown (not a zero hour workday).
create function private.attendance_v2_limit_day(b private.attendance_v2_privilege_bindings,
 p_mode bigint,d date,today date)
returns int8multirange language plpgsql volatile security invoker set search_path='' as $$
declare m jsonb; source jsonb; spans int8multirange; person uuid; legacy uuid;
 base bigint:=extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint;
 absence jsonb; excused int8multirange;
begin
 if d<today then
   m:=private.attendance_v2_employer_day(b.organization_id,b.employer_id,b.office_id,b.staff_id,
     b.assignment_version,b.employment_version,d,p_mode,false);
   if m is null then
     -- As for #455, only an approved, conflict-free whole-day absence
     -- with a verified single-office scope can independently attest zero.
     absence:=private.attendance_v2_leave_seconds(b.organization_id,b.employer_id,b.staff_id,d);
     if absence->>'fullDay'='true' and absence->>'source' is not null
       and private.attendance_v2_approved_actual_day_scope(b.organization_id,b.employer_id,b.office_id,
        b.staff_id,b.assignment_version,b.employment_version,d,p_mode,clock_timestamp()) is not null
       and private.has_attendance_v2_manual_day_evidence(b.organization_id,b.employer_id,b.office_id,b.staff_id,d,p_mode) is false
       and not exists(select from private.attendance_v2_visit_duty_declarations x
         where (x.employer_id,x.worker_id,x.work_date)=(b.employer_id,b.staff_id,d))
      then return '{}'::int8multirange;end if;
     return null;
   end if;
   if (m->>'multiple')::boolean then spans:=coalesce((m->>'spans')::int8multirange,'{}'::int8multirange);
   else
     source:=private.attendance_v2_approved_actual_day_snapshot(b.organization_id,b.employer_id,b.office_id,b.staff_id,
       b.assignment_version,b.employment_version,d,p_mode,clock_timestamp());
     if source->>'sourcePin' is distinct from m->>'pin' then return null;end if;
     select coalesce(range_agg(int8range((v->>'startSecond')::bigint,(v->>'endSecond')::bigint,'[)')),'{}'::int8multirange)
       into spans from jsonb_array_elements(source->'duties') x
       cross join lateral jsonb_array_elements(x->'evidence') v where v->>'kind' in ('confirmed-attendance','confirmed-task');
   end if;
   if (select coalesce(sum(upper(s)-lower(s)),0) from unnest(spans) s) is distinct from (m->>'workedSeconds')::bigint
    then return null; end if;
 else
   select s.person_id,a.legacy_staff_id into strict person,legacy
    from private.attendance_v2_identity_revisions a join private.attendance_v2_identity_staff s
     on (s.employer_id,s.staff_id)=(a.employer_id,a.staff_id) where a.version=b.assignment_version;
   source:=private.attendance_v2_complete_schedule_snapshot(b.organization_id,b.employer_id,b.office_id,b.staff_id,
     person,b.assignment_version,b.employment_version,legacy,d,d+1,p_mode);
   if source is null then return null;end if;
   select coalesce(range_agg(int8range(base+(v->>'startSecond')::bigint,base+(v->>'endSecond')::bigint,'[)')),'{}'::int8multirange)
     into spans from jsonb_array_elements(source#>'{days,0,intervals}') v;
   absence:=private.attendance_v2_leave_seconds(b.organization_id,b.employer_id,b.staff_id,d);
   if absence is null then return null;end if;
   if absence->>'source' is not null then
     select int8multirange(int8range(base+60*case a.unit when 'hour' then a.start_minute when 'pm' then e.half_boundary else 0 end,
       base+60*case a.unit when 'hour' then a.end_minute when 'am' then e.half_boundary else 1440 end,'[)'))
     into strict excused from private.attendance_v2_workflow_cases c
       join private.attendance_v2_leave_applications a using(ticket) join private.attendance_v2_leave_entitlements e using(entitlement_id)
       where c.source_version=(absence->>'source')::uuid;
     spans:=spans-excused;
   end if;
 end if;
 if spans <@ int8multirange(int8range(base,base+86400,'[)')) then return spans;end if;
 return null;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;

-- R08. Do the arithmetic on integer seconds. Check each average window
-- independently, even on a known single-month breach.
create function private.attendance_v2_agreement_checks(r private.attendance_v2_work_agreements,
 ot int,holiday int,history boolean)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare combined int:=ot+holiday;rolling int:=combined;annual int; special_count int;
 checks jsonb:='{}'::jsonb; prior int; special boolean;
begin
 if r.general_limits is true then
   checks:=jsonb_build_object('combined',combined>=360000);
   for months in 2..6 loop
     prior:=case when history then r.previous_combined[months-1] end;
     rolling:=rolling+prior;
     checks:=checks||jsonb_build_object('average'||months,rolling>months*288000);
   end loop;
 end if;
 if r.annual_from=r.period_from then annual:=ot;special_count:=0;
 elsif history and r.annual_from is not null then annual:=ot+r.year_overtime; special_count:=r.year_special_count;
 end if;
 if r.annual_cap is not null then checks:=checks||jsonb_build_object('annual',annual>r.annual_cap);end if;
 if r.overtime_cap is not null then
   special:=ot>r.overtime_cap and r.special_cap is not null;
   if special then
     checks:=checks||jsonb_build_object('procedure',r.special_procedure is null,
       'frequency',special_count+1>r.special_count_limit,'monthly',ot>r.special_cap);
   else checks:=checks||jsonb_build_object('monthly',ot>r.overtime_cap);end if;
 end if;
 return checks;
end $$;

create function private.attendance_v2_measure_work_agreement(r private.attendance_v2_work_agreements,
 today date,skip_plan date default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings;d date; spans int8multirange;
 rules jsonb; calendar jsonb; holiday boolean; elapsed int; worked int:=0; scheduled int:=0;
 regular int; weekly int; ot int:=0; holiday_seconds int:=0; past_ot int:=0; past_holiday int:=0;
 daily_cap int; weekly_cap int; week_start int;
 history boolean; missing_actual int:=0; missing_plan int:=0; complete boolean; target int;
 checked jsonb; actual_checks jsonb; held boolean; control boolean; actual_over boolean;
 previous_end bigint; rest int; run int:=0; longest int:=0; days_off int:=0; issues text[]:='{}'::text[];
begin
 if private.attendance_v2_work_agreement_current(r) is not true then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=r.binding_version;
 history:=r.opening_basis is not null and not exists(
   select from private.attendance_v2_dependency_receipts h where h.organization_id=r.organization_id
    and (h.employer_id=r.employer_id or h.employer_id is null) and (h.worker_id=r.worker_id or h.worker_id is null)
    and h.effect in ('time','mode') and h.captured_at>r.approved_at and h.effective_from<r.period_from
    and h.effective_until>least(r.annual_from,r.period_from-interval '6 months'));
 rules:=private.resolve_attendance_v2_ordinary_rule_version(r.organization_id,r.employer_id,b.office_id,r.worker_id,
   b.assignment_version,b.employment_version,r.period_from,r.period_until,r.mode_version);
 if rules->>'status'='resolved' and rules->>'regime'='ordinary' then
   daily_cap:=(rules->>'dailyLimitSeconds')::int; weekly_cap:=(rules->>'weeklyLimitSeconds')::int;
   week_start:=(rules->>'weekStartsOn')::int;
   if history then weekly:=r.week_regular;end if;
 end if;
 for d in select r.period_from+i from generate_series(0,r.period_until-r.period_from-1) i loop
   spans:=case when d=skip_plan and d>=today then '{}'::int8multirange
     else private.attendance_v2_limit_day(b,r.mode_version,d,today) end;
   if spans is null then
     if d<today then missing_actual:=missing_actual+1;else missing_plan:=missing_plan+1;end if;
     previous_end:=null;run:=0;weekly:=null;ot:=null;holiday_seconds:=null;
   else
     select coalesce(sum(upper(x)-lower(x)),0) into elapsed from unnest(spans) x;
     if d<today then worked:=worked+elapsed;else scheduled:=scheduled+elapsed;end if;
     if elapsed=0 then run:=0; days_off:=days_off+1;
     else
       run:=run+1;longest:=greatest(longest,run);
       if previous_end is not null then rest:=least(rest,lower(spans)-previous_end);end if;
       previous_end:=upper(spans);
     end if;
     if extract(dow from d)::int=week_start then weekly:=0;end if;
     calendar:=private.resolve_attendance_v2_holiday_calendar(r.organization_id,r.employer_id,b.office_id,r.worker_id,
       b.assignment_version,b.employment_version,d,d+1,r.mode_version);
     holiday:=case when calendar->>'status'='approved' and calendar->'ruleVersion'=rules->'ruleVersion'
       then (calendar#>>'{days,0,statutoryHoliday}')::boolean end;
     if elapsed>0 then
       if holiday is null or daily_cap is null then ot:=null; holiday_seconds:=null;
       elsif holiday then holiday_seconds:=holiday_seconds+elapsed;
       elsif weekly is null then ot:=null;
       else
         -- D and U are disjoint. Never count holiday hours in either.
         regular:=least(elapsed,daily_cap);
         ot:=ot+(elapsed-regular)+greatest(0,weekly+regular-weekly_cap);
         weekly:=least(weekly+regular,weekly_cap);
       end if;
     end if;
   end if;
   if d<today then past_ot:=ot;past_holiday:=holiday_seconds;end if;
 end loop;
 complete:=missing_actual+missing_plan=0;
 if complete and r.target_seconds is not null then
   target:=case when (worked+scheduled)*100>=r.target_seconds*r.second_percent then r.second_percent
    when (worked+scheduled)*100>=r.target_seconds*r.first_percent then r.first_percent else 0 end;
 end if;
 checked:=private.attendance_v2_agreement_checks(r,ot,holiday_seconds,history);
 actual_checks:=private.attendance_v2_agreement_checks(r,past_ot,past_holiday,history);
 held:=exists(select from jsonb_each(checked) x where x.value='null');
 control:=exists(select from jsonb_each(checked) x where x.value='true');
 actual_over:=exists(select from jsonb_each(actual_checks) x where x.value='true');
 if rest<r.minimum_rest then issues:=array_append(issues,'rest');end if;
 if longest>r.maximum_run then issues:=array_append(issues,'run');end if;
 if complete and days_off<r.minimum_off then issues:=array_append(issues,'days');end if;
 return jsonb_build_object('from',r.period_from,'until',r.period_until-1,
   'actual',case when missing_actual=0 then worked end,'plan',case when missing_plan=0 then scheduled end,
   'target',r.target_seconds,'reached',target,'missing',missing_actual+missing_plan,
   'overtime',ot,'holiday',holiday_seconds,'checks',checked,'actualExceeded',actual_over,
   'risk',issues,'serious',control or actual_over or cardinality(issues)>0,
   'hold',control and r.hold_excess,'incomplete',held or not complete or checked='{}');
end $$;

-- A positive, controlled agreement breach can hold only a shift which
-- contributes to it. Never block a correction removing work, actual entry,
-- report submission, a voluntary goal, or a missing indicator.
create function private.attendance_v2_check_agreed_schedule()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_schedule_proposals;r private.attendance_v2_work_agreements;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;after_plan jsonb;without_plan jsonb;
begin
 select * into strict p from private.attendance_v2_schedule_proposals where proposal_id=new.proposal_id;
 if p.work_date<today or p.source_snapshot->>'kind'='no-schedule' then return new;end if;
 for r in select * from private.attendance_v2_work_agreements a where
   (a.organization_id,a.employer_id,a.worker_id,a.binding_version,a.mode_version)
    =(p.organization_id,p.employer_id,p.worker_id,p.binding_version,p.mode_version)
    and a.hold_excess and a.active and p.work_date>=a.period_from and p.work_date<a.period_until loop
   after_plan:=private.attendance_v2_measure_work_agreement(r,today);
   if after_plan->>'hold'='true' then
     without_plan:=private.attendance_v2_measure_work_agreement(r,today,p.work_date);
     if exists(select from jsonb_each(after_plan->'checks') x where x.value='true'
         and without_plan->'checks'->x.key is distinct from 'true'::jsonb)
       or (after_plan->>'overtime')::int>(without_plan->>'overtime')::int and exists(
           select from jsonb_each(after_plan->'checks') x where x.value='true' and x.key in ('annual','monthly','frequency','procedure'))
       or (after_plan->>'holiday')::int+(after_plan->>'overtime')::int>
           (without_plan->>'holiday')::int+(without_plan->>'overtime')::int and exists(
           select from jsonb_each(after_plan->'checks') x where x.value='true' and (x.key='combined' or x.key like 'average%'))
       then raise check_violation using message='attendance_v2_agreement_excess';end if;
   end if;
 end loop;
 return new;
end $$;
create trigger check_agreed_schedule after insert on private.attendance_v2_schedule_versions
 for each row execute function private.attendance_v2_check_agreed_schedule();

-- Extend the existing fixed, non-sensitive notification templates.
CREATE OR REPLACE FUNCTION private.create_notification(
  p_user_id uuid, p_organization_id uuid, p_event_type text,
  p_resource_id uuid DEFAULT NULL, p_actor_id uuid DEFAULT NULL, p_dedupe_key uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  templates constant jsonb := $notification_templates${
  "report.submitted": {
    "category": "action_required",
    "priority": "high",
    "title": "記録の承認待ち",
    "content": "提出された記録を確認してください。",
    "resourceType": "report",
    "linkUrl": "/app/reports"
  },
  "report.approved": {
    "category": "info",
    "priority": "normal",
    "title": "記録が承認されました",
    "content": "提出した記録が承認されました。",
    "resourceType": "report",
    "linkUrl": "/app/reports"
  },
  "report.remanded": {
    "category": "action_required",
    "priority": "high",
    "title": "記録が差し戻されました",
    "content": "内容を確認して修正してください。",
    "resourceType": "report",
    "linkUrl": "/app/reports"
  },
  "deletion_request.created": {
    "category": "action_required",
    "priority": "high",
    "title": "削除申請の確認待ち",
    "content": "削除申請を確認してください。",
    "resourceType": "deletion_request",
    "linkUrl": "/app/reports/deletion-requests"
  },
  "deletion_request.approved": {
    "category": "info",
    "priority": "normal",
    "title": "削除申請が承認されました",
    "content": "申請の結果を確認してください。",
    "resourceType": "deletion_request",
    "linkUrl": "/app/reports/deletion-requests"
  },
  "deletion_request.rejected": {
    "category": "action_required",
    "priority": "high",
    "title": "削除申請が却下されました",
    "content": "申請の結果を確認してください。",
    "resourceType": "deletion_request",
    "linkUrl": "/app/reports/deletion-requests"
  },
  "shift.assigned": {
    "category": "info",
    "priority": "normal",
    "title": "シフトが割り当てられました",
    "content": "担当シフトを確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.unassigned": {
    "category": "action_required",
    "priority": "normal",
    "title": "シフトの担当が解除されました",
    "content": "担当シフトの変更を確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.time_changed": {
    "category": "action_required",
    "priority": "high",
    "title": "シフトの時間が変更されました",
    "content": "変更後のシフトを確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.cancelled": {
    "category": "action_required",
    "priority": "high",
    "title": "シフトが中止されました",
    "content": "担当シフトの変更を確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "shift.reopened": {
    "category": "action_required",
    "priority": "high",
    "title": "シフトが再開されました",
    "content": "担当シフトの変更を確認してください。",
    "resourceType": "shift",
    "linkUrl": "/app/shifts/my"
  },
  "google_calendar.sync_failed": {
    "category": "warning",
    "priority": "high",
    "title": "Googleカレンダーの同期に失敗しました",
    "content": "未同期のシフトを確認してください。",
    "resourceType": null,
    "linkUrl": "/app/shifts/manage"
  },
  "backup.failed": {
    "category": "warning",
    "priority": "critical",
    "title": "バックアップに失敗しました",
    "content": "バックアップの状態を確認してください。",
    "resourceType": null,
    "linkUrl": "/app/backup"
  },
  "account.permissions_changed": {
    "category": "action_required",
    "priority": "normal",
    "title": "権限が変更されました",
    "content": "事業所で利用できる機能が変更されました。",
    "resourceType": "account",
    "linkUrl": null
  },
  "account.removed_from_organization": {
    "category": "action_required",
    "priority": "high",
    "title": "事業所の所属が解除されました",
    "content": "この事業所へのアクセス権がなくなりました。",
    "resourceType": "account",
    "linkUrl": null
  },
  "business.pending_reports": {
    "category": "action_required",
    "priority": "normal",
    "title": "未承認の記録があります",
    "content": "未承認の記録を確認してください。",
    "resourceType": null,
    "linkUrl": "/app/reports"
  },
  "business.unassigned_shifts": {
    "category": "action_required",
    "priority": "normal",
    "title": "未割当のシフトがあります",
    "content": "担当が未割当のシフトを確認してください。",
    "resourceType": null,
    "linkUrl": "/app/shifts/manage"
  },
  "attendance.pending": {
    "category": "action_required",
    "priority": "high",
    "title": "勤怠の確認依頼",
    "content": "期限までに未確認の申告を確認してください。",
    "resourceType": "attendance",
    "linkUrl": "/app/attendance-v2/initial-reviews/deadlines"
  },
  "attendance.handoff": {
    "category": "action_required",
    "priority": "high",
    "title": "勤怠の代替確認依頼",
    "content": "期限が近づいています。未確認の申告と対応手続きを確認してください。",
    "resourceType": "attendance",
    "linkUrl": "/app/attendance-v2/initial-reviews/deadlines"
  },
  "attendance.limit": {
    "category": "warning",
    "priority": "high",
    "title": "勤務時間の確認",
    "content": "勤務時間に確認が必要な項目があります。現在の担当範囲を確認してください。",
    "resourceType": "attendance",
    "linkUrl": "/app/attendance-v2/work-limits"
  }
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


-- #510. Check the recipient independently, including service-side delivery.
-- Browser reads additionally pin the active #510 session on the same scope.
create function private.attendance_v2_limit_audience(r private.attendance_v2_work_agreements,
 receiver uuid,browser boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); today date:=(t at time zone 'Asia/Tokyo')::date;
 legacy uuid; employee uuid; label text; person uuid; own_pin bigint;
 g private.attendance_v2_privilege_events;
begin
 if receiver is null or (browser and receiver is distinct from auth.uid())
   or not private.attendance_v2_ordinary_active_member(r.organization_id,receiver,t)
   or private.attendance_v2_work_agreement_current(r) is not true then return null;end if;
 select s.id,s.user_id,s.name,st.person_id into strict legacy,employee,label,person
 from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_identity_staff st on (st.employer_id,st.staff_id)=(b.employer_id,b.staff_id)
 join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
 join private.attendance_v2_identity_revisions e on e.version=b.employment_version
 join public.staffs s on (s.id,s.organization_id)=(a.legacy_staff_id,b.organization_id)
 where b.version=r.binding_version and s.deleted_at is null and s.archived_at is null
  and a.effective_from<=r.period_from and (a.effective_until is null or a.effective_until>=r.period_until)
  and e.effective_from<=r.period_from and (e.effective_until is null or e.effective_until>=r.period_until);
 if employee=receiver then
   select v.grant_version into strict own_pin from private.attendance_v2_self_read_grants v
    join public.organization_members m on (m.organization_id,m.user_id,m.id)=(v.organization_id,v.actor_id,v.membership_id)
    where (v.organization_id,v.actor_id,v.staff_id)=(r.organization_id,receiver,legacy) and v.revoked_at is null;
   if (browser and private.attendance_v2_actual_source_self_pin(r.organization_id,r.mode_version,own_pin,t)
        is distinct from legacy)
     or private.resolve_attendance_v2_identity_person_at(r.employer_id,r.worker_id,receiver,t)->>'personId'
       is distinct from person::text then return null;end if;
   return jsonb_build_object('worker',null,'grantPin',own_pin);
 end if;
 select v.* into strict g from private.attendance_v2_privilege_events v where
    (v.organization_id,v.employer_id,v.mode_version,v.binding_version,v.kind,v.operation,v.relation,v.holder_actor_id,v.subject_person_id)
      =(r.organization_id,r.employer_id,r.mode_version,r.binding_version,'grant','attendance-view-detail','other',receiver,person)
    and v.active and v.holder_person_id<>person and v.holder_staff_id<>r.worker_id and v.recorded_at<=t
    and v.scope_from<=r.period_from and v.scope_until>=r.period_until and private.attendance_v2_review_issuer(v,t)
    and private.attendance_v2_privilege_bootstrap_assignment(r.organization_id,r.employer_id,v.holder_staff_id,receiver,t,false) is not null;
 if browser and private.attendance_v2_privilege_read_candidate(r.organization_id,r.employer_id,g.version,
    r.binding_version,'attendance-view-detail','other',r.period_from,r.period_until,r.mode_version,today) is null then return null;end if;
 return jsonb_build_object('worker',coalesce(nullif(btrim(label),''),'担当職員'),'grantPin',g.version);
exception when no_data_found or too_many_rows then return null;
end $$;

create function public.read_attendance_v2_work_warnings(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r private.attendance_v2_work_agreements; audience jsonb; report jsonb; items jsonb:='[]'::jsonb;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 if p_org is null or private.attendance_v2_manual_revision_browser(p_org) is not true then return null;end if;
 for r in select a.* from private.attendance_v2_work_agreements a
   where a.organization_id=p_org and a.active and a.period_from<=today and a.period_until>today-31
   and (exists(select from private.attendance_v2_privilege_events v where v.binding_version=a.binding_version
        and v.holder_actor_id=auth.uid() and v.operation='attendance-view-detail')
    or exists(select from private.attendance_v2_self_read_grants v
        join private.attendance_v2_identity_revisions i on i.legacy_staff_id=v.staff_id
        join private.attendance_v2_privilege_bindings b on b.assignment_version=i.version
        where b.version=a.binding_version and (v.organization_id,v.actor_id)=(p_org,auth.uid()) and v.revoked_at is null))
   order by a.employer_id,a.period_from desc,a.worker_id
 loop
   perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for no key update;
   audience:=private.attendance_v2_limit_audience(r,auth.uid(),true);
   if audience is null then continue;end if;
   report:=private.attendance_v2_measure_work_agreement(r,today);
   if report is null or (r.period_until<=today and report->>'serious'<>'true') then continue;end if;
   if private.attendance_v2_limit_audience(r,auth.uid(),true) is distinct from audience
      or report is distinct from private.attendance_v2_measure_work_agreement(r,today)
      or private.attendance_v2_limit_audience(r,auth.uid(),true) is distinct from audience then return null;end if;
   if report->>'serious'='true' then
     perform private.create_notification(auth.uid(),p_org,'attendance.limit',null,null,r.agreement_id);
   end if;
   items:=items||jsonb_build_array(report||(audience-'grantPin'));
 end loop;
 if private.attendance_v2_manual_revision_browser(p_org) is not true or today<>(clock_timestamp() at time zone 'Asia/Tokyo')::date
   then raise check_violation;end if;
 if jsonb_array_length(items)>0 then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.work_limits.read','attendance_v2_work_limits',p_org::text,auth.jwt()->>'session_id','success');
 end if;
 return items;
exception when no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function public.read_attendance_v2_work_warnings(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_work_warnings(uuid) to authenticated;

-- Reuse the bounded #455 worker. Readback is always live even when a
-- payroll period isn't configured. Delivery is in-app only, with a single
-- generic message per user/agreement. Reading it never resolves the cause.
create function private.attendance_v2_limit_reminders()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_work_agreements; receiver uuid;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 for r in select a.* from private.attendance_v2_work_agreements a join private.attendance_v2_contract_periods p
   on (a.organization_id,a.employer_id,a.worker_id,a.mode_version)=(p.organization_id,p.employer_id,p.worker_id,p.mode_version)
   and p.period_start<a.period_until and a.period_from<p.period_end
   where p.period_id=new.period_id and a.active and a.period_from<=today and a.period_until>today-31
 loop
   if private.attendance_v2_measure_work_agreement(r,today)->>'serious'='true' then
     for receiver in select v.holder_actor_id from private.attendance_v2_privilege_events v
       where v.binding_version=r.binding_version and v.operation='attendance-view-detail'
       union select g.actor_id from private.attendance_v2_self_read_grants g
       join private.attendance_v2_identity_revisions i on i.legacy_staff_id=g.staff_id
       join private.attendance_v2_privilege_bindings b on b.assignment_version=i.version
       where b.version=r.binding_version and g.organization_id=r.organization_id and g.revoked_at is null
     loop
       if private.attendance_v2_limit_audience(r,receiver,false) is not null then
         perform private.create_notification(receiver,r.organization_id,'attendance.limit',null,null,r.agreement_id);
       end if;
     end loop;
   end if;
 end loop;
 return new;
end $$;
do $$begin
 if to_regclass('private.attendance_v2_period_observations') is not null then
   create trigger working_time_reminders after insert on private.attendance_v2_period_observations
     for each row execute function private.attendance_v2_limit_reminders();
 end if;
end$$;
revoke all on function
 private.attendance_v2_work_agreement_changed(),
 private.attendance_v2_work_agreement_current(private.attendance_v2_work_agreements),
 private.attendance_v2_limit_day(private.attendance_v2_privilege_bindings,bigint,date,date),
 private.attendance_v2_agreement_checks(private.attendance_v2_work_agreements,int,int,boolean),
 private.attendance_v2_measure_work_agreement(private.attendance_v2_work_agreements,date,date),
 private.attendance_v2_check_agreed_schedule(),
 private.attendance_v2_limit_audience(private.attendance_v2_work_agreements,uuid,boolean),
 private.attendance_v2_limit_reminders()
 from public,anon,authenticated,service_role,mcp_import;
