-- #303 read-only individual valuation line after a current visit-included
-- close. Existing 401 fixed and 422 monthly result contracts stay unchanged.
-- Require both ordinary payroll/time candidate authority AND separate current
-- allocation-read authority. No aggregate, issuance, payment or output.
create function private.attendance_v2_allocation_candidate_scope(o private.attendance_v2_allocation_claim_offers,ctx jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(o.offer_id is not null and ctx is not null
  and (o.employer_id::text,o.office_id::text,o.worker_id::text,o.contract_id::text,o.payroll_version::text,o.payroll_binding::text,
    o.worker_binding::text,o.assignment_version::text,o.employment_version::text,o.mode_version::text,o.period_from::text,o.period_until::text)
  = (ctx->>'employerId',ctx->>'officeId',ctx->>'staffId',ctx->>'contractId',ctx->>'payrollVersion',ctx->>'bindingVersion',
    ctx->'workProof'->>'bindingVersion',ctx->'workProof'->>'assignmentVersion',ctx->'workProof'->>'employmentVersion',
    ctx->'proof'->>'modeVersion',ctx->>'periodStart',ctx->>'periodEndExclusive'),false)
$$;

-- A separate custody receipt pins the current variable candidate reader.
create function private.attendance_v2_allocation_candidate_authority(o private.attendance_v2_allocation_claim_offers,ctx jsonb,st jsonb)
returns private.attendance_v2_allocation_value_reader_authorities language plpgsql volatile security invoker set search_path='' as $$
declare v private.attendance_v2_allocation_value_offers%rowtype;a private.attendance_v2_allocation_value_reader_authorities%rowtype;
begin
 if private.attendance_v2_allocation_candidate_scope(o,ctx) is distinct from true or
  (st->>'operation',st->>'stage') is distinct from ('payroll-allocation-read','confirmed') then return null;end if;
 select x.* into strict v from private.attendance_v2_allocation_value_offers x where
  (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.subject_person_id,x.worker_binding,x.payroll_binding,x.assignment_version,x.employment_version,x.payroll_version,x.contract_id,x.mode_version,x.period_from,x.period_until,x.master_selection,x.item_id,x.economic_key,x.item_kind,x.valuation_unit)=
  (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_person_id,o.worker_binding,o.payroll_binding,o.assignment_version,o.employment_version,o.payroll_version,o.contract_id,o.mode_version,o.period_from,o.period_until,o.master_selection,o.item_id,o.economic_key,o.item_kind,o.valuation_unit)
   and private.attendance_v2_allocation_value_open(x);
 a:=private.attendance_v2_allocation_value_reader_authority(v,'candidate-read',(ctx->'proof'->>'grantVersion')::bigint,
  (st->>'grantVersion')::bigint,pg_catalog.clock_timestamp());
 if a.authority_id is null or a.holder_actor is distinct from auth.uid() then return null;end if;
 return a;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

create function private.attendance_v2_allocation_candidate_claim_card(o private.attendance_v2_allocation_claim_offers,ctx jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare st jsonb;v jsonb;a private.attendance_v2_allocation_value_reader_authorities%rowtype;
begin
 if private.attendance_v2_allocation_candidate_scope(o,ctx) is distinct from true then return null;end if;
 st:=private.attendance_v2_allocation_claim_actor_state(o,pg_catalog.clock_timestamp());
 if (st->>'operation',st->>'stage') is distinct from ('payroll-allocation-read','confirmed') then return null;end if;
 a:=private.attendance_v2_allocation_candidate_authority(o,ctx,st);
 if a.authority_id is null then return null;end if;
 v:=private.attendance_v2_allocation_claim_case(o.organization_id,o.offer_id,false);
 if v->>'stage' is distinct from 'confirmed' or v->>'caseId' is distinct from o.offer_id::text
  or private.attendance_v2_allocation_candidate_authority(o,ctx,st) is distinct from a then return null;end if;
 -- Only opaque allocation case identifier and necessary card labels leave.
 return pg_catalog.jsonb_build_object('claimId',o.offer_id,'workDate',v->'workDate','itemLabel',v->'itemLabel',
  'kind',v->'kind','unit',v->'unit','expiresAt',v->'expiresAt');
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function public.list_attendance_v2_allocation_value_claims(p_organization_id uuid,p_close_case_id uuid,p_after uuid default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb;o private.attendance_v2_allocation_claim_offers%rowtype;v jsonb;card jsonb;cards jsonb:='[]'::jsonb;
 examined integer:=0;overflow boolean:=false;next_cursor uuid;extra_card jsonb;extra_id uuid;t timestamptz:=pg_catalog.clock_timestamp();expires timestamptz;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id);
 if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 expires:=(ctx->>'expiresAt')::timestamptz;
 if p_after is not null then
  select x.* into o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_organization_id,p_after);
  if private.attendance_v2_allocation_candidate_claim_card(o,ctx) is null then return '{"status":"denied"}'::jsonb;end if;
 end if;
 for o in select x.* from private.attendance_v2_allocation_claim_offers x
  join private.attendance_v2_allocation_claim_reviews r on r.offer_id=x.offer_id and r.decision='confirmed'
  where x.organization_id=p_organization_id and (p_after is null or x.offer_id>p_after)
   and (x.employer_id,x.office_id,x.worker_id,x.payroll_binding,x.contract_id,x.period_from,x.period_until)=
     ((ctx->>'employerId')::uuid,(ctx->>'officeId')::uuid,(ctx->>'staffId')::uuid,(ctx->>'bindingVersion')::bigint,
       (ctx->>'contractId')::uuid,(ctx->>'periodStart')::date,(ctx->>'periodEndExclusive')::date)
   and private.attendance_v2_allocation_candidate_scope(x,ctx)
   and not exists(select 1 from private.attendance_v2_allocation_claim_offers n where n.previous_id=x.offer_id)
   and not exists(select 1 from private.attendance_v2_allocation_claim_withdrawals w where w.offer_id=x.offer_id)
   and exists(select 1 from private.attendance_v2_privilege_events g where
     (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.mode_version,g.kind,g.operation,g.relation)=
      (x.organization_id,x.employer_id,x.worker_binding,auth.uid(),x.mode_version,'grant','payroll-allocation-read','other')
     and g.scope_from<=x.work_date and g.scope_until>x.work_date and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version)
  order by x.offer_id limit 101 loop
  examined:=examined+1;if examined>100 then overflow:=true;exit;end if;
  v:=private.attendance_v2_allocation_candidate_claim_card(o,ctx);
  if v is null then continue;end if;
  if jsonb_array_length(cards)=20 then next_cursor:=(cards->19->>'claimId')::uuid;extra_card:=v;extra_id:=o.offer_id;exit;end if;
  cards:=cards||pg_catalog.jsonb_build_array(v);
  expires:=least(expires,(v->>'expiresAt')::timestamptz);
 end loop;
 for card in select x.value from jsonb_array_elements(cards) x(value) loop
  select x.* into strict o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_organization_id,(card->>'claimId')::uuid);
  if private.attendance_v2_allocation_candidate_claim_card(o,ctx) is distinct from card then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if extra_id is not null then
  select x.* into strict o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_organization_id,extra_id);
  if private.attendance_v2_allocation_candidate_claim_card(o,ctx) is distinct from extra_card then return '{"status":"denied"}'::jsonb;end if;
 end if;
 if cards='[]'::jsonb or (overflow and next_cursor is null) or expires is null or expires<=pg_catalog.clock_timestamp()
   or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id) is distinct from ctx then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','closeCaseId',p_close_case_id,'periodFrom',ctx->'periodStart','periodUntil',ctx->'periodEndExclusive',
  'expiresAt',expires,'tasks',cards,'nextCursor',next_cursor);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end$$;

create function public.read_attendance_v2_allocation_value_candidate(p_organization_id uuid,p_close_case_id uuid,p_claim_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_allocation_claim_offers%rowtype;a private.attendance_v2_month_close_artifacts%rowtype;
 ctx jsonb;st jsonb;claim_view jsonb;basis jsonb;day_entry jsonb;src jsonb;policy jsonb;expires timestamptz;held text;result jsonb;
 authority private.attendance_v2_allocation_value_reader_authorities%rowtype;
begin
 -- No guessed foreign claim can authorize a case lock or disclosure.
 select x.* into o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_organization_id,p_claim_id);
 if not found or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
  or not exists(select 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_organization_id and x.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 st:=private.attendance_v2_allocation_claim_actor_state(o,pg_catalog.clock_timestamp());
 if (st->>'operation',st->>'stage') is distinct from ('payroll-allocation-read','confirmed') then return '{"status":"denied"}'::jsonb;end if;
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id);
 if private.attendance_v2_allocation_candidate_scope(o,ctx) is distinct from true then return '{"status":"denied"}'::jsonb;end if;
 authority:=private.attendance_v2_allocation_candidate_authority(o,ctx,st);
 if authority.authority_id is null then return '{"status":"denied"}'::jsonb;end if;
 claim_view:=private.attendance_v2_allocation_claim_case(p_organization_id,p_claim_id,false);
 if claim_view->>'stage' is distinct from 'confirmed' or claim_view->>'caseId' is distinct from p_claim_id::text then return '{"status":"denied"}'::jsonb;end if;
 expires:=least((ctx->>'expiresAt')::timestamptz,(claim_view->>'expiresAt')::timestamptz);
 basis:=private.attendance_v2_allocation_claim_basis(o,pg_catalog.clock_timestamp());
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin then return '{"status":"denied"}'::jsonb;end if;
 a:=private.attendance_v2_ordinary_calculation_sealed_case(p_organization_id,p_close_case_id);
 if a.case_id is null or a.result_version::text is distinct from ctx->>'sealVersion' then return '{"status":"denied"}'::jsonb;end if;
 select d.v into strict day_entry from jsonb_array_elements(a.days) d(v) where d.v->>'day'=o.work_date::text;
 if (day_entry->>'sourceKind',day_entry->>'state',day_entry->>'sourcePin') is distinct from ('visit-duty','work',basis->>'actualPin')
  or day_entry->>'assignmentVersion' is distinct from o.assignment_version::text
  or day_entry->>'employmentVersion' is distinct from o.employment_version::text then held:='source-version';end if;
 src:=private.resolve_attendance_v2_payroll_contract_source(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.payroll_binding,o.payroll_version,
  o.contract_id,o.period_from,o.period_until,null);
 if src->>'sourceKind' is distinct from 'internal' then held:=coalesce(held,'source-selection');end if;
 if held is null then
  policy:=private.resolve_attendance_v2_allocation_value_policy(o);
  if policy is null or policy->'sourceSelection' is distinct from src->'selectionId' or policy->>'policyVersion' is distinct from authority.offer_id::text then held:='policy';end if;
 end if;
 -- Re-observe every source after the last potentially blocking source/master
 -- and policy lookup. In particular V1 writers do not share employer locks.
 if private.resolve_attendance_v2_payroll_contract_source(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.payroll_binding,o.payroll_version,
  o.contract_id,o.period_from,o.period_until,null) is distinct from src then return '{"status":"denied"}'::jsonb;end if;
 if held is null and private.resolve_attendance_v2_allocation_value_policy(o) is distinct from policy then return '{"status":"denied"}'::jsonb;end if;
 if private.attendance_v2_allocation_claim_basis(o,pg_catalog.clock_timestamp()) is distinct from basis
  or private.attendance_v2_ordinary_calculation_sealed_case(p_organization_id,p_close_case_id) is distinct from a
  or private.attendance_v2_allocation_claim_case(p_organization_id,p_claim_id,false) is distinct from claim_view
  or private.attendance_v2_allocation_claim_actor_state(o,pg_catalog.clock_timestamp()) is distinct from st
  or private.attendance_v2_allocation_candidate_authority(o,ctx,st) is distinct from authority
  or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_close_case_id) is distinct from ctx
  or expires is null or expires<=pg_catalog.clock_timestamp() then return '{"status":"denied"}'::jsonb;end if;
 result:=pg_catalog.jsonb_build_object('closeCaseId',p_close_case_id,'claimId',p_claim_id,'workDate',o.work_date,
  'periodFrom',o.period_from,'periodUntil',o.period_until,'itemLabel',o.item_label,'kind',o.item_kind,'unit',o.valuation_unit,
  'expiresAt',expires,'formalPayroll',false,'wholeMonthTotalReady',false);
 if held is not null then return result||pg_catalog.jsonb_build_object('status','held','reason',held);end if;
 if private.attendance_v2_allocation_operand(o.valuation_unit,claim_view->>'operand') is distinct from true then return '{"status":"denied"}'::jsonb;end if;
 -- Raw original precision only; server arithmetic, no aggregate or rate
 -- rule ID/economic ID/protected receipt identifiers beyond the opaque case.
 return result||pg_catalog.jsonb_build_object('status','ready','operand',claim_view->'operand','method',policy->'method',
  'unitYen',policy->'unitYen','basisTreatment',policy->'basisTreatment',
  'linePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,basis,claim_view,src,policy,authority.authority_id,day_entry)));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end$$;

revoke all on function private.attendance_v2_allocation_candidate_scope(private.attendance_v2_allocation_claim_offers,jsonb),
 private.attendance_v2_allocation_candidate_claim_card(private.attendance_v2_allocation_claim_offers,jsonb),
 private.attendance_v2_allocation_candidate_authority(private.attendance_v2_allocation_claim_offers,jsonb,jsonb),
 public.list_attendance_v2_allocation_value_claims(uuid,uuid,uuid),public.read_attendance_v2_allocation_value_candidate(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_allocation_value_claims(uuid,uuid,uuid),public.read_attendance_v2_allocation_value_candidate(uuid,uuid,uuid) to authenticated;
