-- #304 / #281 Q25 R07: comparison for one explicitly authorized current
-- ordinary-payroll verification case only. The trial uses only its already
-- visible exact seconds/rate and a user-provided hypothetical hourly rate.
-- No other people/tenants, aggregate subtraction, hidden components,
-- legal/rounding guesses, setting change, persist/finalize/issue/pay.
create function private.attendance_v2_ordinary_payroll_trial_context(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype;
  v jsonb;s jsonb;amount jsonb; r private.attendance_v2_ordinary_payroll_results%rowtype;
begin
 c:=private.attendance_v2_ordinary_payroll_lock(p_org,p_case,false);
 if c.case_id is null then return null; end if;
 v:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
 s:=private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate');
 if v is null or s is null or v->>'personId' is distinct from s->>'personId' then return null; end if;
 amount:=private.attendance_v2_ordinary_payroll_line(c);
 if amount is null then return null; end if;
 select * into r from private.attendance_v2_ordinary_payroll_results w where w.case_id=c.case_id;
 if found and (r.close_result_version,r.rate_version,r.worked_seconds,r.hourly_yen,r.gross_yen) is distinct from
   (c.close_result_version,c.rate_version,(amount->>'confirmedWorkedSeconds')::integer,(amount->>'hourlyYen')::integer,(amount->>'grossYen')::bigint)
   then return null; end if;
 if private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from v
  or private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate') is distinct from s
  or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount
  or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
 return pg_catalog.jsonb_build_object('caseId',c.case_id,'periodStart',c.period_start,
  'attendanceCloseVersion',c.close_result_version,'rateRevision',c.rate_version,'current',amount);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

-- Gate the comparison route separately from the ordinary result page. A
-- current view grant alone is insufficient even for this dedicated context.
create function public.read_attendance_v2_ordinary_payroll_trial(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb;
begin
 ctx:=private.attendance_v2_ordinary_payroll_trial_context(p_organization_id,p_case_id);
 if ctx is null then return '{"status":"denied"}'::jsonb; end if;
 return '{"status":"ready","verificationOnly":true}'::jsonb||ctx;
end $$;

-- The explicit alternative is applied to visible seconds only. A comparison
-- result contains no information not already authorized or supplied by the
-- actor. No rate rounding, automatic default or inferred source.
create function public.preview_attendance_v2_ordinary_payroll_trial(
 p_organization_id uuid,p_case_id uuid,p_expected_close_version bigint,p_expected_rate_version bigint,p_candidate_hourly_yen integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; checked jsonb; seconds integer; current_gross bigint;numerator bigint;candidate_gross bigint;
begin
 if p_candidate_hourly_yen is null or p_candidate_hourly_yen not between 1 and 1000000
  or p_expected_close_version is null or p_expected_rate_version is null then return '{"status":"held"}'::jsonb; end if;
 ctx:=private.attendance_v2_ordinary_payroll_trial_context(p_organization_id,p_case_id);
 if ctx is null then return '{"status":"denied"}'::jsonb; end if;
 if (ctx->>'attendanceCloseVersion')::bigint is distinct from p_expected_close_version
  or (ctx->>'rateRevision')::bigint is distinct from p_expected_rate_version then return '{"status":"held"}'::jsonb; end if;
 seconds:=(ctx->'current'->>'confirmedWorkedSeconds')::integer;current_gross:=(ctx->'current'->>'grossYen')::bigint;
 if seconds is null or seconds not between 1 and 2678400 or current_gross is null or current_gross not between 1 and 744000000 then return '{"status":"held"}'::jsonb; end if;
 numerator:=seconds::bigint*p_candidate_hourly_yen::bigint;
 if numerator%3600<>0 then return '{"status":"held"}'::jsonb; end if;
 candidate_gross:=numerator/3600;
 if candidate_gross not between 1 and 744000000 then return '{"status":"held"}'::jsonb; end if;
 checked:=private.attendance_v2_ordinary_payroll_trial_context(p_organization_id,p_case_id);
 if checked is distinct from ctx then return '{"status":"held"}'::jsonb; end if;
 return pg_catalog.jsonb_build_object('status','compared','verificationOnly',true,
   'candidateHourlyYen',p_candidate_hourly_yen,'candidateGrossYen',candidate_gross,'grossDifferenceYen',candidate_gross-current_gross)||ctx;
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;
revoke all on function private.attendance_v2_ordinary_payroll_trial_context(uuid,uuid),
 public.read_attendance_v2_ordinary_payroll_trial(uuid,uuid),
 public.preview_attendance_v2_ordinary_payroll_trial(uuid,uuid,bigint,bigint,integer)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_payroll_trial(uuid,uuid),
 public.preview_attendance_v2_ordinary_payroll_trial(uuid,uuid,bigint,bigint,integer) to authenticated;
