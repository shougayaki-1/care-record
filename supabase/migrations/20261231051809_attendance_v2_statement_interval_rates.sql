-- #301. Only independently authorized items with a payable date may be
-- taken across a calendar boundary. Never split a monthly or supplied
-- amount, or place an attested monthly visit/shift count on its entry date.
-- Each input has already passed the native #54002 resolution (including
-- priority/overlap, signed rate selection, coverage and claim matching).
create function private.attendance_v2_statement_interval_gross(
 receipts jsonb, frames jsonb, p_from date, p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 scale constant numeric:=3600000000000000000000;
 rounding text:=receipts#>>'{0,gross,roundingMode}';
 all_lines jsonb:=(receipts#>'{0,gross,lines}')||(receipts#>'{1,gross,lines}');
 lines jsonb; base_unit text; total numeric:=0; costs numeric:=0;
 factor numeric; amount numeric; item jsonb;
begin
 if jsonb_array_length(receipts) is distinct from 2 or jsonb_array_length(frames) is distinct from 2
   or p_until-p_from not between 1 and 31 or rounding is null
   or receipts#>>'{1,gross,roundingMode}' is distinct from rounding
   or receipts#>'{1,gross,overlapMode}' is distinct from receipts#>'{0,gross,overlapMode}'
   or exists(select from jsonb_array_elements(all_lines) x where not coalesce(
      x->>'sourceKind'='calculated' and (
       (x->>'unit'='hour' and x->>'sourceOrigin'='native-interval')
       or (x->>'unit'='visit' and x->>'sourceOrigin'='native-visit-claim')
       or (x->>'unit'='shift' and x->>'sourceOrigin'='native-duty-occurrence')
       or (x->>'unit'='day' and x->>'sourceOrigin'='attested-material' and x->>'quantity' in ('0','1'))),false))
   or exists(select from jsonb_array_elements(all_lines) x group by x->>'factId' having count(*)>1)
   or exists(select from jsonb_array_elements(all_lines) x where x->>'unit'<>'hour' and x->>'selected'='true'
      group by x->>'itemId',x->>'sourceRef' having count(*)>1)
 then return null;end if;
 select jsonb_agg(x order by x->>'date',x->>'fromSecond',x->>'itemId',x->>'factId') into lines
   from jsonb_array_elements(all_lines) x where x->>'selected'='true'
   and (x->>'date')::date>=p_from and (x->>'date')::date<p_until;
 if lines is null or jsonb_array_length(lines) not between 1 and 256 then return null;end if;
 -- Per-day equality is essential. A missing date cannot be offset by
 -- extra hours or another daily base on a different date.
 select distinct x->>'unit' into strict base_unit from jsonb_array_elements(all_lines) x where x->>'kind'='base-pay';
 if base_unit not in ('day','hour') or exists(
   with worked as (
    select d->>'workDate' as day_key,(d->>'workedSeconds')::bigint as seconds
     from jsonb_array_elements(frames) m cross join lateral jsonb_array_elements(m->'actualDays') d
     where (d->>'workDate')::date>=greatest(p_from,(m->>'periodStart')::date)
       and (d->>'workDate')::date<least(p_until,(m->>'periodEndExclusive')::date)
   ), earned as (
    select x->>'date' as day_key,sum((x->>'quantity')::bigint) as units
     from jsonb_array_elements(lines) x where x->>'kind'='base-pay' group by x->>'date'
   )
   select from worked full join earned using(day_key) where seconds is null
    or coalesce(units,0)<>case when base_unit='hour' then seconds when seconds>0 then 1 else 0 end
 ) then return null;end if;
 -- Sum the exact rationals from the signed selections. The individual
 -- calendar totals (and their rounding) never enter this computation.
 for item in select value from jsonb_array_elements(lines) loop
   factor:=(item#>>'{exactYen,denominator}')::numeric;
   if factor is null or factor<=0 or mod(scale,factor)<>0 then return null;end if;
   amount:=(item#>>'{exactYen,numerator}')::numeric*div(scale,factor);
   if amount is null or amount<0 then return null;end if;
   if item->>'kind'='expense' then costs:=costs+amount;else total:=total+amount;end if;
 end loop;
 return jsonb_build_object('status','candidate','formalPayroll',false,'lines',lines,'roundingMode',rounding,
   'exactGross',private.attendance_v2_multirate_exact(total),'exactExpenses',private.attendance_v2_multirate_exact(costs),
   'finalYen',case when mod(total,scale)=0 then div(total,scale)::text
     when rounding='confirmed-final-yen-ceiling' then (div(total,scale)+1)::text end);
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.attendance_v2_statement_interval_gross(jsonb,jsonb,date,date)
 from public,anon,authenticated,service_role,mcp_import;

-- Verify the active, signed value receipt again for both the payroll
-- process and the independent employee read. An expired intake deadline
-- does not invalidate an already approved value. The two original grants
-- and their identity bindings must still be current.
create function private.attendance_v2_statement_rate_receipt(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,env jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 o private.attendance_v2_multirate_offers; receipt jsonb; at_time timestamptz;
 g private.attendance_v2_privilege_events; h private.attendance_v2_privilege_events;
begin
 select x.* into strict o from private.attendance_v2_multirate_offers x
 join private.attendance_v2_multirate_confirmations c using(offer_id)
 join private.attendance_v2_multirate_proposals p using(offer_id)
 where (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,
        x.mode_version,x.source_selection_id,x.master_selection_id,x.period_from,x.period_until,x.close_case_id,x.close_version)=
       (s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_version,s.payroll_version,s.contract_id,
        s.mode_version,t.source_id,t.master_id,(env->>'periodStart')::date,(env->>'periodEndExclusive')::date,
        (env->>'caseId')::uuid,(env->>'sealVersion')::bigint)
 and not exists(select from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q using(offer_id)
   where n.previous_id=x.offer_id)
 and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
 and (p.actor_id,p.person_id,p.grant_version)=(x.proposer_actor,x.proposer_person,x.proposer_grant)
 and (c.actor_id,c.person_id,c.grant_version)=(x.confirmer_actor,x.confirmer_person,x.confirmer_grant)
 and p.recorded_at<=c.recorded_at and c.recorded_at<x.expires_at;
 receipt:=private.attendance_v2_multirate_basis(o,clock_timestamp());
 if receipt is null or private.attendance_v2_month_close_hash(receipt) is distinct from o.basis_pin
   or (select count(*) from private.attendance_v2_multirate_materials m
     where m.offer_id=o.offer_id and m.purpose in ('source','independent','policy'))<>3 then return null;end if;
 at_time:=clock_timestamp();
 g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',at_time);
 h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',at_time);
 if (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id)
   is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return null;end if;
 return jsonb_build_object('basis',receipt,'version',o.offer_id);
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function private.attendance_v2_statement_rate_receipt(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb) from public,anon,authenticated,service_role,mcp_import;

-- The same time, claim, schedule and source checks as the two individual
-- monthly candidates. A read checks both complete frames twice. apply
-- checks each frame once on either side of its write and compares both
-- reader pins and snapshots before it can commit.
create function private.attendance_v2_multirate_interval_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods,p_paired boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 boundary date:=(ctx->>'periodStart')::date; left_id uuid; left_ctx jsonb; card jsonb; source jsonb; master jsonb;
 receipts jsonb:='[]'::jsonb; frames jsonb:='[]'::jsonb; evidence jsonb; versions jsonb:='[]'::jsonb;
 contexts jsonb; full_frames jsonb:='[]'::jsonb; signed jsonb; gross jsonb; family text; visit_pin text; observed jsonb;
 expires timestamptz; calendar_id uuid;
 env jsonb; pair jsonb; frame jsonb; deps jsonb; amount jsonb; lines jsonb; paid bigint; sealed bigint;
begin
 if t.calculation is distinct from 'multirate' or r.period_start>=boundary or r.period_end<=boundary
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
 contexts:=jsonb_build_array(left_ctx,ctx);
 expires:=least((ctx->>'expiresAt')::timestamptz,(left_ctx->>'expiresAt')::timestamptz,t.valid_until);
 observed:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   (left_ctx->>'periodStart')::date-37,(ctx->>'periodEndExclusive')::date+34,'payroll');
 if observed->>'status' is distinct from 'observed' then return null;end if;
 for env in select value from jsonb_array_elements(contexts) loop
   calendar_id:=(env->>'caseId')::uuid;
   signed:=private.attendance_v2_statement_rate_receipt(t,s,env);
   evidence:=signed->'basis';
   if (evidence->'source',evidence->'master') is distinct from (source,master) then return null;end if;
   card:=private.attendance_v2_ordinary_calculation_frame(s.organization_id,calendar_id);
   frame:=card->'frame';
   if card->>'status' is distinct from 'ready' or card->>'expiresAt' is null or frame->>'framePin' is null
    or (frame->'caseId',frame->'sealVersion',frame->'periodStart',frame->'periodEndExclusive') is distinct from
      (env->'caseId',env->'sealVersion',env->'periodStart',env->'periodEndExclusive')
    or frame?'mandate' or exists(select from jsonb_array_elements(frame->'actualDays') x where x?'employerVersion')
   then return null;end if;
   expires:=least(expires,(card->>'expiresAt')::timestamptz);
   if exists(select from jsonb_array_elements(evidence#>'{closed,days}') x where x?'sourceKind') then
     family:='visit-included';visit_pin:=private.attendance_v2_month_close_hash(evidence->'closed');
   else family:='legacy-manual';visit_pin:=null;end if;
   if private.attendance_v2_payroll_evidence_matches_time_frame(evidence->'closed',frame,family,visit_pin) is distinct from true
     or private.attendance_v2_multirate_frame_lines(evidence->'gross',frame,
       (env->>'periodStart')::date,(env->>'periodEndExclusive')::date) is null
     or private.attendance_v2_multirate_baseline_frame(evidence->'contractBaselines',frame) is null then return null;end if;
   receipts:=receipts||jsonb_build_array(evidence);
   versions:=versions||jsonb_build_array(signed->'version');
   full_frames:=full_frames||jsonb_build_array(card);
   frames:=frames||jsonb_build_array(frame-'framePin');
 end loop;
 amount:=private.attendance_v2_statement_period_seconds(frames->0,frames->1,r.period_start,r.period_end);
 gross:=private.attendance_v2_statement_interval_gross(receipts,frames,r.period_start,r.period_end);
 if amount is null or gross->>'finalYen' is null or (gross->>'finalYen')::numeric not between 0 and 9007199254740991 then return null;end if;
 amount:=amount||jsonb_build_object('grossYen',(gross->>'finalYen')::bigint);
 sealed:=(ctx->>'sealVersion')::bigint;
 frame:=jsonb_build_object('periodStart',r.period_start,'periodEndExclusive',r.period_end,'sealVersion',sealed,
   'caseId',ctx->'caseId','months',frames,'window',jsonb_build_object('startSecond',frames#>'{0,window,startSecond}',
     'endSecond',frames#>'{1,window,endSecond}'));
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 paid:=(deps#>>'{leave,seconds}')::bigint;
 lines:=private.attendance_v2_statement_lines(t,amount,gross,master,paid);
 if lines is null or jsonb_array_length(lines) not between 1 and 256 or paid is null then return null;end if;
 pair:=jsonb_build_object('version',versions->1,'firstVersion',versions->0,'basis',private.attendance_v2_month_close_hash(receipts),
    'closeResultVersion',sealed,'source',t.source_id,'master',t.master_id);
 for i in 0..1 loop
   env:=contexts->i;
   calendar_id:=(env->>'caseId')::uuid;
   if (p_paired is not true and private.attendance_v2_ordinary_calculation_frame(s.organization_id,calendar_id) is distinct from full_frames->i)
     or private.attendance_v2_statement_rate_receipt(t,s,env) is distinct from
        jsonb_build_object('basis',receipts->i,'version',versions->i)
     or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,calendar_id) is distinct from env
   then return null;end if;
 end loop;
 if private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,
    (left_ctx->>'periodStart')::date-37,(ctx->>'periodEndExclusive')::date+34,'payroll') is distinct from observed
    or (private.attendance_v2_period_scope(t.mandate_id,r.period_start)).terms_pin is distinct from r.terms_pin
    or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps
    or clock_timestamp()>=expires or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 return jsonb_build_object('_deadline',expires,'_readerPin',private.attendance_v2_month_close_hash(jsonb_build_array(
    contexts,full_frames#>'{0,frame,framePin}',full_frames#>'{1,frame,framePin}',observed)),
    'mandate',t.mandate_id,'participants',parties,'dependencies',deps,'frame',frame,'value',pair,'amount',amount,
    'template','ordinary-calculation-nonpayment-v2','lineage',jsonb_build_object('kind','initial'),
    'detail',jsonb_build_object('calculation',t.calculation,'start',r.period_start,'end',r.period_end,
    'seal',sealed,'worked',amount->'workedSeconds','leave',paid,'gross',amount->'grossYen',
    'rounding',gross->'roundingMode','lines',lines,'daily',amount->'dailySeconds',
    'weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.attendance_v2_multirate_interval_snapshot(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb,private.attendance_v2_contract_periods,boolean)
 from public,anon,authenticated,service_role,mcp_import;
