-- #292. Use the case of the closing month for a payroll period ending
-- within that month. Both months still independently require the existing
-- computation and payroll grants, a live attendance seal and signed inputs.
-- A non-hourly item needs its own period basis. Never split monthly amounts.
create function private.attendance_v2_interval_amount(
 p_left jsonb,p_right jsonb,p_left_money jsonb,p_right_money jsonb,p_from date,p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  quantities jsonb; rate bigint; base bigint; total bigint; seconds int[];
  parts jsonb:='[]'::jsonb; item jsonb; required bigint; proposed bigint;
begin
  if (p_left_money-'sourceFamily') is distinct from (p_right_money-'sourceFamily')
    or p_left_money->'allowances' is distinct from '[]'::jsonb
    or p_left_money->'expenses' is distinct from '[]'::jsonb
    or p_left_money->>'roundingMode' is distinct from 'none'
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
  if total is null or total%36000000<>0 then return null;end if;
  return quantities||jsonb_build_object('version','ordinary-second-bps-v1','baseUnits',base::text,'statutory',parts,
     'selected','[]'::jsonb,'allowanceYen',0,'expenseYen',0,'grossYen',total/36000000);
exception when data_exception then return null;
end$$;

-- Locate the preceding month by active seal, never by client-supplied IDs.
create function private.attendance_v2_interval_left_case(
 s private.attendance_v2_payroll_source_offers,p_start date,p_boundary date)
returns uuid language sql volatile security invoker set search_path='' as $$
 select a.case_id from private.attendance_v2_month_close_artifacts a
 join private.attendance_v2_close_heads h on
 (h.organization_id,h.staff_id,h.period_start,h.period_end_exclusive,h.head_version,h.active_result_version,h.close_kind,h.state)=
 (a.organization_id,a.worker_id,a.period_start,a.period_end_exclusive,a.head_version,a.result_version,'attendance','finalized')
 where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version)=
       (s.organization_id,s.employer_id,s.office_id,s.staff_id,s.mode_version)
 and a.period_start=date_trunc('month',p_start::timestamp)::date and a.period_end_exclusive=p_boundary
 for share of h
$$;

create function private.attendance_v2_interval_snapshot(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb,parties jsonb,
 r private.attendance_v2_contract_periods)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 boundary date:=(ctx->>'periodStart')::date; left_id uuid; left_ctx jsonb; card jsonb; source jsonb; master jsonb;
 receipts jsonb:='[]'::jsonb; frames jsonb:='[]'::jsonb; evidence jsonb; money jsonb:='[]'::jsonb;
 env jsonb; pair jsonb; frame jsonb; deps jsonb; amount jsonb; lines jsonb; paid bigint; sealed bigint;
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
   card:=public.read_attendance_v2_ordinary_payroll_candidate_case(s.organization_id,(env->>'caseId')::uuid);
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
 if clock_timestamp()>=(left_ctx->>'expiresAt')::timestamptz
   or private.attendance_v2_ordinary_payroll_candidate_context(s.organization_id,left_id) is distinct from left_ctx
   or (private.attendance_v2_period_scope(t.mandate_id,r.period_start)).terms_pin is distinct from r.terms_pin
   or private.attendance_v2_statement_dependencies(s,frame) is distinct from deps then return null;end if;
 return jsonb_build_object('mandate',t.mandate_id,'participants',parties,'dependencies',deps,
   'frame',frame,'value',pair,'amount',amount,'template','ordinary-calculation-nonpayment-v2',
   'lineage',jsonb_build_object('kind','initial'),'detail',jsonb_build_object('calculation',t.calculation,
    'start',r.period_start,'end',r.period_end,'seal',sealed,'worked',amount->'workedSeconds','leave',paid,
    'gross',amount->'grossYen','rounding','none','lines',lines,'daily',amount->'dailySeconds',
    'weekly',amount->'additionalWeeklySeconds','over60',amount->'over60Seconds'));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_interval_amount(jsonb,jsonb,jsonb,jsonb,date,date),
 private.attendance_v2_interval_left_case(private.attendance_v2_payroll_source_offers,date,date),
 private.attendance_v2_interval_snapshot(private.attendance_v2_statement_terms,private.attendance_v2_payroll_source_offers,
   jsonb,jsonb,private.attendance_v2_contract_periods) from public,anon,authenticated,service_role,mcp_import;

-- Reuse the existing step machine and immutable issuance history.
-- Resolve the period before reserving or checking any payroll output.
create or replace function private.attendance_v2_statement_context(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 t private.attendance_v2_statement_terms;s private.attendance_v2_payroll_source_offers;
 c private.attendance_v2_ordinary_payroll_cases;doc private.attendance_v2_statements;
 r private.attendance_v2_contract_periods;
 ctx jsonb;parties jsonb;actor jsonb;pos int;period_from date;period_until date;
 snap jsonb;digest text;deadline timestamptz;step uuid;proof boolean;activation uuid;
 previous_events uuid[];issued text;output jsonb;view_pin text;action text;next_no int;progress text;
 steps constant text[]:=array['review','finalize','release','issue','retrieve'];
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case);
 if ctx is null then return null;end if;
 period_from:=(ctx->>'periodStart')::date;period_until:=(ctx->>'periodEndExclusive')::date;
 if p_write then
   perform 1 from private.attendance_v2_identity_employers where employer_id=(ctx->>'employerId')::uuid for update nowait;
   if not found then return null;end if;
 end if;
 select x.* into strict t from private.attendance_v2_statement_terms x
  join private.attendance_v2_payroll_source_offers v on v.offer_id=x.source_id
  join private.attendance_v2_payroll_item_master_offers m on m.offer_id=x.master_id
  where (x.organization_id,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.binding_version,v.payroll_version)=
    (p_org,p_org,(ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,
       (ctx->>'contractId')::uuid,(ctx->>'bindingVersion')::bigint,(ctx->>'payrollVersion')::bigint)
   and x.first_period_start<=period_from
   and x.first_period_end=(x.first_period_start+interval '1 month')::date
   and auth.uid()=any(x.actors) and v.source_kind='internal' and x.recorded_at<=clock_timestamp() and x.valid_until>clock_timestamp()
   and v.effective_from<=period_from and v.effective_until>=period_until
   and m.effective_from<=period_from and m.effective_until>=period_until
   and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id)
   and not exists(select from private.attendance_v2_payroll_source_selections a where a.replaces_selection_id=v.offer_id)
   and not exists(select from private.attendance_v2_payroll_item_master_selections a where a.replaces_selection_id=m.offer_id);
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id;
 if extract(day from t.first_period_start)<>1 then
   r:=private.attendance_v2_period_scope(t.mandate_id,period_from);
   if r.terms_pin is null or r.period_start>=period_from or r.period_end>period_until then return null;end if;
   period_from:=r.period_start;
   period_until:=r.period_end;
 end if;
 c:=private.attendance_v2_statement_scope(t);
 if c.organization_id is null or period_from<c.period_start or period_until>c.period_end
   or private.attendance_v2_external_payroll_reserved(s.employer_id,s.contract_id,period_from,period_until,null)
   or exists(select from private.attendance_v2_payroll_verifications v where (v.employer_id,v.contract_id)=(s.employer_id,s.contract_id)
      and v.period_start<period_until and period_from<v.period_end and (
       exists(select from private.attendance_v2_payroll_verification_events e where e.verification_id=v.verification_id and e.stage='finalize')
       or (v.expires_at>clock_timestamp() and not exists(select from private.attendance_v2_payroll_verification_materials w
        where w.verification_id=v.verification_id and w.purpose='withdrawal'))))
   or exists(select from private.attendance_v2_ordinary_payroll_cases x
     join private.attendance_v2_identity_revisions i on i.version=x.payroll_version and i.kind='payroll'
     where (i.employer_id,i.entity_id)=(s.employer_id,s.contract_id) and x.period_start<period_until and period_from<x.period_end)
   or exists(select from private.attendance_v2_ordinary_payroll_offers x
      where (x.employer_id,x.payroll_version)=(s.employer_id,s.payroll_version) and x.period_start<period_until and period_from<(x.period_start+interval '1 month')::date
        and x.expires_at>clock_timestamp() and not exists(select from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=x.offer_id))
 then return null;end if;
 parties:=private.attendance_v2_verification_parties(c,t.actors,clock_timestamp());
 pos:=array_position(t.actors,auth.uid());actor:=parties->(pos-1);
 if pos is null or actor->'grant' is null
  or private.attendance_v2_ordinary_payroll_use(c,actor->>'operation') is distinct from actor->'grant'
  or (pos<=3 and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from actor->'view')
 then return null;end if;
 if r.terms_pin is not null then
   snap:=private.attendance_v2_interval_snapshot(t,s,ctx,parties,r);
 else
   snap:=private.attendance_v2_statement_snapshot(t,s,ctx,parties);
 end if;
 if snap is null or private.attendance_v2_verification_export_summary(snap) is null then return null;end if;
 digest:=private.attendance_v2_month_close_hash(snap);
 select d.* into doc from private.attendance_v2_statements d where
   (d.employer_id,d.contract_id,d.period_start)=(s.employer_id,s.contract_id,period_from)
   and not exists(select from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 if doc.statement_id is not null and (doc.worker_id,doc.organization_id,doc.period_end)
    is distinct from (s.staff_id,p_org,period_until) then return null;end if;
 if doc.statement_id is null or doc.evidence_pin<>digest then
   -- Changes invalidate even an amount-preserving review. A finalized
   -- period must enter the independent reopen/difference procedure.
   if pos<>1 or exists(select from private.attendance_v2_statement_events e
        where e.statement_id=doc.statement_id and e.stage='finalize') then return null;end if;
   action:='prepare';progress:='pending';
 else
   if doc.snapshot is distinct from snap then return null;end if;
   select array_agg(e.event_id order by array_position(steps,e.stage)) into previous_events
     from private.attendance_v2_statement_events e where e.statement_id=doc.statement_id and e.stage not in ('retrieve','prepare');
   next_no:=coalesce(cardinality(previous_events),0)+1;
   action:=steps[pos];
   progress:=case when next_no=pos then 'pending' when next_no>pos then 'completed' else 'waiting' end;
   if action='release' and progress='pending' then activation:=private.attendance_v2_statement_visibility(t,s,period_from);end if;
   if pos>=4 and progress='pending' then
     output:=private.attendance_v2_verification_output(snap,previous_events[2]);
     if output is null then return null;end if;
     if pos=5 then
       select output_pin into strict issued from private.attendance_v2_statement_events where event_id=previous_events[4];
       if issued is distinct from output->>'pin' then return null;end if;
     end if;
   end if;
   if pos<=3 and progress='pending' then step:=(array[doc.review_id,doc.final_id,doc.release_id])[pos];end if;
 end if;
 proof:=step is not null;
 deadline:=least((ctx->>'expiresAt')::timestamptz,t.valid_until);
 view_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_case,auth.uid(),auth.jwt()->>'session_id',ctx->'proof',
   action,doc.statement_id,previous_events,digest,progress,activation,issued,step));
 if p_write then perform private.attendance_v2_dependency_lock(p_org);end if;
 if deadline<=clock_timestamp() or private.attendance_v2_statement_dependencies(s,snap->'frame') is distinct from snap->'dependencies'
   or private.attendance_v2_verification_parties(c,t.actors,clock_timestamp()) is distinct from parties
   or private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case) is distinct from ctx
 then return null;end if;
 return jsonb_build_object('snapshot',snap,'evidence',digest,'employee',s.staff_id,'employer',s.employer_id,
  'contract',s.contract_id,'mandate',t.mandate_id,'actor',actor->'grant','id',doc.statement_id,
  'publication',activation,'output',output,
  'view',jsonb_build_object('caseId',p_case,'stage',action,'progress',progress,'deadline',deadline,
   'worker',ctx->'workerLabel','pin',view_pin,'detail',snap->'detail','outputPin',issued,
   'decisionId',case when proof then doc.statement_id end,'reviewId',step,'publish',activation is not null,
   'canReauthenticateWithPassword',proof and public.current_user_has_password(),
   'summary',private.attendance_v2_verification_export_summary(snap)));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available
 then return null;
end $$;

create or replace function public.read_attendance_v2_own_statement(
 p_org uuid,p_mode bigint,p_grant bigint,p_month date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 emp uuid;person record;doc private.attendance_v2_statements;t private.attendance_v2_statement_terms;
 s private.attendance_v2_payroll_source_offers;published uuid;offer private.attendance_v2_multirate_offers;
 approved jsonb;v uuid;parties jsonb;ts timestamptz:=clock_timestamp();entry boolean:=p_month is null;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or isfinite(p_month) is false
  or private.attendance_v2_privilege_session_at(ts) is not true then return null;end if;
 emp:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,ts);
 if emp is null then return null;end if;
 if p_month is not null and extract(day from p_month)=1 then
   -- The month picker identifies the month in which a period begins.
   -- Resolve the employee's one published start, including mid-month starts.
   select distinct d.period_start into strict p_month
    from private.attendance_v2_statements d join private.attendance_v2_statement_terms x using(mandate_id)
    join private.attendance_v2_statement_events e using(statement_id)
    where (d.organization_id,x.disclosure_actor,x.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
      and e.publication is not null and d.period_start>=p_month and d.period_start<(p_month+interval '1 month')::date;
 end if;
 if p_month is null then
   select max(x.period_start) into p_month
   from private.attendance_v2_statements x
   join private.attendance_v2_statement_terms y using(mandate_id)
   join private.attendance_v2_statement_events e using(statement_id)
   where (x.organization_id,y.disclosure_actor,y.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
     and e.publication is not null;
   if p_month is null then return null;end if;
 end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,emp,auth.uid(),p_month,ts);
 perform 1 from private.attendance_v2_identity_employers where employer_id=person.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles p join private.attendance_v2_office_controls x on x.organization_id=p.last_organization_id
  where p.id=auth.uid() and p.deleted_at is null and p.last_organization_id=p_org
   and x.state_version=p_mode and x.mode='formal' for share of p,x;
 if not found then return null;end if;
 select d.* into strict doc from private.attendance_v2_statements d
  where (d.organization_id,d.employer_id,d.worker_id,d.period_start)=(p_org,person.employer_id,person.worker_id,p_month)
   and not exists(select 1 from private.attendance_v2_statements n where n.prior_id=d.statement_id)
   and exists(select from private.attendance_v2_statement_events e where e.statement_id=d.statement_id and e.stage='finalize');
 select * into strict t from private.attendance_v2_statement_terms where mandate_id=doc.mandate_id
  and (organization_id,disclosure_actor,disclosure_grant)=(p_org,auth.uid(),p_grant) and valid_until>clock_timestamp();
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id
  and (organization_id,employer_id,staff_id,contract_id,mode_version)=(p_org,doc.employer_id,doc.worker_id,doc.contract_id,p_mode);
 select e.publication into strict published from private.attendance_v2_statement_events e
  where e.statement_id=doc.statement_id and e.stage='release' and e.actor_id=t.actors[3] and e.publication is not null;
 if published is distinct from private.attendance_v2_statement_visibility(t,s,p_month)
   or private.attendance_v2_month_close_hash(doc.snapshot) is distinct from doc.evidence_pin
   or (case when doc.snapshot#>'{frame,months}' is not null then
    jsonb_array_length(doc.snapshot#>'{frame,months}')<>2 or exists(
      select from jsonb_array_elements(doc.snapshot#>'{frame,months}') m where not exists(
       select from private.attendance_v2_close_heads h where
       (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',(m->>'periodStart')::date,(m->>'periodEndExclusive')::date,(m->>'sealVersion')::bigint,'finalized')))
   else not exists(select from private.attendance_v2_close_heads h where
     (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',doc.period_start,doc.period_end,(doc.snapshot#>>'{frame,sealVersion}')::bigint,'finalized')) end)
 then return null;end if;
 if entry then
   return jsonb_build_object('start',doc.period_start,'calculation',t.calculation);
 end if;
 v:=(doc.snapshot#>>'{value,version}')::uuid;
 if t.calculation='ordinary' and doc.snapshot#>'{frame,months}' is not null then
   approved:=jsonb_build_array(
    private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(doc.snapshot#>>'{frame,months,0,periodStart}')::date,
     (doc.snapshot#>>'{frame,months,0,periodEndExclusive}')::date,(doc.snapshot#>>'{value,firstVersion}')::uuid),
    private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(doc.snapshot#>>'{frame,months,1,periodStart}')::date,
     (doc.snapshot#>>'{frame,months,1,periodEndExclusive}')::date,v));
 elsif t.calculation='ordinary' then
   approved:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,doc.period_start,doc.period_end,v);
 else
   select * into strict offer from private.attendance_v2_multirate_offers o
    where (o.offer_id,o.organization_id,o.source_selection_id,o.master_selection_id,o.close_case_id)
       =(v,p_org,t.source_id,t.master_id,doc.close_case_id)
      and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id=v)
      and not exists(select from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q using(offer_id)
       where n.previous_id=v);
   if (private.attendance_v2_multirate_grant(offer,offer.proposer_grant,'payroll-ordinary-value-propose',clock_timestamp())).version
       is distinct from offer.proposer_grant
     or (private.attendance_v2_multirate_grant(offer,offer.confirmer_grant,'payroll-ordinary-value-confirm',clock_timestamp())).version
       is distinct from offer.confirmer_grant then return null;end if;
   approved:=private.attendance_v2_multirate_basis(offer,clock_timestamp());
 end if;
 if approved is null or private.attendance_v2_month_close_hash(approved) is distinct from doc.snapshot#>>'{value,basis}'
 then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.statement.self','attendance_v2_statement',doc.statement_id::text,auth.jwt()->>'session_id','success');
 parties:=private.attendance_v2_verification_parties(private.attendance_v2_statement_scope(t),t.actors,clock_timestamp());
 if parties is null or parties is distinct from doc.snapshot->'participants'
   or private.attendance_v2_statement_dependencies(s,doc.snapshot->'frame') is distinct from doc.snapshot->'dependencies'
   or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from emp
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true or clock_timestamp()>=t.valid_until
 then raise check_violation;end if;
 return doc.snapshot->'detail';
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
 or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function private.attendance_v2_statement_context(uuid,uuid,boolean),
 public.read_attendance_v2_own_statement(uuid,bigint,bigint,date)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_statement(uuid,bigint,bigint,date) to authenticated;
