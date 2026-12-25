-- #302 / §11. Read-only exact source projection for an authenticated
-- same-person, same-employment, same-seal payroll candidate. Never extends
-- the #283 time-only grant to salary: a second, payroll-bound purpose is
-- independently proved. No formal result, mutation, external amount or CSV.
create function private.attendance_v2_ordinary_payroll_candidate_context(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype; g private.attendance_v2_privilege_events%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype; i private.attendance_v2_privilege_events%rowtype;
 t timestamptz; today date; proof jsonb; work_proof jsonb; contract uuid; label text; owner_actor uuid; n bigint; principals bigint;
begin
 if p_org is null or p_case is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
   or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
 then return null;end if;
 -- No case lookup can lock an employer on strength of a guessed case id or
 -- a holder of only the time-reading purpose. This prefilter is not authority.
 t:=pg_catalog.clock_timestamp();
 if not exists(select 1 from private.attendance_v2_month_close_artifacts x
    join private.attendance_v2_month_close_cases c on c.case_id=x.case_id
    join private.attendance_v2_privilege_bindings original on original.version=c.binding_version
    join private.attendance_v2_privilege_bindings y on
     (y.organization_id,y.employer_id,y.office_id,y.staff_id,y.binding_kind,y.assignment_version,y.employment_version)=
     (x.organization_id,x.employer_id,x.office_id,x.worker_id,'worker',original.assignment_version,original.employment_version)
    join private.attendance_v2_privilege_events e on (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.kind,e.operation,e.relation,e.mode_version)=
     (x.organization_id,x.employer_id,y.version,auth.uid(),'grant','payroll-ordinary-candidate-read','other',x.mode_version)
    where (x.organization_id,x.case_id)=(p_org,p_case) and y.payroll_version is not null
     and e.scope_from<=x.period_start and e.scope_until>=x.period_end_exclusive
     and y.valid_from<=x.period_start and y.valid_until>=x.period_end_exclusive
     and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version
     and private.attendance_v2_q11_binding_for_purpose(y.version,'payroll-ordinary-candidate-read',t)
     and private.attendance_v2_ordinary_grant_provenance(e.version,t)) then return null;end if;
 a:=private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case);
 if a.case_id is null then return null;end if;
 work_proof:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive);
 if work_proof is null then return null;end if;
 -- The reusable time reader obtained the employer, office, session and
 -- workspace locks. Bind the second purpose to that exact employment.
 t:=pg_catalog.clock_timestamp();today:=(t at time zone 'Asia/Tokyo')::date;
 select e.* into strict g from private.attendance_v2_privilege_events e
  join private.attendance_v2_privilege_bindings x on x.version=e.binding_version
  where (e.organization_id,e.employer_id,e.holder_actor_id,e.kind,e.operation,e.relation,e.mode_version)=
   (p_org,a.employer_id,auth.uid(),'grant','payroll-ordinary-candidate-read','other',a.mode_version)
   and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_kind,x.assignment_version,x.employment_version)=
    (p_org,a.employer_id,a.office_id,a.worker_id,'worker',(work_proof->>'assignmentVersion')::bigint,(work_proof->>'employmentVersion')::bigint)
   and x.payroll_version is not null and e.scope_from<=a.period_start and e.scope_until>=a.period_end_exclusive
   and x.valid_from<=a.period_start and x.valid_until>=a.period_end_exclusive
   and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version;
 select x.* into strict b from private.attendance_v2_privilege_bindings x where x.version=g.binding_version;
 select pc.entity_id into strict contract from private.attendance_v2_identity_revisions pc
  join private.attendance_v2_identity_revisions emp on emp.version=b.employment_version and emp.kind='employment'
  where (pc.version,pc.employer_id,pc.staff_id,pc.kind,pc.employment_contract_id)=
   (b.payroll_version,a.employer_id,a.worker_id,'payroll',emp.entity_id)
   and pc.effective_from<=a.period_start and (pc.effective_until is null or pc.effective_until>=a.period_end_exclusive);
 if not private.attendance_v2_q11_binding_for_purpose(b.version,'payroll-ordinary-candidate-read',t)
   or not private.attendance_v2_ordinary_grant_provenance(g.version,t) then return null;end if;
 i:=private.attendance_v2_privilege_current_event(g.basis_version,t);
 if i.version is null or i.kind is distinct from 'responsible'
   or (i.organization_id,i.employer_id,i.holder_person_id) is distinct from (p_org,a.employer_id,g.issued_by_person_id)
   or not exists(select 1 from private.attendance_v2_privilege_bindings ib where ib.version=i.binding_version and ib.office_id=a.office_id)
   or not private.attendance_v2_privilege_binding_is_current(i.binding_version,t)
 then return null;end if;
 select r.worker_actor_id into strict owner_actor from private.attendance_v2_worker_binding_case_applications x
   join private.attendance_v2_worker_binding_cases r on r.case_id=x.case_id
   where x.binding_version=(work_proof->>'bindingVersion')::bigint and r.action='issue'
     and (r.organization_id,r.employer_id,r.office_id,r.worker_id,r.assignment_version,r.employment_version)=
         (p_org,a.employer_id,a.office_id,a.worker_id,b.assignment_version,b.employment_version);
 if owner_actor is null or owner_actor=auth.uid() then return null;end if;
 select count(distinct x.id) into principals from unnest(array[g.holder_actor_id,i.holder_actor_id,owner_actor]) x(id);
 perform 1 from auth.users u where u.id in(g.holder_actor_id,i.holder_actor_id,owner_actor)
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t) order by u.id for share;
 get diagnostics n=row_count;
 if n<>principals then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=p_org
   and m.user_id in(g.holder_actor_id,i.holder_actor_id,owner_actor) order by m.user_id for share;
 get diagnostics n=row_count;
 if n<>principals then return null;end if;
 select pg_catalog.btrim(s.name) into strict label from private.attendance_v2_identity_revisions r
  join public.staffs s on (s.organization_id,s.id,s.user_id)=(p_org,r.legacy_staff_id,owner_actor)
  where r.version=b.assignment_version and s.deleted_at is null and s.archived_at is null for share of s;
 if label is null or char_length(label) not between 1 and 120 or label~'[[:cntrl:]]' then return null;end if;
 proof:=private.attendance_v2_privilege_read_candidate(p_org,a.employer_id,g.version,b.version,'payroll-ordinary-candidate-read','other',
   a.period_start,a.period_end_exclusive,a.mode_version,today);
 t:=pg_catalog.clock_timestamp();
 if proof is null or proof->'designationVersion' is distinct from to_jsonb(i.version)
   or (private.attendance_v2_privilege_current_event(g.version,t)).version is distinct from g.version
   or (private.attendance_v2_privilege_current_event(i.version,t)).version is distinct from i.version
   or not private.attendance_v2_q11_binding_for_purpose(b.version,'payroll-ordinary-candidate-read',t)
   or not private.attendance_v2_ordinary_grant_provenance(g.version,t)
   or not private.attendance_v2_privilege_session_at(t)
   or (t at time zone 'Asia/Tokyo')::date is distinct from today then return null;end if;
 return pg_catalog.jsonb_build_object('caseId',a.case_id,'workerLabel',label,'periodStart',a.period_start,
   'periodEndExclusive',a.period_end_exclusive,'sealVersion',a.result_version,'employerId',a.employer_id,'officeId',a.office_id,
   'staffId',a.worker_id,'contractId',contract,'payrollVersion',b.payroll_version,'bindingVersion',b.version,
   'expiresAt',least((work_proof->>'expiresAt')::timestamptz,
      least(g.valid_until,i.valid_until,b.valid_until)::timestamp at time zone 'Asia/Tokyo'),'proof',proof,'workProof',work_proof);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_ordinary_payroll_candidate_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; time_evidence jsonb; time_frame jsonb; src jsonb; master jsonb; evidence jsonb; money jsonb;
 source_kind text; rule_no bigint; expires timestamptz; hold text;
 binding_no bigint; payroll_no bigint; office uuid; employer uuid; worker uuid; contract uuid; d1 date; d2 date;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id);
 if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 binding_no:=(ctx->>'bindingVersion')::bigint;payroll_no:=(ctx->>'payrollVersion')::bigint;
 employer:=(ctx->>'employerId')::uuid;office:=(ctx->>'officeId')::uuid;worker:=(ctx->>'staffId')::uuid;contract:=(ctx->>'contractId')::uuid;
 d1:=(ctx->>'periodStart')::date;d2:=(ctx->>'periodEndExclusive')::date;expires:=(ctx->>'expiresAt')::timestamptz;
 <<collect>>
 begin
  time_evidence:=private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_case_id);
  if time_evidence is null then return '{"status":"denied"}'::jsonb;end if;
  expires:=least(expires,(time_evidence->>'expiresAt')::timestamptz);
  if time_evidence->>'status'='held' then
    hold:=case time_evidence->>'reason' when 'versions' then 'versions' when 'rule' then 'rule'
      when 'period' then 'boundary' when 'boundary' then 'boundary' else 'actual' end;
    exit collect;
  end if;
  time_frame:=time_evidence->'frame';
  if time_evidence->>'status' is distinct from 'ready' or time_frame->'caseId' is distinct from ctx->'caseId'
    or time_frame->'sealVersion' is distinct from ctx->'sealVersion' or time_frame->'periodStart' is distinct from ctx->'periodStart'
    or time_frame->'periodEndExclusive' is distinct from ctx->'periodEndExclusive'
  then hold:='versions';exit collect;end if;
  rule_no:=(time_frame->'rule'->>'ruleVersion')::bigint;
  src:=private.resolve_attendance_v2_payroll_contract_source(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  source_kind:=src->>'sourceKind';
  if not coalesce(source_kind in ('internal','external-confirmed'),false) then hold:='source';exit collect;end if;
  master:=private.resolve_attendance_v2_payroll_item_master(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  if master is null then hold:='master';exit collect;end if;
  if master->'rounding'->>'amountMode' is distinct from 'none' then hold:='rounding';exit collect;end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  if evidence is null then hold:='value';exit collect;end if;
  if evidence->'closeCaseId' is distinct from ctx->'caseId' or evidence->'closeResultVersion' is distinct from ctx->'sealVersion'
   or evidence->'ruleVersion' is distinct from to_jsonb(rule_no)
   or evidence->'sourceSelectionId' is distinct from src->'selectionId' or evidence->'masterSelectionId' is distinct from master->'masterVersion'
   or evidence->'basis'->'source' is distinct from src or evidence->'basis'->'master' is distinct from master
  then hold:='versions';exit collect;end if;
  -- Only numeric text, the exact supported category, bounded labels, and
  -- opaque stacking groups leave the native read. No wage/rule documents,
  -- employment IDs, approval basis IDs, or an external result were opened.
  money:=pg_catalog.jsonb_build_object(
   'sourceKind',source_kind,'hourlyYen',evidence->'basis'->>'hourlyYen','roundingMode','none',
   'statutory',(select jsonb_agg(pg_catalog.jsonb_build_object(
      'category',c.v->'category','requiredBps',c.v->'requiredBps',
      'proposedBps',case when c.v->'proposedItemId'='null'::jsonb then to_jsonb(0) else x.v->'proposedBps' end)
      order by array_position(array['ordinary-overtime','over60','holiday','night'],c.v->>'category'))
     from jsonb_array_elements(evidence->'packet'->'legalRates') c(v)
     left join jsonb_array_elements(evidence->'packet'->'values') x(v) on x.v->'itemId'=c.v->'proposedItemId'),
   'allowances',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object(
      'label',m.v->'label','amountYen',x.v->>'amountYen','creditCategory',x.v->'creditCategory','stackingMode',m.v->'stackingMode',
      'stackingGroup',case when m.v->'stackingGroup'<>'null'::jsonb then private.attendance_v2_month_close_hash(m.v->'stackingGroup') end)
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='allowance'),
   'expenses',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object('label',m.v->'label','amountYen',x.v->>'amountYen')
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='expense'));
 end collect;
 if expires is null or pg_catalog.clock_timestamp()>=expires
   or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id) is distinct from ctx then return '{"status":"denied"}'::jsonb;end if;
 if hold is not null then return pg_catalog.jsonb_build_object('status','held','caseId',p_case_id,'periodStart',d1,
   'periodEndExclusive',d2,'expiresAt',expires,'reason',hold,
   'valuePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,src,master,evidence,hold)));end if;
 if money is null or private.resolve_attendance_v2_payroll_ordinary_value(
    p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,(evidence->>'valueVersion')::uuid) is distinct from evidence
   or pg_catalog.clock_timestamp()>=expires then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','expiresAt',expires,'frame',time_frame,'money',money,
   'valuePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,src,master,evidence,money)));
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

-- Worklist returns only current authenticated cards. Missing monetary
-- evidence is a normal held state discoverable from that authorized case.
-- Cap traversal, hold if the bound is exceeded, never reveal total counts.
create function public.list_attendance_v2_ordinary_payroll_candidate_cases(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz; candidate record; ctx jsonb; previous jsonb; checked jsonb:='[]'::jsonb; cards jsonb:='[]'::jsonb; n integer:=0;
begin
 if p_organization_id is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
   or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 t:=pg_catalog.clock_timestamp();
 for candidate in select distinct a.case_id,a.employer_id,a.period_start from private.attendance_v2_month_close_artifacts a
  join private.attendance_v2_close_heads h on
   (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version,h.state)=
   (a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version,a.head_version,'finalized')
  join private.attendance_v2_month_close_cases c on c.case_id=a.case_id
  join private.attendance_v2_privilege_bindings original on original.version=c.binding_version
  join private.attendance_v2_privilege_bindings y on
   (y.organization_id,y.employer_id,y.office_id,y.staff_id,y.binding_kind,y.assignment_version,y.employment_version)=
   (a.organization_id,a.employer_id,a.office_id,a.worker_id,'worker',original.assignment_version,original.employment_version)
  join private.attendance_v2_privilege_events e on (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.kind,e.operation,e.relation,e.mode_version)=
   (a.organization_id,a.employer_id,y.version,auth.uid(),'grant','payroll-ordinary-candidate-read','other',a.mode_version)
  where a.organization_id=p_organization_id and y.payroll_version is not null
    and a.period_end_exclusive<=(t at time zone 'Asia/Tokyo')::date
    and e.scope_from<=a.period_start and e.scope_until>=a.period_end_exclusive
    and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version
    and private.attendance_v2_q11_binding_for_purpose(y.version,'payroll-ordinary-candidate-read',t)
    and private.attendance_v2_ordinary_grant_provenance(e.version,t)
  order by a.employer_id,a.period_start desc,a.case_id limit 41 loop
   n:=n+1;if n>40 then return '{"status":"denied"}'::jsonb;end if;
   ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,candidate.case_id);
   if ctx is null then continue;end if;
   checked:=checked||pg_catalog.jsonb_build_array(ctx);
   if jsonb_array_length(checked)>20 then return '{"status":"denied"}'::jsonb;end if;
   cards:=cards||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',ctx->'caseId','workerLabel',ctx->'workerLabel',
     'periodStart',ctx->'periodStart','periodEndExclusive',ctx->'periodEndExclusive','expiresAt',ctx->'expiresAt'));
 end loop;
 for previous in select v from jsonb_array_elements(checked) q(v) loop
   if private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,(previous->>'caseId')::uuid) is distinct from previous
    or (previous->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp() then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if cards='[]'::jsonb or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','cases',cards);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

revoke all on function private.attendance_v2_ordinary_payroll_candidate_context(uuid,uuid),
 public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid),public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid),
 public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid) to authenticated;
