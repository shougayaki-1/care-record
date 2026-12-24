-- #301/#305/#510: a minimal, scoped task entry point for the existing
-- verification-only ordinary-payroll workflow. Never a calculation, issue,
-- permission publisher, payment, or source classification mechanism.
create function public.list_attendance_v2_ordinary_payroll_tasks(p_organization_id uuid,p_period_start date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); at_read timestamptz; day date; candidates uuid[];
  c private.attendance_v2_ordinary_payroll_cases%rowtype; candidate uuid; seen jsonb; fresh jsonb;
  stage text; label text; label_count bigint; cards jsonb:='[]'::jsonb;
  denied constant jsonb:='{"status":"denied"}'::jsonb;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_organization_id is null or p_period_start is null or not pg_catalog.isfinite(p_period_start)
    or extract(day from p_period_start)<>1 then return denied; end if;
  at_read:=pg_catalog.clock_timestamp(); day:=(at_read at time zone 'Asia/Tokyo')::date;
  if not private.attendance_v2_privilege_session_at(at_read)
    or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
    then return denied; end if;

  -- Bound the candidate set using the actor's actual payroll operation
  -- grants, not an organization-wide roster or case lookup. This is only a
  -- cheap prefilter; the existing native case reader is the authority.
  select pg_catalog.array_agg(q.case_id order by q.case_id) into candidates from (
    select w.case_id from private.attendance_v2_ordinary_payroll_cases w
    where (w.organization_id,w.period_start)=(p_organization_id,p_period_start)
     and exists(select 1 from private.attendance_v2_privilege_events e
       where (e.organization_id,e.employer_id,e.binding_version,e.mode_version,e.holder_actor_id)
         =(w.organization_id,w.employer_id,w.binding_version,w.mode_version,actor)
       and e.kind='grant' and e.active and e.relation='other'
       and e.operation in ('payroll-view-simulation','payroll-export-formal','payroll-retrieve-output')
       and e.scope_from<=w.period_start and e.scope_until>=w.period_end
       and e.valid_from<=day and e.valid_until>day
       and not exists(select 1 from private.attendance_v2_privilege_events later where later.replaces_version=e.version))
    order by w.case_id limit 41
  ) q;
  -- Never silently present a truncated/partial task list, nor reveal the
  -- count of prefiltered cases. A large month is a generic bounded hold.
  if candidates is null or pg_catalog.cardinality(candidates)>40 then return denied; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
    (select w.employer_id from private.attendance_v2_ordinary_payroll_cases w where w.case_id=any(candidates))
    order by e.employer_id for share;
  foreach candidate in array candidates loop
    select * into strict c from private.attendance_v2_ordinary_payroll_cases w
      where (w.organization_id,w.period_start,w.case_id)=(p_organization_id,p_period_start,candidate);
    seen:=public.read_attendance_v2_ordinary_payroll(p_organization_id,candidate);
    if seen->>'status' not in ('unfinalized','finalized') or (seen->>'caseId')::uuid is distinct from candidate
      then continue; end if;
    stage:=case
      when seen->'decision'->>'stage' in ('review','finalize','release') then seen->'decision'->>'stage'
      when seen->'canIssue'='true'::jsonb then 'issue'
      when pg_catalog.jsonb_typeof(seen->'downloadableIssuanceId')='string' then 'retrieve'
      when seen->'adjustmentAvailable'='true'::jsonb then 'adjustment'
      when pg_catalog.jsonb_typeof(seen->'amount')='object' then 'view'
      else null end;
    if stage is null then continue; end if;
    -- Display only the already-scoped subject label pinned by the signed
    -- setup receipt. It is a display label, never the selection key.
    -- No source IDs, actor names, grant versions, amounts, or issuance IDs.
    select count(*),min(d.participants->'subject'->>'label') into label_count,label
      from private.attendance_v2_ordinary_payroll_setup_receipts r
      join private.attendance_v2_ordinary_payroll_setup_cases d on d.decision_id=r.decision_id
      where (r.organization_id,r.binding_version,r.payroll_version,r.rate_version,
        d.organization_id,d.employer_id,d.office_id,d.staff_id,d.scope_from,d.scope_until)
       =(c.organization_id,c.binding_version,c.payroll_version,c.rate_version,
         c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end);
    if label_count<>1 or label is null or char_length(label) not between 1 and 120 or label~'[[:cntrl:]]' then continue; end if;
    fresh:=public.read_attendance_v2_ordinary_payroll(p_organization_id,candidate);
    if fresh is distinct from seen then continue; end if;
    cards:=cards||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
       'caseId',candidate,'workerLabel',label,'periodStart',p_period_start,'stage',stage,
       'expiresAt',case when stage in ('review','finalize','release') then seen->'decision'->'expiresAt' else null::jsonb end));
  end loop;
  -- Re-enter the session/active-workspace boundary before disclosure. The
  -- same employer/session locks from the native reader are retained.
  at_read:=pg_catalog.clock_timestamp();
  if (at_read at time zone 'Asia/Tokyo')::date<>day then return denied; end if;
  select coalesce(pg_catalog.jsonb_agg(q.card order by q.n),'[]'::jsonb) into cards
    from pg_catalog.jsonb_array_elements(cards) with ordinality q(card,n)
    where q.card->>'expiresAt' is null or (q.card->>'expiresAt')::timestamptz>at_read;
  if cards='[]'::jsonb or not private.attendance_v2_privilege_session_at(at_read)
    or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
    then return denied; end if;
  return pg_catalog.jsonb_build_object('status','ready','tasks',cards);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return denied;
end
$$;
revoke all on function public.list_attendance_v2_ordinary_payroll_tasks(uuid,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_ordinary_payroll_tasks(uuid,date) to authenticated;
