-- #301, #292. A fresh signed payroll selection is the authority for the
-- revised inputs. For a changed attendance seal, also require the *actual*
-- reopening and verified reseal for this assignment. An adjusted amount is
-- never inferred from a job observation or accepted from the browser.
create function private.attendance_v2_statement_change(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,
 previous jsonb, fresh jsonb, cutoff timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 earlier jsonb:=coalesce(previous#>'{frame,months}',jsonb_build_array(previous->'frame'));
 later jsonb:=coalesce(fresh#>'{frame,months}',jsonb_build_array(fresh->'frame'));
 a jsonb;b jsonb;k text;old_id uuid;new_id uuid;old_seal bigint;new_seal bigint;
 lo date;hi date;replacement boolean:=false;steps jsonb:='[]'::jsonb;
 prior_day jsonb; changed jsonb; rev private.attendance_v2_month_reopen_events;
begin
 if jsonb_array_length(earlier) not in (1,2) or jsonb_array_length(later)<>jsonb_array_length(earlier)
   or (previous->'mandate',previous->'participants',previous#>'{value,source}',previous#>'{value,master}',
       previous#>'{detail,start}',previous#>'{detail,end}',previous#>'{detail,rounding}',previous#>'{detail,calculation}')
     is distinct from (fresh->'mandate',fresh->'participants',fresh#>'{value,source}',fresh#>'{value,master}',
       fresh#>'{detail,start}',fresh#>'{detail,end}',fresh#>'{detail,rounding}',fresh#>'{detail,calculation}')
   or fresh->'mandate' is distinct from to_jsonb(t.mandate_id) or cutoff is null then return null;end if;
 for i in 0..jsonb_array_length(earlier)-1 loop
   a:=earlier->i;b:=later->i;
   k:=case when i=0 and jsonb_array_length(earlier)=2 then 'firstVersion' else 'version' end;
   old_id:=(previous->'value'->>k)::uuid;new_id:=(fresh->'value'->>k)::uuid;
   old_seal:=(a->>'sealVersion')::bigint;new_seal:=(b->>'sealVersion')::bigint;
   lo:=(a->>'periodStart')::date;hi:=(a->>'periodEndExclusive')::date;
   if old_id is null or new_id is null or old_seal is null or new_seal is null or new_seal<old_seal
      or (a->'periodStart',a->'periodEndExclusive') is distinct from (b->'periodStart',b->'periodEndExclusive') then return null;end if;
   -- One side of a split period may be unchanged.
   if new_id=old_id then
     if jsonb_array_length(earlier)<>2 or old_seal<>new_seal or a->'caseId' is distinct from b->'caseId' then return null;end if;
   elsif t.calculation='ordinary' then
     if not exists(
       select from private.attendance_v2_payroll_ordinary_value_offers p
       join private.attendance_v2_payroll_ordinary_value_offers n on n.expected_previous=p.offer_id
       join private.attendance_v2_payroll_ordinary_value_selections q on (q.selection_id,q.replaces_selection_id)=(n.offer_id,p.offer_id)
       where (p.offer_id,n.offer_id,p.close_result_version,n.close_result_version)=(old_id,new_id,old_seal,new_seal)
        and (p.organization_id,p.binding_version,p.payroll_version,p.mode_version,p.source_selection_id,p.master_selection_id,
             p.effective_from,p.effective_until,p.contract_id,p.close_case_id,n.close_case_id)
          =(s.organization_id,s.binding_version,s.payroll_version,s.mode_version,t.source_id,t.master_id,lo,hi,s.contract_id,
            (a->>'caseId')::uuid,(b->>'caseId')::uuid)
        and (p.rate_version,p.rule_version,p.source_family)=(n.rate_version,n.rule_version,n.source_family)
        and n.recorded_at>=cutoff and q.confirmed_at>=n.recorded_at and q.confirmed_at<n.expires_at
        and not exists(select from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id in(old_id,new_id))
     ) then return null;end if;
     replacement:=true;
   else
     if not exists(
       select from private.attendance_v2_multirate_offers p
       join private.attendance_v2_multirate_offers n on n.previous_id=p.offer_id
       join private.attendance_v2_multirate_confirmations q on q.offer_id=n.offer_id
       where (p.offer_id,n.offer_id,p.close_version,n.close_version)=(old_id,new_id,old_seal,new_seal)
        and (p.organization_id,p.binding_version,p.payroll_version,p.mode_version,p.source_selection_id,p.master_selection_id,
             p.period_from,p.period_until,p.contract_id,p.close_case_id,n.close_case_id)
          =(s.organization_id,s.binding_version,s.payroll_version,s.mode_version,t.source_id,t.master_id,lo,hi,s.contract_id,
            (a->>'caseId')::uuid,(b->>'caseId')::uuid)
        and n.recorded_at>=cutoff and q.recorded_at>=n.recorded_at and q.recorded_at<n.expires_at
        and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id in(old_id,new_id))
     ) then return null;end if;
     replacement:=true;
   end if;
   if old_seal<>new_seal then
     select e.* into strict rev from private.attendance_v2_month_reopen_events e
     join private.attendance_v2_month_reseal_links l on e.reference_id=l.reopen_reference
     where (l.result_version,l.organization_id,l.employer_id,l.office_id,l.worker_id,l.period_start,e.prior_result_version,e.mode_version)=
       (new_seal,s.organization_id,s.employer_id,s.office_id,s.staff_id,lo,old_seal,s.mode_version)
       and (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.period_end_exclusive)=
         (s.organization_id,s.employer_id,s.office_id,s.staff_id,lo,hi) and e.reopened_at>=cutoff;
     select private.attendance_v2_reseal_changes(x.days,y.days) into strict changed
      from private.attendance_v2_month_close_artifacts x join private.attendance_v2_month_close_artifacts y
       on (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.mode_version,x.period_start,x.period_end_exclusive)=
          (y.organization_id,y.employer_id,y.office_id,y.worker_id,y.mode_version,y.period_start,y.period_end_exclusive)
      where (x.case_id,x.result_version,x.head_version,y.case_id,y.result_version)=
        ((a->>'caseId')::uuid,old_seal,rev.prior_head_version,(b->>'caseId')::uuid,new_seal);
     if private.attendance_v2_reseal_changes_match(changed,rev) is distinct from true then return null;end if;
     steps:=steps||jsonb_build_object('origin','reseal','authorization',rev.reference_id,
       'days',(select jsonb_agg(x#>'{current,day}' order by x#>>'{current,day}') from jsonb_array_elements(changed) x));
   elsif a is distinct from b then
     prior_day:=private.attendance_v2_adjacent_changes(a,b);
     if prior_day is null then return null;end if;
     steps:=steps||jsonb_build_object('origin','adjacent','authorization',prior_day->'adjacentPin','days',prior_day->'adjacentDays');
   end if;
 end loop;
 if not replacement then return null;end if;
 return jsonb_build_object('changes',steps,'value',fresh->'value');
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.attendance_v2_statement_change(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,jsonb,timestamptz) from public,anon,authenticated,service_role,mcp_import;

-- Walk immutable predecessor pointers. A reviewed but unissued replacement
-- is not the baseline for the adjustment CSV. Match the last issued total,
-- preserving its exact identifiers and output pin. No payment is inferred.
create function private.attendance_v2_statement_lineage(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,
 head private.attendance_v2_statements,fresh jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 cur private.attendance_v2_statements; id uuid:=head.statement_id;
 prior_final private.attendance_v2_statement_events; prior_issue private.attendance_v2_statement_events;
 prev private.attendance_v2_statements; baseline private.attendance_v2_statements;
 first_record uuid; issued_record uuid; issued_event uuid;
 target jsonb:=fresh; proof jsonb; changes jsonb:='[]'::jsonb;
begin
 if fresh is null then return null;end if;
 if head.snapshot-'lineage'-'template' = fresh-'lineage'-'template' then id:=head.prior_id;end if;
 if id is null or not exists(select from private.attendance_v2_statements d
     join private.attendance_v2_statement_events e using(statement_id)
     where (d.employer_id,d.contract_id,d.period_start,e.stage)=(head.employer_id,head.contract_id,head.period_start,'finalize')
     and d.statement_id is distinct from case when id<>head.statement_id then head.statement_id end)
 then return '{"kind":"initial"}'::jsonb;end if;
 while id is not null loop
   select d.* into strict cur from private.attendance_v2_statements d where d.statement_id=id
     and (d.organization_id,d.employer_id,d.contract_id,d.worker_id,d.period_start,d.period_end,d.mandate_id)=
         (s.organization_id,s.employer_id,s.contract_id,s.staff_id,head.period_start,head.period_end,t.mandate_id);
   if private.attendance_v2_month_close_hash(cur.snapshot) is distinct from cur.evidence_pin
     or cur.snapshot->'participants' is distinct from fresh->'participants' then return null;end if;
   select e.* into prior_final from private.attendance_v2_statement_events e
     where e.statement_id=id and e.stage='finalize';
   select e.* into prior_issue from private.attendance_v2_statement_events e
     where e.statement_id=id and e.stage='issue';
   if cur.snapshot->'value' is distinct from target->'value' or prior_final.event_id is not null then
     proof:=private.attendance_v2_statement_change(t,s,cur.snapshot,target,coalesce(prior_final.recorded_at,cur.created_at));
     if proof is null then return null;end if;
     if first_record is null then changes:=changes||(proof->'changes');end if;
   end if;
   if prior_final.event_id is not null then
     if prior_final.actor_id<>t.actors[2] then return null;end if;
     if first_record is null then first_record:=prior_final.event_id;prev:=cur;end if;
   end if;
   if prior_issue.event_id is not null then
     if prior_final.event_id is null or prior_issue.actor_id<>t.actors[4]
       or private.attendance_v2_verification_output(cur.snapshot,prior_final.event_id)->>'pin' is distinct from prior_issue.output_pin
     then return null;end if;
     if issued_record is null then issued_record:=prior_final.event_id;issued_event:=prior_issue.event_id;baseline:=cur;end if;
   end if;
   -- Earlier superseded drafts never contributed to an issued amount.
   if prior_final.event_id is not null and cur.snapshot#>>'{lineage,kind}'='initial' then exit;end if;
   target:=cur.snapshot;
   id:=cur.prior_id;
 end loop;
 if first_record is null then return null;end if;
 if issued_record is null then baseline:=prev;end if;
 return jsonb_build_object('kind',case when issued_record is null then 'replacement' else 'adjustment' end,
   'previousRecord',first_record,'previousSeconds',prev.snapshot#>'{amount,workedSeconds}',
   'previousGross',prev.snapshot#>'{amount,grossYen}','priorRecordId',coalesce(issued_record,first_record),
   'priorIssuanceId',issued_event,'priorSeconds',baseline.snapshot#>'{amount,workedSeconds}',
   'priorGrossYen',baseline.snapshot#>'{amount,grossYen}','changes',changes);
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.attendance_v2_statement_lineage(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,private.attendance_v2_statements,jsonb) from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_statement_context(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 t private.attendance_v2_statement_terms;s private.attendance_v2_payroll_source_offers;
 c private.attendance_v2_ordinary_payroll_cases;doc private.attendance_v2_statements;
 r private.attendance_v2_contract_periods;
 ctx jsonb;parties jsonb;actor jsonb;pos int;period_from date;period_until date;
 snap jsonb;lineage jsonb;change jsonb;digest text;deadline timestamptz;step uuid;proof boolean;activation uuid;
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
 select d.* into doc from private.attendance_v2_statements d where
   (d.employer_id,d.contract_id,d.period_start)=(s.employer_id,s.contract_id,period_from)
   and not exists(select from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 if doc.statement_id is not null and (doc.worker_id,doc.organization_id,doc.period_end)
    is distinct from (s.staff_id,p_org,period_until) then return null;end if;
 lineage:=private.attendance_v2_statement_lineage(t,s,doc,snap);
 if lineage is null then return null;end if;
 if lineage->>'kind'<>'initial' then
   snap:=snap||jsonb_build_object('lineage',lineage,'template',case when lineage->>'kind'='adjustment'
     then 'ordinary-adjustment-nonpayment-v1' else 'ordinary-calculation-nonpayment-v2' end);
   change:=jsonb_build_object('kind',lineage->'kind');
   -- Only the three roles with a simulation review grant see prior
   -- totals. A file officer receives just the authorized output type.
   if pos<=3 then
     change:=change||jsonb_build_object('review',jsonb_build_object(
       'previousGross',lineage->'previousGross','previousSeconds',lineage->'previousSeconds',
       'baselineGross',lineage->'priorGrossYen','baselineSeconds',lineage->'priorSeconds',
       'days',(select coalesce(jsonb_agg(distinct d order by d),'[]') from jsonb_array_elements(lineage->'changes') a
         cross join lateral jsonb_array_elements(a->'days') d)));
   end if;
 end if;
 digest:=private.attendance_v2_month_close_hash(snap);
 if doc.statement_id is null or doc.evidence_pin<>digest then
   -- A changed statement cannot reuse approvals or output. Only the
   -- assigned reviewer may initiate the linked replacement.
   if pos<>1 then return null;end if;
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
   'summary',private.attendance_v2_verification_export_summary(snap))
   ||case when change is null then '{}'::jsonb else jsonb_build_object('correction',change) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available
 then return null;
end $$;

create or replace function public.read_attendance_v2_own_statement(
 p_org uuid,p_mode bigint,p_grant bigint,p_month date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 emp uuid;person record;doc private.attendance_v2_statements;released private.attendance_v2_statements;t private.attendance_v2_statement_terms;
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
   and not exists(select 1 from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 select * into strict t from private.attendance_v2_statement_terms where mandate_id=doc.mandate_id
  and (organization_id,disclosure_actor,disclosure_grant)=(p_org,auth.uid(),p_grant) and valid_until>clock_timestamp();
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id
  and (organization_id,employer_id,staff_id,contract_id,mode_version)=(p_org,doc.employer_id,doc.worker_id,doc.contract_id,p_mode);
 -- Find the most recent release along the unique chain. Never fall
 -- through a release that omitted employee publication or was stopped.
 with recursive chain as (
   select doc.statement_id as id,doc.prior_id as parent,0 as depth
   union all
   select d.statement_id,d.prior_id,c.depth+1 from chain c
     join private.attendance_v2_statements d on d.statement_id=c.parent
 )
 select d.* into strict released from chain c join private.attendance_v2_statements d on d.statement_id=c.id
   join private.attendance_v2_statement_events e on e.statement_id=c.id and e.stage='release'
   order by c.depth limit 1;
 if (released.organization_id,released.employer_id,released.worker_id,released.contract_id,released.mandate_id,
      released.period_start,released.period_end,released.snapshot->'participants')
    is distinct from (doc.organization_id,doc.employer_id,doc.worker_id,doc.contract_id,doc.mandate_id,
      doc.period_start,doc.period_end,doc.snapshot->'participants')
    or private.attendance_v2_month_close_hash(released.snapshot) is distinct from released.evidence_pin
    or not exists(select from private.attendance_v2_statement_events e where e.statement_id=released.statement_id and e.stage='finalize')
    or private.attendance_v2_statement_lineage(t,s,doc,doc.snapshot) is distinct from doc.snapshot->'lineage'
 then return null;end if;
 select e.publication into strict published from private.attendance_v2_statement_events e
  where e.statement_id=released.statement_id and e.stage='release' and e.actor_id=t.actors[3] and e.publication is not null;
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
 if not entry then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.statement.self','attendance_v2_statement',released.statement_id::text,auth.jwt()->>'session_id','success');
 end if;
 parties:=private.attendance_v2_verification_parties(private.attendance_v2_statement_scope(t),t.actors,clock_timestamp());
 if parties is null or parties is distinct from doc.snapshot->'participants'
   or private.attendance_v2_statement_dependencies(s,doc.snapshot->'frame') is distinct from doc.snapshot->'dependencies'
   or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from emp
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true or clock_timestamp()>=t.valid_until
 then raise check_violation;end if;
 if entry then return jsonb_build_object('start',released.period_start,'calculation',t.calculation);end if;
 return released.snapshot->'detail'||case when released.statement_id=doc.statement_id then '{}'::jsonb
   else '{"archived":true}'::jsonb end;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
 or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function private.attendance_v2_statement_context(uuid,uuid,boolean),
 public.read_attendance_v2_own_statement(uuid,bigint,bigint,date)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_statement(uuid,bigint,bigint,date) to authenticated;
