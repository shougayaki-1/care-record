-- #291. Do not signal other days' draft activity to a daily reviewer
-- reading a completed decision. Only the worker or a live review can
-- need a new decision. Keep #262's actual re-open protection unchanged.
create or replace function private.attendance_v2_manual_reseal_in_progress(s private.attendance_v2_manual_initial_submissions)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_month_reopen_events e
    join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
    where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.mode_version)
      =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.mode_version)
      and s.work_date>=e.period_start and s.work_date<e.period_end_exclusive)
    or case when s.actor_id=auth.uid() or (
        select e.action='submit' from private.attendance_v2_manual_revision_events e
        where e.initial_revision=s.revision order by e.version desc limit 1
      ) then private.attendance_v2_correction_waits_for_month(
        s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version)
      else false end
$$;

-- #630 explicitly requires a complete, unchanged V1 observation on
-- every returned draft. Avoid accepting an unsealable successor. The
-- original direct correction path still permits a newly approved V1
-- source, and before the first seal a partial draft remains possible.
create function private.attendance_v2_visit_correction_source_held(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint,
  p_binding bigint,p_observed boolean,p_source text
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  sealed jsonb;
  origin private.attendance_v2_visit_duty_declarations%rowtype;
begin
  select a.days->(p_day-a.period_start) into sealed
    from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h
      on (h.active_result_version,h.last_sealed_result_version,h.head_version,h.organization_id,h.staff_id,
          h.period_start,h.period_end_exclusive)=
         (a.result_version,a.result_version,a.head_version,a.organization_id,a.worker_id,
          a.period_start,a.period_end_exclusive)
    where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_mode)
      and h.close_kind='attendance' and h.state='finalized'
      and p_day>=a.period_start and p_day<a.period_end_exclusive;
  if not found then return false; end if;
  if p_observed is not true or p_source is null
    or sealed->>'day' is distinct from p_day::text or sealed->>'sourceKind' is distinct from 'visit-duty'
  then return true; end if;

  select d.* into origin from private.attendance_v2_visit_duty_declarations d
    join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version,d.binding_version)=
      (p_org,p_employer,p_office,p_worker,p_day,p_mode,p_binding)
      and d.revision=(sealed->>'sourceRevision')::bigint and r.revision=(sealed->>'approvedRevision')::bigint
      and d.source_observed and r.outcome='confirmed' and r.source_pin=d.source_pin;
  if not found then return true; end if;

  return exists(
    select 1 from private.attendance_v2_visit_duty_declarations d
    left join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)=
      (p_org,p_employer,p_office,p_worker,p_day) and d.revision>origin.revision
      and (not d.source_observed or origin.source_pin<>p_source or d.source_pin<>p_source
        or (d.binding_version,d.mode_version,d.evidence_pins) is distinct from
           (p_binding,p_mode,origin.evidence_pins)
        or r.source_pin is distinct from p_source or r.evidence_pins is distinct from d.evidence_pins
        or r.outcome is distinct from 'returned'
        or (r.reason in ('incomplete','classification-unclear')) is not true)
  );
exception when data_exception then return true;
end $$;

create or replace function private.attendance_v2_guard_visit_declaration()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform private.attendance_v2_guard_visit_reseal(new.organization_id,new.employer_id,new.office_id,
    new.worker_id,new.work_date,new.mode_version);
  if private.attendance_v2_correction_waits_for_month(new.organization_id,new.employer_id,new.office_id,
    new.worker_id,new.work_date,new.mode_version)
    or private.attendance_v2_visit_correction_source_held(new.organization_id,new.employer_id,new.office_id,
      new.worker_id,new.work_date,new.mode_version,new.binding_version,new.source_observed,new.source_pin) then
    raise check_violation using message='attendance visit month awaiting reseal';
  end if;
  return new;
end $$;

create or replace function public.read_attendance_v2_own_visit_duty_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;s jsonb;source jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;
 old private.attendance_v2_visit_duty_declarations%rowtype;current_view jsonb;prior_view jsonb;waiting boolean;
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
 -- The existing #391 read holds a shared lock on the employer. Never
 -- disclose why a grant is absent to a reader without submission rights.
 waiting:=s is not null and (private.attendance_v2_correction_waits_for_month(p_organization_id,
  (v->>'employer')::uuid,(v->>'office')::uuid,(v->>'worker')::uuid,p_work_date,(v->>'mode')::bigint)
  or private.attendance_v2_visit_correction_source_held(p_organization_id,(s->>'employer')::uuid,
   (s->>'office')::uuid,(s->>'worker')::uuid,p_work_date,(s->>'mode')::bigint,(s->>'binding')::bigint,
   source->>'status'='observed',source->>'revisionPin'));
 if private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false) is distinct from v
  or (s is not null and private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false) is distinct from s)
  or source is distinct from private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp())
  or private.attendance_v2_visit_duty_head(v,p_work_date) is distinct from d
  or private.attendance_v2_visit_duty_projection(d,source,false) is distinct from current_view then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'modeVersion',(v->>'mode')::bigint,'viewGrant',(v->>'grant')::bigint,
  'submitGrant',case when not waiting then (s->>'grant')::bigint end,'source',source,'current',current_view,'previousConfirmed',prior_view)
  ||case when waiting then '{"heldForReseal":true}'::jsonb else '{}'::jsonb end;
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

revoke all on function private.attendance_v2_visit_correction_source_held(uuid,uuid,uuid,uuid,date,bigint,bigint,boolean,text),
  private.attendance_v2_manual_reseal_in_progress(private.attendance_v2_manual_initial_submissions),
  private.attendance_v2_guard_visit_declaration(),
  public.read_attendance_v2_own_visit_duty_day(uuid,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_visit_duty_day(uuid,date) to authenticated;
