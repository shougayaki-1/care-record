-- #293, #292. The accelerated local reader must never supply a local
-- subset of an employer-wide closing. Keep its original checks for all
-- other contracts. Combined contracts use both signed, privately verified
-- months and recheck both role contexts on either side of a paired write.
alter function private.attendance_v2_interval_snapshot(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb,private.attendance_v2_contract_periods,boolean)
 rename to attendance_v2_local_paired_interval;

create function private.attendance_v2_interval_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods,p_paired boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 left_id uuid; left_ctx jsonb; snap jsonb; expiry timestamptz; stamp timestamptz;
 first_read date:=date_trunc('month',r.period_start::timestamp)::date;
 last_read date:=(ctx->>'periodEndExclusive')::date;
 observed jsonb;
begin
 select a.valid_until into expiry from private.attendance_v2_combined_payroll a
  where (a.mandate_id,a.organization_id)=(t.mandate_id,s.organization_id) for share;
 if not found or p_paired is not true then
  return private.attendance_v2_local_paired_interval(t,s,ctx,parties,r,p_paired);
 end if;
 left_id:=private.attendance_v2_interval_left_case(s,r.period_start,(ctx->>'periodStart')::date);
 left_ctx:=private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id);
 if left_ctx is null or expiry<=clock_timestamp() then return null;end if;
 stamp:=least(expiry,t.valid_until,(ctx->>'expiresAt')::timestamptz,(left_ctx->>'expiresAt')::timestamptz);
 observed:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   first_read,last_read,'payroll');
 if observed->>'status' is distinct from 'observed' then return null;end if;
 snap:=private.attendance_v2_interval_snapshot(t,s,ctx,parties,r);
 if snap is null or snap#>'{frame,months,0,caseId}' is distinct from to_jsonb(left_id)
  or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,(ctx->>'caseId')::uuid) is distinct from ctx
  or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id) is distinct from left_ctx
  or private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,
      first_read,last_read,'payroll') is distinct from observed
  or clock_timestamp()>=stamp then return null;end if;
 return snap||jsonb_build_object('_deadline',stamp,'_readerPin',
   private.attendance_v2_month_close_hash(jsonb_build_array(left_ctx,ctx,observed->'pin',snap->'frame',snap->'dependencies')));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_interval_snapshot(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb,private.attendance_v2_contract_periods,boolean),
 private.attendance_v2_local_paired_interval(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb,private.attendance_v2_contract_periods,boolean)
 from public,anon,authenticated,service_role,mcp_import;
