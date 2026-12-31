-- #281 / #301. A second independently confirmed correction may arrive
-- before the first one is used by a statement. Never turn the intermediate
-- offers into drafts, releases, or new baselines for the adjustment CSV.
create function private.attendance_v2_statement_value_chain(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,
 frame jsonb,first_id uuid,last_id uuid,cutoff timestamptz)
returns boolean language plpgsql stable strict security invoker set search_path='' as $$
declare
 id uuid:=last_id; row_data record; upper_bound timestamptz:='infinity'::timestamptz; proof jsonb;
 hops integer:=0;
begin
 -- Walk backwards from the already revalidated latest value. Every
 -- predecessor must be independently confirmed BEFORE the next offer.
 -- The strictly decreasing timestamp also prevents circular histories.
 while id is not null loop
   select x.* into strict row_data from (
     select n.expected_previous parent,n.recorded_at,q.confirmed_at,
       jsonb_build_array(n.rate_version,n.rule_version,n.source_family,n.visit_seal_pin,
         n.packet->'legalRates',n.packet->'nonworkPay',n.packet->'version',
         (select jsonb_agg(v-'amountYen'-'eligibilityBasisId' order by v->>'itemId')
            from jsonb_array_elements(n.packet->'values') v),
         n.proposer_grant,n.confirmer_grant,n.proposer_actor,n.confirmer_actor,n.proposer_person,n.confirmer_person) identity_pins
     from private.attendance_v2_payroll_ordinary_value_offers n
     join private.attendance_v2_payroll_ordinary_value_proposals p using(offer_id)
     join private.attendance_v2_payroll_ordinary_value_selections q on q.selection_id=n.offer_id
     where t.calculation='ordinary' and n.offer_id=id
       and (n.organization_id,n.employer_id,n.office_id,n.staff_id,n.binding_version,n.payroll_version,
            n.contract_id,n.mode_version,n.source_selection_id,n.master_selection_id,
            n.effective_from,n.effective_until,n.close_case_id,n.close_result_version)=
           (s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_version,s.payroll_version,
            s.contract_id,s.mode_version,t.source_id,t.master_id,(frame->>'periodStart')::date,
            (frame->>'periodEndExclusive')::date,(frame->>'caseId')::uuid,(frame->>'sealVersion')::bigint)
       and q.replaces_selection_id is not distinct from n.expected_previous
       and (p.actor_id,p.person_id,p.grant_version)=(n.proposer_actor,n.proposer_person,n.proposer_grant)
       and (q.actor_id,q.person_id,q.grant_version)=(n.confirmer_actor,n.confirmer_person,n.confirmer_grant)
       and n.recorded_at<=p.proposed_at and p.proposed_at<=q.confirmed_at and q.confirmed_at<n.expires_at
       and not exists(select from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=n.offer_id)
       and (select count(*) from private.attendance_v2_payroll_ordinary_value_evidence_keys k
          where k.offer_id=n.offer_id and (k.evidence_id,k.purpose) in
           ((n.source_id,'source'),(n.independent_basis_id,'independent'),(n.policy_basis_id,'policy'),
            ((n.packet->>'nonworkBasisId')::uuid,'nonwork')))=4
     union all
     select n.previous_id,n.recorded_at,q.recorded_at,
       jsonb_build_array(n.packet-'facts',
         n.proposer_grant,n.confirmer_grant,n.proposer_actor,n.confirmer_actor,n.proposer_person,n.confirmer_person)
     from private.attendance_v2_multirate_offers n
     join private.attendance_v2_multirate_proposals p using(offer_id)
     join private.attendance_v2_multirate_confirmations q using(offer_id)
     where t.calculation='multirate' and n.offer_id=id
       and (n.organization_id,n.employer_id,n.office_id,n.staff_id,n.binding_version,n.payroll_version,
            n.contract_id,n.mode_version,n.source_selection_id,n.master_selection_id,
            n.period_from,n.period_until,n.close_case_id,n.close_version)=
           (s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_version,s.payroll_version,
            s.contract_id,s.mode_version,t.source_id,t.master_id,(frame->>'periodStart')::date,
            (frame->>'periodEndExclusive')::date,(frame->>'caseId')::uuid,(frame->>'sealVersion')::bigint)
       and (p.actor_id,p.person_id,p.grant_version)=(n.proposer_actor,n.proposer_person,n.proposer_grant)
       and (q.actor_id,q.person_id,q.grant_version)=(n.confirmer_actor,n.confirmer_person,n.confirmer_grant)
       and n.recorded_at<=p.recorded_at and p.recorded_at<=q.recorded_at and q.recorded_at<n.expires_at
       and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id=n.offer_id)
       and (select count(*) from private.attendance_v2_multirate_materials k
          where k.offer_id=n.offer_id and k.purpose in ('source','independent','policy'))=3
   ) x;
   if hops=0 then proof:=row_data.identity_pins;end if;
   if proof is distinct from row_data.identity_pins or row_data.confirmed_at>upper_bound
      or row_data.recorded_at>=upper_bound then return false;end if;
   if id=first_id then return hops>=2 and row_data.confirmed_at<=cutoff;end if;
   if row_data.recorded_at<cutoff then return false;end if;
   upper_bound:=row_data.recorded_at;
   id:=row_data.parent;
   hops:=hops+1;
 end loop;
 return false;
exception when data_exception or no_data_found or too_many_rows then return false;
end$$;
revoke all on function private.attendance_v2_statement_value_chain(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,uuid,uuid,timestamptz) from public,anon,authenticated,service_role,mcp_import;

-- The existing one-step and reseal checks stay authoritative. A gap may
-- only be bridged on the exact same time frame, with the same approvals.
create or replace function private.attendance_v2_statement_change(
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
     ) and (previous->'frame' is distinct from fresh->'frame' or
        private.attendance_v2_statement_value_chain(t,s,a,old_id,new_id,cutoff) is not true) then return null;end if;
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
     ) and (previous->'frame' is distinct from fresh->'frame' or
        private.attendance_v2_statement_value_chain(t,s,a,old_id,new_id,cutoff) is not true) then return null;end if;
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
