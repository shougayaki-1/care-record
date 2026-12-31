-- #281/#292. Private pass for a transaction that verifies the complete
-- snapshot, permissions, frame pins and deadlines before AND after writing.
-- The native time frame already validates its seals, grants and adjacent
-- observations. Do not rebuild it four times for a single transition.
create function private.attendance_v2_interval_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods,p_paired boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 boundary date:=(ctx->>'periodStart')::date; left_id uuid; left_ctx jsonb; card jsonb; source jsonb; master jsonb;
 receipts jsonb:='[]'::jsonb; frames jsonb:='[]'::jsonb; evidence jsonb; money jsonb:='[]'::jsonb;
 env jsonb; pair jsonb; frame jsonb; deps jsonb; amount jsonb; lines jsonb; paid bigint; sealed bigint;
 observed jsonb; reader jsonb; first_read date; last_read date; read_until timestamptz; archived jsonb;
begin
 -- All independent reads keep the original two-pass native candidate.
 if p_paired is not true then return private.attendance_v2_interval_snapshot(t,s,ctx,parties,r);end if;
 if t.calculation is distinct from 'ordinary' or r.period_start>=boundary or r.period_end<=boundary
    or r.period_end>(ctx->>'periodEndExclusive')::date or r.terms_pin is null
    or r.mandate_id is distinct from t.mandate_id then return null;end if;
 left_id:=private.attendance_v2_interval_left_case(s,r.period_start,boundary);
 left_ctx:=private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id);
 if left_ctx is null or
  (left_ctx->'bindingVersion',left_ctx->'contractId',left_ctx->'staffId',left_ctx->'employerId',left_ctx->'officeId',left_ctx->'payrollVersion')
  is distinct from (ctx->'bindingVersion',ctx->'contractId',ctx->'staffId',ctx->'employerId',ctx->'officeId',ctx->'payrollVersion')
 then return null;end if;
 source:=private.resolve_attendance_v2_payroll_contract_source(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,r.period_start,r.period_end,t.source_id);
 master:=private.resolve_attendance_v2_payroll_item_master(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,r.period_start,r.period_end,t.master_id);
 if source->>'sourceKind' is distinct from 'internal' or master is null
   or private.attendance_v2_ordinary_rounding_projection(master,'internal') is null then return null;end if;
 first_read:=date_trunc('month',r.period_start::timestamp)::date;
 last_read:=(ctx->>'periodEndExclusive')::date;
 read_until:=least((left_ctx->>'expiresAt')::timestamptz,(ctx->>'expiresAt')::timestamptz,t.valid_until);
 observed:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   first_read,last_read,'payroll');
 if observed->>'status' is distinct from 'observed' then return null;end if;
 reader:=jsonb_build_array(left_ctx,ctx,observed->'pin');
 for env in select value from jsonb_array_elements(jsonb_build_array(left_ctx,ctx)) loop
   card:=private.attendance_v2_ordinary_calculation_frame(s.organization_id,(env->>'caseId')::uuid);
   if card->>'status' is distinct from 'ready' or card#>>'{frame,framePin}' is null or card->>'expiresAt' is null or (card#>'{frame,caseId}',card#>'{frame,sealVersion}',
      card#>'{frame,periodStart}',card#>'{frame,periodEndExclusive}') is distinct from
     (env->'caseId',env->'sealVersion',env->'periodStart',env->'periodEndExclusive') then return null;end if;
   read_until:=least(read_until,(card->>'expiresAt')::timestamptz);
   reader:=reader||jsonb_build_array(card#>'{frame,framePin}');
   evidence:=private.resolve_attendance_v2_payroll_ordinary_value(s.organization_id,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(env->>'periodStart')::date,(env->>'periodEndExclusive')::date,null);
   archived:=private.attendance_v2_verification_archived_money(evidence);
   if (evidence#>'{basis,source}',evidence#>'{basis,master}',evidence->'closeCaseId',evidence->'closeResultVersion')
     is distinct from (source,master,env->'caseId',env->'sealVersion')
     or archived is null or archived->>'sourceKind' is distinct from 'internal'
     or evidence->'ruleVersion' is distinct from card#>'{frame,rule,ruleVersion}'
     or evidence->'sourceSelectionId' is distinct from source->'selectionId'
     or evidence->'masterSelectionId' is distinct from master->'masterVersion'
     or private.attendance_v2_payroll_evidence_matches_time_frame(evidence#>'{basis,closed}',card->'frame',
       evidence->>'sourceFamily',evidence->>'visitSealPin') is not true then return null;end if;
   receipts:=receipts||jsonb_build_array(evidence);
   frames:=frames||jsonb_build_array((card->'frame')-'framePin');
   money:=money||jsonb_build_array(archived);
 end loop;
 amount:=private.attendance_v2_interval_amount(frames->0,frames->1,money->0,money->1,r.period_start,r.period_end);
 if amount is null then return null;end if;
 sealed:=(ctx->>'sealVersion')::bigint;
 -- Bind both contributing seals and both overlapping reference windows.
 -- The exposed seal is that of the closing month, as in the existing CSV.
 frame:=jsonb_build_object('periodStart',r.period_start,'periodEndExclusive',r.period_end,'sealVersion',sealed,
   'caseId',ctx->'caseId','months',frames,'window',jsonb_build_object('startSecond',frames#>'{0,window,startSecond}',
     'endSecond',frames#>'{1,window,endSecond}'));
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 paid:=(deps#>>'{leave,seconds}')::bigint;
 lines:=private.attendance_v2_statement_hourly(t,evidence,money->1,amount,paid);
 if lines is null or jsonb_array_length(lines) not between 1 and 256 or paid is null then return null;end if;
 pair:=jsonb_build_object('version',receipts#>'{1,valueVersion}','firstVersion',receipts#>'{0,valueVersion}',
   'basis',private.attendance_v2_month_close_hash(receipts),'closeResultVersion',sealed,'source',t.source_id,'master',t.master_id);
 if read_until is null or clock_timestamp()>=read_until
   or private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,
      first_read,last_read,'payroll') is distinct from observed
   or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,(ctx->>'caseId')::uuid) is distinct from ctx
   or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id) is distinct from left_ctx
   or (private.attendance_v2_period_scope(t.mandate_id,r.period_start)).terms_pin is distinct from r.terms_pin
   or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps then return null;end if;
 return jsonb_build_object('_deadline',read_until,'_readerPin',private.attendance_v2_month_close_hash(reader),
   'mandate',t.mandate_id,'participants',parties,'dependencies',deps,
   'frame',frame,'value',pair,'amount',amount,'template','ordinary-calculation-nonpayment-v2',
   'lineage',jsonb_build_object('kind','initial'),'detail',jsonb_build_object('calculation',t.calculation,
    'start',r.period_start,'end',r.period_end,'seal',sealed,'worked',amount->'workedSeconds','leave',paid,
    'gross',amount->'grossYen','rounding','none','lines',lines,'daily',amount->'dailySeconds',
    'weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_interval_snapshot(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb,private.attendance_v2_contract_periods,boolean)
 from public,anon,authenticated,service_role,mcp_import;
