-- #301. Share #54002's original two observations of the full authorized
-- frame with statement verification, including all protected grants, claim
-- checks, deadlines and exact source/receipt comparisons. Never expose the
-- private time frame from the existing public multirate endpoint.
create function private.attendance_v2_statement_multirate_candidate(p_organization_id uuid,p_close_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare ctx jsonb;frame_reply jsonb;frame jsonb;basis jsonb;o private.attendance_v2_multirate_offers%rowtype;lines jsonb;baselines jsonb;family text;visit_pin text;expires timestamptz;t timestamptz;g private.attendance_v2_privilege_events%rowtype;h private.attendance_v2_privilege_events%rowtype;dependency_before jsonb;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id);if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 select x.* into strict o from private.attendance_v2_multirate_offers x join private.attendance_v2_multirate_confirmations c on c.offer_id=x.offer_id
 where (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,x.period_from,x.period_until,x.close_case_id,x.close_version)=
 (p_organization_id,(ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,(ctx->>'bindingVersion')::bigint,(ctx->>'payrollVersion')::bigint,(ctx->>'contractId')::uuid,(ctx->>'periodStart')::date,(ctx->>'periodEndExclusive')::date,p_close_case_id,(ctx->>'sealVersion')::bigint)
 and not exists(select 1 from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q on q.offer_id=n.offer_id where n.previous_id=x.offer_id)
 and not exists(select 1 from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
 and (c.actor_id,c.person_id,c.grant_version)=(x.confirmer_actor,x.confirmer_person,x.confirmer_grant) and c.recorded_at<x.expires_at
 and exists(select 1 from private.attendance_v2_multirate_proposals p where (p.offer_id,p.actor_id,p.person_id,p.grant_version)=(x.offer_id,x.proposer_actor,x.proposer_person,x.proposer_grant) and p.recorded_at<=c.recorded_at);
 dependency_before:=private.attendance_v2_dependency_snapshot(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_from,o.period_until,'payroll');
 if dependency_before->>'status' is distinct from 'observed' then return '{"status":"held"}'::jsonb;end if;
 t:=clock_timestamp();basis:=private.attendance_v2_multirate_basis(o,t);
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin or (select count(*) from private.attendance_v2_multirate_materials x where x.offer_id=o.offer_id and x.purpose in('source','independent','policy'))<>3 then return '{"status":"held"}'::jsonb;end if;
 g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',t);h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',t);
 if (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id) is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return '{"status":"held"}'::jsonb;end if;
 frame_reply:=private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_close_case_id);
 if frame_reply->>'status' is distinct from 'ready' then return '{"status":"held"}'::jsonb;end if;frame:=frame_reply->'frame';
 expires:=least((ctx->>'expiresAt')::timestamptz,(frame_reply->>'expiresAt')::timestamptz);
 if exists(select 1 from jsonb_array_elements(basis->'closed'->'days') x where x ? 'sourceKind') then family:='visit-included';visit_pin:=private.attendance_v2_month_close_hash(basis->'closed');else family:='legacy-manual';end if;
 if private.attendance_v2_payroll_evidence_matches_time_frame(basis->'closed',frame,family,visit_pin) is distinct from true then return '{"status":"held"}'::jsonb;end if;
 lines:=private.attendance_v2_multirate_frame_lines(basis->'gross',frame,o.period_from,o.period_until);baselines:=private.attendance_v2_multirate_baseline_frame(basis->'contractBaselines',frame);if baselines is null or lines is null then return '{"status":"held"}'::jsonb;end if;
 -- Exact same current source/master/close, frame and authority before disclosure.
 if private.attendance_v2_multirate_basis(o,clock_timestamp()) is distinct from basis or private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_close_case_id) is distinct from frame_reply
 or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id) is distinct from ctx or expires is null or clock_timestamp()>=expires
 or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
 or private.attendance_v2_dependency_snapshot(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_from,o.period_until,'payroll') is distinct from dependency_before then return '{"status":"denied"}'::jsonb;end if;
 t:=clock_timestamp();if t>=expires or private.attendance_v2_privilege_session_at(t) is distinct from true
 or (private.attendance_v2_privilege_current_event(o.proposer_grant,t)).version is distinct from o.proposer_grant
 or (private.attendance_v2_privilege_current_event(o.confirmer_grant,t)).version is distinct from o.confirmer_grant then return '{"status":"denied"}'::jsonb;end if;
 return jsonb_build_object('frame',frame,'status','ready','caseId',p_close_case_id,'expiresAt',expires,'periodFrom',o.period_from,'periodUntil',o.period_until,
  'valuePin',private.attendance_v2_month_close_hash(jsonb_build_array(o.offer_id,o.basis_pin,frame->'framePin',ctx->'proof',case when (dependency_before->>'receiptCount')::bigint>0 then dependency_before->'pin' end)),
  'sourceKind','internal','formalPayroll',false,'closeVersion',o.close_version,'masterVersion',private.attendance_v2_month_close_hash(to_jsonb(o.master_selection_id)),'sourceSelectionVersion',private.attendance_v2_month_close_hash(to_jsonb(o.source_selection_id)),
  'candidate',private.attendance_v2_multirate_public_gross(((basis->'gross')-'lines')||jsonb_build_object('lines',lines)),'contractBaselines',baselines);
exception when no_data_found then return '{"status":"held"}'::jsonb;
 when data_exception or too_many_rows or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;
revoke all on function private.attendance_v2_statement_multirate_candidate(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function public.read_attendance_v2_multirate_candidate(p_organization_id uuid,p_close_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_statement_multirate_candidate(p_organization_id,p_close_case_id)-'frame'
$$;
revoke all on function public.read_attendance_v2_multirate_candidate(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_multirate_candidate(uuid,uuid) to authenticated;

create or replace function private.attendance_v2_statement_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d1 date:=(ctx->>'periodStart')::date;d2 date:=(ctx->>'periodEndExclusive')::date;
 cid uuid:=(ctx->>'caseId')::uuid;frame jsonb;candidate jsonb;source jsonb;master jsonb;
 deps jsonb;amount jsonb;lines jsonb;value_id uuid;evidence jsonb;leave_seconds bigint;gross jsonb;
 offer private.attendance_v2_multirate_offers;rule text;value_proof text;observed jsonb;
begin
 source:=private.resolve_attendance_v2_payroll_contract_source(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,d1,d2,t.source_id);
 master:=private.resolve_attendance_v2_payroll_item_master(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,d1,d2,t.master_id);
 if source->>'sourceKind' is distinct from 'internal' or master is null
   or private.attendance_v2_ordinary_rounding_projection(master,'internal') is null then return null;end if;
 rule:=master#>>'{rounding,amountMode}';
 -- The two native providers each read the entire authoritative frame
 -- before and after resolving money. Check for any committed changes
 -- throughout our read, including potential boundary weeks, then retain
 -- only the exact observed dependency range in the immutable snapshot.
 observed:=private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,d1-37,d2+34,'payroll');
 if observed->>'status' is distinct from 'observed' then return null;end if;
 if t.calculation='ordinary' then
   candidate:=public.read_attendance_v2_ordinary_payroll_candidate_case(s.organization_id,cid);
 else
   candidate:=private.attendance_v2_statement_multirate_candidate(s.organization_id,cid);
 end if;
 if candidate->>'status' is distinct from 'ready' then return null;end if;
 frame:=candidate->'frame';
 if frame->'sealVersion' is distinct from ctx->'sealVersion'
   or (frame->'caseId',frame->'periodStart',frame->'periodEndExclusive') is distinct from
     (ctx->'caseId',ctx->'periodStart',ctx->'periodEndExclusive') then return null;end if;
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 if deps is null then return null;end if;
 leave_seconds:=(deps#>>'{leave,seconds}')::bigint;
 if t.calculation='ordinary' then
   evidence:=private.resolve_attendance_v2_payroll_ordinary_value(s.organization_id,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,d1,d2,null);
   if (evidence#>'{basis,source}',evidence#>'{basis,master}',evidence->'closeCaseId',evidence->'closeResultVersion')
     is distinct from (source,master,ctx->'caseId',ctx->'sealVersion')
    or private.attendance_v2_verification_archived_money(evidence) is distinct from candidate->'money'
   then return null;end if;
   value_id:=(evidence->>'valueVersion')::uuid;
   value_proof:=private.attendance_v2_month_close_hash(evidence);
   amount:=private.attendance_v2_verify_payroll_amount(frame,candidate->'money');
   lines:=private.attendance_v2_statement_hourly(t,evidence,candidate->'money',amount,leave_seconds);
 else
   -- Require the two real signed material decisions plus native claim,
   -- interval and assignment verification. Never post a comparison amount.
   if candidate->>'status' is distinct from 'ready' or candidate->'closeVersion' is distinct from ctx->'sealVersion'
     or candidate->'formalPayroll' is distinct from 'false'::jsonb then return null;end if;
   select x.* into strict offer from private.attendance_v2_multirate_offers x
    join private.attendance_v2_multirate_confirmations c using(offer_id)
    where (x.organization_id,x.close_case_id,x.source_selection_id,x.master_selection_id,x.contract_id)=
      (s.organization_id,cid,t.source_id,t.master_id,s.contract_id)
      and not exists(select 1 from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
      and not exists(select 1 from private.attendance_v2_multirate_offers y
       join private.attendance_v2_multirate_confirmations z using(offer_id) where y.previous_id=x.offer_id);
   evidence:=private.attendance_v2_multirate_basis(offer,clock_timestamp());
   value_id:=offer.offer_id;value_proof:=offer.basis_pin;
   gross:=evidence->'gross';
   if private.attendance_v2_month_close_hash(evidence) is distinct from value_proof
     or (evidence->'source',evidence->'master') is distinct from (source,master)
     or private.attendance_v2_multirate_public_gross((gross-'lines')||jsonb_build_object('lines',
        private.attendance_v2_multirate_frame_lines(gross,frame,d1,d2))) is distinct from candidate->'candidate' then return null;end if;
   amount:=private.attendance_v2_verify_payroll_seconds(frame);
   lines:=private.attendance_v2_statement_lines(t,amount,gross,master,leave_seconds);
   amount:=amount||jsonb_build_object('grossYen',(gross->>'finalYen')::bigint);
 end if;
 if value_id is null or value_proof is null or amount is null or lines is null or jsonb_array_length(lines) not between 1 and 256
   or (amount->>'grossYen')::bigint not between 0 and 9007199254740991
   or (observed is not null and private.attendance_v2_dependency_snapshot(s.organization_id,s.employer_id,s.office_id,s.staff_id,d1-37,d2+34,'payroll') is distinct from observed)
   or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps
 then return null;end if;
 return jsonb_build_object('mandate',t.mandate_id,'participants',parties,'dependencies',deps,
   'frame',frame-'framePin','value',jsonb_build_object('version',value_id,'basis',value_proof,
     'closeResultVersion',frame->'sealVersion','source',t.source_id,'master',t.master_id),
   'amount',amount,'template','ordinary-calculation-nonpayment-v2','lineage',jsonb_build_object('kind','initial'),
   'detail',jsonb_build_object('calculation',t.calculation,'start',d1,'end',d2,'seal',frame->'sealVersion','worked',amount->'workedSeconds',
     'leave',leave_seconds,'gross',amount->'grossYen','rounding',rule,'lines',lines,
     'daily',amount->'dailySeconds','weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
end $$;
revoke all on function private.attendance_v2_statement_snapshot(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb) from public,anon,authenticated,service_role,mcp_import;
