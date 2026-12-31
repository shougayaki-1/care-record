-- #281 / #292. Derive a date-specific leave amount only from the
-- approved leave item, duration and contract rate. Never prorate a flat
-- monthly allowance. Verify the identity and signed amount for BOTH months.
create function private.attendance_v2_interval_leave_item(
 t private.attendance_v2_statement_terms,receipts jsonb,money jsonb,
 monthly_seconds bigint[],period_seconds bigint)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare
 item jsonb; evidence jsonb; approved uuid[]; provenance integer; yen bigint; paid bigint;
begin
 if t.calculation is distinct from 'ordinary' or t.leave_policy is distinct from 'item'
    or t.paid_leave_item is null or t.paid_leave_hourly_yen is null or t.paid_leave_hourly_yen<=0
    or jsonb_array_length(receipts) is distinct from 2 or jsonb_array_length(money) is distinct from 2
    or array_length(monthly_seconds,1) is distinct from 2 or period_seconds is null
    or period_seconds not between 0 and 2678400
    or period_seconds>monthly_seconds[1]+monthly_seconds[2]
 then return null;end if;
 for i in 0..1 loop
   evidence:=receipts->i;
   paid:=monthly_seconds[i+1];
   if paid is null or paid not between 0 and 2678400 or money->i->'expenses' is distinct from '[]'::jsonb
     then return null;end if;
   select array_agg((x.v->>'itemId')::uuid order by x.i) into approved
   from jsonb_array_elements(evidence#>'{packet,values}') with ordinality x(v,i)
   join jsonb_array_elements(evidence#>'{basis,master,items}') m(v)
     on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='allowance';
   if paid=0 and approved is null and money->i->'allowances'='[]'::jsonb then continue;end if;
   item:=money->i#>'{allowances,0}';
   if approved is distinct from array[t.paid_leave_item]
      or jsonb_array_length(money->i->'allowances') is distinct from 1
      or item->>'stackingMode' is distinct from 'coexist' or item->'stackingGroup' is distinct from 'null'::jsonb
      or item->'creditCategory' is distinct from 'null'::jsonb
      or (item->>'amountYen')::bigint*3600 is distinct from paid*t.paid_leave_hourly_yen
   then return null;end if;
   provenance:=i;
 end loop;
 if period_seconds*t.paid_leave_hourly_yen%3600<>0 or (provenance is null and period_seconds<>0)
 then return null;end if;
 yen:=period_seconds*t.paid_leave_hourly_yen/3600;
 return jsonb_build_object('index',coalesce(provenance,1),'yen',yen,'included',provenance is not null);
exception when data_exception then return null;
end$$;
revoke all on function private.attendance_v2_interval_leave_item(private.attendance_v2_statement_terms,
 jsonb,jsonb,bigint[],bigint) from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_interval_amount(
 p_left jsonb,p_right jsonb,p_left_money jsonb,p_right_money jsonb,p_from date,p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  quantities jsonb; rate bigint; base bigint; total bigint; seconds int[];
  parts jsonb:='[]'::jsonb; item jsonb; required bigint; proposed bigint;
begin
  if (p_left_money-'sourceFamily') is distinct from (p_right_money-'sourceFamily')
    or p_left_money->'allowances' is distinct from '[]'::jsonb
    or p_left_money->'expenses' is distinct from '[]'::jsonb
    or (p_left_money->>'roundingMode') not in ('none','confirmed-final-yen-ceiling')
    or private.attendance_v2_verify_payroll_amount(p_left,p_left_money) is null
    or private.attendance_v2_verify_payroll_amount(p_right,p_right_money) is null then return null;end if;
  quantities:=private.attendance_v2_statement_period_seconds(p_left,p_right,p_from,p_until);
  if quantities is null then return null;end if;
  rate:=(p_left_money->>'hourlyYen')::bigint;
  base:=rate*(quantities->>'workedSeconds')::bigint*10000;
  total:=base;
  seconds:=array[(quantities->>'dailySeconds')::int+(quantities->>'additionalWeeklySeconds')::int-(quantities->>'over60Seconds')::int,
    (quantities->>'over60Seconds')::int,(quantities->>'holidaySeconds')::int,(quantities->>'nightSeconds')::int];
  for i in 1..4 loop
    item:=p_left_money->'statutory'->(i-1);
    required:=rate*seconds[i]*(item->>'requiredBps')::bigint;
    proposed:=rate*seconds[i]*(item->>'proposedBps')::bigint;
    if seconds[i]<0 or proposed<required then return null;end if;
    total:=total+proposed;
    parts:=parts||jsonb_build_object('requiredUnits',required::text,'proposedUnits',proposed::text,'creditedUnits','0');
  end loop;
  if total is null then return null;end if;
  -- Both monthly packets must carry the same independently confirmed
  -- rounding pin. Never sum the two rounded monthly results.
  if p_left_money->>'roundingMode'='confirmed-final-yen-ceiling' then
    return quantities||jsonb_build_object('version','ordinary-final-ceiling-v1','baseUnits',base::text,
     'statutory',parts,'selected','[]'::jsonb,'allowanceYen',0,'expenseYen',0,'grossUnits',total::text,
     'roundingPin',p_left_money->'roundingPin','grossYen',total/36000000+case when total%36000000=0 then 0 else 1 end);
  end if;
  if total%36000000<>0 then return null;end if;
  return quantities||jsonb_build_object('version','ordinary-second-bps-v1','baseUnits',base::text,'statutory',parts,
     'selected','[]'::jsonb,'allowanceYen',0,'expenseYen',0,'grossYen',total/36000000);
exception when data_exception then return null;
end$$;

-- Shared by the single-office and combined readers, on preview and write.
-- Leave remains separate from work, overtime and statutory holiday seconds.
create function private.attendance_v2_interval_earnings(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,
 r private.attendance_v2_contract_periods,frames jsonb,receipts jsonb,money jsonb,paid bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 a jsonb; pay jsonb; shown jsonb; details jsonb; line_source int:=1; yen bigint;
 days bigint[]; first date; last date; left_money jsonb:=money->0; right_money jsonb:=money->1;
begin
 if t.leave_policy='item' then
   for i in 0..1 loop
     first:=(frames->i->>'periodStart')::date;
     last:=(frames->i->>'periodEndExclusive')::date;
     if private.attendance_v2_verify_payroll_amount(frames->i,money->i) is null then return null;end if;
     days:=array_append(days,(private.attendance_v2_statement_leave(s,first,last)->>'seconds')::bigint);
   end loop;
   pay:=private.attendance_v2_interval_leave_item(t,receipts,money,days,paid);
   if pay is null then return null;end if;
   line_source:=(pay->>'index')::integer;
   -- Omit only that checked allowance from the shared time calculation.
   left_money:=jsonb_set(left_money,'{allowances}','[]');
   right_money:=jsonb_set(right_money,'{allowances}','[]');
 end if;
 a:=private.attendance_v2_interval_amount(frames->0,frames->1,left_money,right_money,r.period_start,r.period_end);
 if a is null then return null;end if;
 shown:=money->line_source;
 if pay->>'included'='true' then
   yen:=(pay->>'yen')::bigint;
   shown:=jsonb_set(shown,'{allowances,0,amountYen}',to_jsonb(yen::text));
   a:=a||jsonb_build_object('allowanceYen',yen,'grossYen',(a->>'grossYen')::bigint+yen,'selected',jsonb_build_array(yen>0));
   if a?'grossUnits' then
     a:=jsonb_set(a,'{grossUnits}',to_jsonb(((a->>'grossUnits')::bigint+yen*36000000)::text));
   end if;
 end if;
 details:=private.attendance_v2_statement_hourly(t,receipts->line_source,shown,a,paid);
 if details is null then return null;end if;
 return jsonb_build_object('amount',a,'lines',details);
exception when data_exception then return null;
end$$;
revoke all on function private.attendance_v2_interval_earnings(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,private.attendance_v2_contract_periods,jsonb,jsonb,jsonb,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_interval_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 boundary date:=(ctx->>'periodStart')::date; left_id uuid; left_ctx jsonb; card jsonb; source jsonb; master jsonb;
 receipts jsonb:='[]'::jsonb; frames jsonb:='[]'::jsonb; evidence jsonb; money jsonb:='[]'::jsonb;
 env jsonb; pair jsonb; frame jsonb; deps jsonb; amount jsonb; lines jsonb; paid bigint; sealed bigint; earned jsonb;
begin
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
 for env in select value from jsonb_array_elements(jsonb_build_array(left_ctx,ctx)) loop
   card:=private.attendance_v2_combined_card(t,s,env);
   if card->>'status' is distinct from 'ready' or (card#>'{frame,caseId}',card#>'{frame,sealVersion}',
      card#>'{frame,periodStart}',card#>'{frame,periodEndExclusive}') is distinct from
     (env->'caseId',env->'sealVersion',env->'periodStart',env->'periodEndExclusive') then return null;end if;
   evidence:=private.resolve_attendance_v2_payroll_ordinary_value(s.organization_id,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(env->>'periodStart')::date,(env->>'periodEndExclusive')::date,null);
   if (evidence#>'{basis,source}',evidence#>'{basis,master}',evidence->'closeCaseId',evidence->'closeResultVersion')
     is distinct from (source,master,env->'caseId',env->'sealVersion')
     or private.attendance_v2_verification_archived_money(evidence) is distinct from card->'money' then return null;end if;
   receipts:=receipts||jsonb_build_array(evidence);
   frames:=frames||jsonb_build_array((card->'frame')-'framePin');
   money:=money||jsonb_build_array(card->'money');
 end loop;
 sealed:=(ctx->>'sealVersion')::bigint;
 -- Bind both contributing seals and both overlapping reference windows.
 -- The exposed seal is that of the closing month, as in the existing CSV.
 frame:=jsonb_build_object('periodStart',r.period_start,'periodEndExclusive',r.period_end,'sealVersion',sealed,
   'caseId',ctx->'caseId','months',frames,'window',jsonb_build_object('startSecond',frames#>'{0,window,startSecond}',
     'endSecond',frames#>'{1,window,endSecond}'));
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 paid:=(deps#>>'{leave,seconds}')::bigint;
 earned:=private.attendance_v2_interval_earnings(t,s,r,frames,receipts,money,paid);
 amount:=earned->'amount';lines:=earned->'lines';
 if lines is null or jsonb_array_length(lines) not between 1 and 256 or paid is null then return null;end if;
 pair:=jsonb_build_object('version',receipts#>'{1,valueVersion}','firstVersion',receipts#>'{0,valueVersion}',
   'basis',private.attendance_v2_month_close_hash(receipts),'closeResultVersion',sealed,'source',t.source_id,'master',t.master_id);
 if clock_timestamp()>=(left_ctx->>'expiresAt')::timestamptz
   or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id) is distinct from left_ctx
   or (private.attendance_v2_period_scope(t.mandate_id,r.period_start)).terms_pin is distinct from r.terms_pin
   or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps then return null;end if;
 return jsonb_build_object('mandate',t.mandate_id,'participants',parties,'dependencies',deps,
   'frame',frame,'value',pair,'amount',amount,'template','ordinary-calculation-nonpayment-v2',
   'lineage',jsonb_build_object('kind','initial'),'detail',jsonb_build_object('calculation',t.calculation,
    'start',r.period_start,'end',r.period_end,'seal',sealed,'worked',amount->'workedSeconds','leave',paid,
    'gross',amount->'grossYen','rounding',money#>'{1,roundingMode}','lines',lines,'daily',amount->'dailySeconds',
    'weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;

create or replace function private.attendance_v2_local_paired_interval(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods,p_paired boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 boundary date:=(ctx->>'periodStart')::date; left_id uuid; left_ctx jsonb; card jsonb; source jsonb; master jsonb;
 receipts jsonb:='[]'::jsonb; frames jsonb:='[]'::jsonb; evidence jsonb; money jsonb:='[]'::jsonb;
 env jsonb; pair jsonb; frame jsonb; deps jsonb; amount jsonb; lines jsonb; paid bigint; sealed bigint; earned jsonb;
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
 sealed:=(ctx->>'sealVersion')::bigint;
 -- Bind both contributing seals and both overlapping reference windows.
 -- The exposed seal is that of the closing month, as in the existing CSV.
 frame:=jsonb_build_object('periodStart',r.period_start,'periodEndExclusive',r.period_end,'sealVersion',sealed,
   'caseId',ctx->'caseId','months',frames,'window',jsonb_build_object('startSecond',frames#>'{0,window,startSecond}',
     'endSecond',frames#>'{1,window,endSecond}'));
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 paid:=(deps#>>'{leave,seconds}')::bigint;
 earned:=private.attendance_v2_interval_earnings(t,s,r,frames,receipts,money,paid);
 amount:=earned->'amount';lines:=earned->'lines';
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
    'gross',amount->'grossYen','rounding',money#>'{1,roundingMode}','lines',lines,'daily',amount->'dailySeconds',
    'weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
