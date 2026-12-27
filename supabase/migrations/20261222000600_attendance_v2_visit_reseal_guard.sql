-- #291/#292. Reopening binds exactly one corrected day to the entire
-- month (#411). Protect that manifest until reseal, as #262 does for
-- manual corrections. The restriction is on V2 visit duty writes only.
create function private.attendance_v2_guard_visit_reseal(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint
) returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  -- #391/#392 take this lock after authorization. Keep the same order
  -- for all inserts. A new statement after the wait sees the latest head.
  perform 1 from private.attendance_v2_identity_employers x
    where x.employer_id=p_employer for no key update;
  if not found or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise check_violation using message='attendance visit write unavailable';
  end if;
  if exists(
    select 1 from private.attendance_v2_close_heads h
    join private.attendance_v2_month_reopen_events e on
      (e.reopened_head_version,e.organization_id,e.worker_id,e.period_start,e.period_end_exclusive)=
      (h.head_version,h.organization_id,h.staff_id,h.period_start,h.period_end_exclusive)
    where (h.organization_id,h.staff_id,h.close_kind,h.state)=(p_org,p_worker,'attendance','reopened')
      and (e.employer_id,e.office_id,e.mode_version)=(p_employer,p_office,p_mode)
      and p_day>=e.period_start and p_day<e.period_end_exclusive
  ) then
    -- #391/#392 map this to held. Do not skip the row with RETURN NULL:
    -- the RPC must not proceed to the success audit.
    raise check_violation using message='attendance visit month awaiting reseal';
  end if;
end $$;

create function private.attendance_v2_guard_visit_declaration()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform private.attendance_v2_guard_visit_reseal(new.organization_id,new.employer_id,new.office_id,
    new.worker_id,new.work_date,new.mode_version);
  return new;
end $$;

create function private.attendance_v2_guard_visit_review()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  -- Both confirmation and return use the immutable declaration's scope.
  perform private.attendance_v2_guard_visit_reseal(d.organization_id,d.employer_id,d.office_id,
    d.worker_id,d.work_date,d.mode_version)
    from private.attendance_v2_visit_duty_declarations d
    where (d.declaration_id,d.organization_id)=(new.declaration_id,new.organization_id);
  if not found then raise check_violation using message='attendance change source scope mismatch'; end if;
  return new;
end $$;

revoke all on function private.attendance_v2_guard_visit_reseal(uuid,uuid,uuid,uuid,date,bigint),
  private.attendance_v2_guard_visit_declaration(),private.attendance_v2_guard_visit_review()
  from public,anon,authenticated,service_role,mcp_import;

create trigger attendance_v2_visit_reseal_guard before insert
  on private.attendance_v2_visit_duty_declarations for each row execute function private.attendance_v2_guard_visit_declaration();
create trigger attendance_v2_visit_reseal_guard before insert
  on private.attendance_v2_visit_duty_reviews for each row execute function private.attendance_v2_guard_visit_review();
