-- #292. A contract period and its attendance dependency window have
-- different boundaries. Keep the month seals, exports and payments intact.
create table private.attendance_v2_contract_periods(
 period_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 employer_id uuid not null,office_id uuid not null,worker_id uuid not null,contract_id uuid not null,
 mandate_id uuid not null references private.attendance_v2_statement_terms,
 mode_version bigint not null,assignment_version bigint not null,employment_version bigint not null,
 period_start date not null,period_end date not null,window_start date not null,window_end date not null,
 rule_version bigint not null, target_id uuid not null references private.attendance_v2_recalc_targets,
 terms_pin text not null check(terms_pin~'^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 check(window_start<=period_start and period_start<period_end and period_end<=window_end
    and window_end-window_start between 1 and 100),
 unique(mandate_id,period_start,terms_pin)
);
create index attendance_v2_period_scope on private.attendance_v2_contract_periods
 (organization_id,worker_id,period_start,period_end);
alter table private.attendance_v2_contract_periods enable row level security;
alter table private.attendance_v2_contract_periods force row level security;
revoke all on private.attendance_v2_contract_periods from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_contract_period before update or delete or truncate on private.attendance_v2_contract_periods
 for each statement execute function private.attendance_v2_privilege_immutable();

-- Re-anchor to the original day every month, even after short Februaries.
-- No calculation of a payroll month from a display month.
create function private.attendance_v2_period_bounds(p_first date,p_day date,p_week int,p_premium int)
returns table (starts date,ends date,lo date,hi date)
language plpgsql immutable strict security invoker set search_path='' as $$
declare n int; first_premium date; next_premium date;
begin
 if p_first not between date '1001-01-01' and date '9998-12-31'
   or p_day not between p_first and date '9998-12-31'
   or p_week not between 0 and 6 or p_premium not between 1 and 28 then return;end if;
 n:=(extract(year from p_day)::int-extract(year from p_first)::int)*12
    +extract(month from p_day)::int-extract(month from p_first)::int;
 if p_day<(p_first+make_interval(months=>n))::date then n:=n-1;end if;
 starts:=(p_first+make_interval(months=>n))::date;
 ends:=(p_first+make_interval(months=>n+1))::date;
 first_premium:=date_trunc('month',starts::timestamp)::date+p_premium-1;
 if first_premium>starts then first_premium:=(first_premium-interval '1 month')::date;end if;
 next_premium:=date_trunc('month',ends::timestamp)::date+p_premium-1;
 if next_premium<ends then next_premium:=(next_premium+interval '1 month')::date;end if;
 lo:=first_premium-((extract(dow from first_premium)::int-p_week+7)%7);
 hi:=next_premium+((p_week-extract(dow from next_premium)::int+7)%7);
 return next;
end$$;

-- Resolve only from the current independently selected source, master,
-- worker binding, protected terms and rules. Called on admission AND reuse.
create function private.attendance_v2_period_scope(p_mandate uuid,p_day date)
returns private.attendance_v2_contract_periods language plpgsql volatile security invoker set search_path='' as $$
declare t private.attendance_v2_statement_terms%rowtype; s private.attendance_v2_payroll_source_offers%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype; r private.attendance_v2_contract_periods%rowtype;
 bounds record; rules jsonb; master jsonb; origin jsonb; terms private.attendance_v2_ordinary_payroll_cases%rowtype;
begin
 if p_mandate is null or p_day is null or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 select * into strict t from private.attendance_v2_statement_terms x where x.mandate_id=p_mandate
  and x.recorded_at<=clock_timestamp() and x.valid_until>clock_timestamp()
  and not exists(select from private.attendance_v2_statement_terms y where y.supersedes=x.mandate_id);
 select * into strict s from private.attendance_v2_payroll_source_offers x
   where (x.offer_id,x.organization_id,x.source_kind)=(t.source_id,t.organization_id,'internal');
 select * into strict b from private.attendance_v2_privilege_bindings where version=s.binding_version;
 -- Nominal range is independent of rule week / premium markers.
 select * into strict bounds from private.attendance_v2_period_bounds(t.first_period_start,p_day,0,1);
 terms:=private.attendance_v2_statement_scope(t);
 if terms.organization_id is null or bounds.starts<terms.period_start or bounds.ends>terms.period_end
    or t.first_period_end<>(t.first_period_start+interval '1 month')::date then return null;end if;
 origin:=private.resolve_attendance_v2_payroll_contract_source(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,bounds.starts,bounds.ends,t.source_id);
 master:=private.resolve_attendance_v2_payroll_item_master(s.organization_id,s.employer_id,s.office_id,s.staff_id,
   s.binding_version,s.payroll_version,s.contract_id,bounds.starts,bounds.ends,t.master_id);
 if origin->>'sourceKind' is distinct from 'internal' or master is null then return null;end if;
 rules:=private.resolve_attendance_v2_ordinary_rule_version(s.organization_id,s.employer_id,s.office_id,s.staff_id,
  b.assignment_version,b.employment_version,bounds.starts,bounds.ends,s.mode_version,null);
 if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then return null;end if;
 select * into strict bounds from private.attendance_v2_period_bounds(t.first_period_start,p_day,
   (rules->>'weekStartsOn')::int,(rules#>>'{monthlyOvertimePeriod,startDay}')::int);
 r.organization_id:=s.organization_id;r.employer_id:=s.employer_id;r.office_id:=s.office_id;r.worker_id:=s.staff_id;
 r.contract_id:=s.contract_id;r.mandate_id:=t.mandate_id;r.mode_version:=s.mode_version;
 r.assignment_version:=b.assignment_version;r.employment_version:=b.employment_version;
 r.period_start:=bounds.starts;r.period_end:=bounds.ends;r.window_start:=bounds.lo;r.window_end:=bounds.hi;
 r.rule_version:=(rules->>'ruleVersion')::bigint;
 r.terms_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(t.mandate_id,t.fingerprint,origin,master,
   terms.rate_version,rules,r.period_start,r.period_end,r.window_start,r.window_end,s.mode_version));
 return r;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

-- Use #455's queue. A period observation can never be presented as a seal.
create function private.attendance_v2_register_contract_period(p_mandate uuid,p_day date)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_contract_periods%rowtype; result uuid;
begin
 r:=private.attendance_v2_period_scope(p_mandate,p_day);
 if r.terms_pin is null then return null;end if;
 r.target_id:=private.attendance_v2_recalc_register(r.organization_id,r.employer_id,r.office_id,r.worker_id,
   'payroll-period',r.period_start,r.period_end,r.window_start,r.window_end,'payroll');
 if r.target_id is null or (private.attendance_v2_period_scope(p_mandate,p_day)).terms_pin is distinct from r.terms_pin
   then return null;end if;
 r.period_id:=gen_random_uuid();r.created_at:=clock_timestamp();
 insert into private.attendance_v2_contract_periods select (r).* on conflict do nothing returning period_id into result;
 if result is null then
   select period_id into strict result from private.attendance_v2_contract_periods x where
    (x.mandate_id,x.period_start,x.terms_pin,x.target_id)=(r.mandate_id,r.period_start,r.terms_pin,r.target_id);
 else
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
    values(r.organization_id,auth.uid(),'attendance_v2.period.register','attendance_v2_contract_period',result::text,'success');
 end if;
 return result;
end$$;

revoke all on function private.attendance_v2_period_bounds(date,date,int,int),
 private.attendance_v2_period_scope(uuid,date),private.attendance_v2_register_contract_period(uuid,date)
 from public,anon,authenticated,service_role,mcp_import;

-- Scope selects the covered work, never a historical date of issuance.
-- Retain the original admission, independent confirmation, same-JST-day
-- expiry, reauthentication, custody and responsible officer scope checks.
-- A new worker binding describes the covered work. Individual grants start
-- only at actual issuance. No existing identity, grant or decision changes.
create or replace function private.attendance_v2_payroll_setup_parties(
  d private.attendance_v2_ordinary_payroll_setup_cases,p_at timestamptz,p_pending boolean
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t record; g jsonb; a jsonb; op jsonb; independent jsonb; subject jsonb; origin jsonb;
  responsible private.attendance_v2_privilege_events%rowtype; placed uuid; contract uuid; rule text; people jsonb:='[]'::jsonb;
  today date; n integer;
begin
  today:=(p_at at time zone 'Asia/Tokyo')::date;
  if d.scope_from is null or d.scope_from>((d.recorded_at at time zone 'Asia/Tokyo')::date)
    or d.grant_valid_until<=((d.recorded_at at time zone 'Asia/Tokyo')::date)
    or d.scope_from>=d.scope_until or d.scope_until>=d.grant_valid_until or d.grant_valid_until>d.contract_valid_until
    or pg_catalog.jsonb_typeof(d.explicit_grants) is distinct from 'array'
    or pg_catalog.jsonb_array_length(d.explicit_grants) not between 1 and 16 then return null; end if;
  responsible:=private.attendance_v2_privilege_current_event(d.responsible_version,p_at);
  if responsible.kind is distinct from 'responsible' or (responsible.organization_id,responsible.employer_id,d.operator_id)
    is distinct from (d.organization_id,d.employer_id,responsible.holder_actor_id)
    or responsible.scope_from>d.scope_from or responsible.scope_until<d.scope_until
    or responsible.valid_until<d.grant_valid_until
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=responsible.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(d.organization_id,d.employer_id,d.office_id,'office-settings')
      and private.attendance_v2_privilege_binding_is_current(b.version,p_at)) then return null; end if;
  op:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,d.operator_id,p_at);
  if d.participants is null or d.participants->'legal'->>'proofKind'='ordinary-payroll-setup-current-employer-signer-v1' then
    origin:=private.attendance_v2_payroll_setup_current_signer(d.organization_id,d.employer_id,p_at,d.participants is null);
    if origin is null
      or origin is distinct from private.attendance_v2_payroll_setup_current_signer(d.organization_id,d.employer_id,
        case when d.participants is null then pg_catalog.clock_timestamp() else p_at end,false)
      or (private.attendance_v2_office_grant_issuer(d.organization_id,d.office_id,d.operator_id,p_at)).version
        is distinct from d.responsible_version
      or private.attendance_v2_ordinary_office_label(d.organization_id,d.employer_id,d.office_id,d.responsible_version)
        is distinct from d.office_label
      then return null; end if;
  else
    -- Pending or already prepared legacy packets retain their original
    -- short-lived initial evidence. Only the terminal read below differs.
    origin:=private.attendance_v2_manual_initial_signer_proof(d.organization_id,d.employer_id,p_at);
  end if;
  independent:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,d.reviewer_id,p_at);
  if op is null or origin is null or independent is null
    or (op->>'personId')::uuid is distinct from responsible.holder_person_id
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,responsible.holder_staff_id,d.operator_id,
      responsible.holder_person_id,responsible.holder_account_version,responsible.holder_authority_version,responsible.holder_incident_version,p_at)
    or (origin->>'employerSignerActorId')::uuid is distinct from d.reviewer_id
    or origin->>'employerSignerHumanIdentityId' is distinct from independent->>'personId'
    or independent->>'personId'=op->>'personId' then return null; end if;

  select count(*)::integer,(array_agg(v.actor_id))[1] into n,placed
    from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) v where v.kind='account'
      and v.effective_from<=today and (v.effective_until is null or v.effective_until>today);
  if n<>1 or placed is null then return null; end if;
  subject:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,placed,p_at);
  if (subject->>'staffId')::uuid is distinct from d.staff_id or (subject->>'assignmentVersion')::bigint is distinct from d.assignment_version
    or subject->>'personId' in (op->>'personId',independent->>'personId') then return null; end if;
  select e.entity_id into contract
    from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) e
    join private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) s
      on s.kind='assignment' and s.version=d.assignment_version and s.employment_contract_id=e.entity_id
    where e.kind='employment' and e.version=d.employment_version and s.organization_id=d.organization_id
      and e.effective_from<=d.scope_from and s.effective_from<=d.scope_from
      and (e.effective_until is null or e.effective_until>=d.contract_valid_until)
      and (s.effective_until is null or s.effective_until>=d.contract_valid_until);
  if contract is null or (p_pending and exists(
    select 1 from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) r where r.kind='payroll'
      and r.effective_from<d.contract_valid_until and (r.effective_until is null or r.effective_until>d.scope_from))) then return null; end if;
  for t in select z.value entry from pg_catalog.jsonb_array_elements(d.explicit_grants) with ordinality z(value,n) order by z.n loop
    g:=t.entry;
    rule:=g->>'operation';
    if pg_catalog.jsonb_typeof(g) is distinct from 'object'
      or (select count(*) from pg_catalog.jsonb_object_keys(g))<>2
      or rule is null or rule not in ('payroll-simulate','payroll-view-simulation','payroll-finalize','payroll-export-formal','payroll-retrieve-output')
      then return null; end if;
    a:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,(g->>'actorId')::uuid,p_at);
    if a is null or a->>'personId' in (op->>'personId',independent->>'personId',subject->>'personId')
      or exists(select 1 from pg_catalog.jsonb_array_elements(people) p where p->>'personId'=a->>'personId' and p->>'operation'=rule)
      then return null; end if;
    people:=people||pg_catalog.jsonb_build_array(a||pg_catalog.jsonb_build_object('operation',rule));
  end loop;
  return pg_catalog.jsonb_build_object('subject',subject,'operator',op,'reviewer',independent,'legal',origin,
    'employmentContractId',contract,'grants',people);
exception when data_exception then return null;
end
$$;

create or replace function private.attendance_v2_payroll_setup_state(p_org uuid,p_case uuid,p_reviewing boolean,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; t timestamptz; won boolean; confirmed boolean;
  ref uuid; org_label text; grants jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_ordinary_payroll_setup_cases w where (w.organization_id,w.decision_id)=(p_org,p_case);
  if not found or auth.uid() is distinct from (case when p_reviewing then d.reviewer_id else d.operator_id end)
    then return '{"status":"denied"}'::jsonb; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for share;
  end if;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.mode,m.state_version)=(p_org,'formal',d.mode_version) for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return '{"status":"denied"}'::jsonb; end if;
  -- Match the actual browser principal’s current selector inside this
  -- transaction, without deriving any business authority from the profile.
  perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org
    and x.deleted_at is null for share;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_onboarding_sources o
    where o.source_id=(d.participants->'legal'->>'sourceId')::uuid and o.source_version=(d.participants->'legal'->>'sourceVersion')::bigint for share;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in (
    select (x->>'actorId')::uuid from pg_catalog.jsonb_array_elements(d.participants->'grants') x
    union select d.reviewer_id union select d.operator_id union select (d.participants->'subject'->>'actorId')::uuid
  ) order by m.user_id for share;
  perform 1 from auth.users u where u.id in (
    select (x->>'actorId')::uuid from pg_catalog.jsonb_array_elements(d.participants->'grants') x
    union select d.reviewer_id union select d.operator_id union select (d.participants->'subject'->>'actorId')::uuid
  ) order by u.id for share;
  t:=pg_catalog.clock_timestamp();
  if (select count(*) from private.attendance_v2_ordinary_payroll_setup_sources s
    where s.decision_id=d.decision_id and not exists(
      select 1 from private.attendance_v2_ordinary_payroll_setup_withdrawals w where w.source_key=s.source_key))<>4
    then return '{"status":"held"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_payroll_setup_receipts o where o.decision_id=d.decision_id) into won;
  if not private.attendance_v2_privilege_session_at(t)
    or (private.attendance_v2_payroll_setup_parties(d,t,not won) is distinct from d.participants
      and not (not p_write and won and private.attendance_v2_payroll_setup_legacy_terminal_roles(d,t)))
    then return '{"status":"denied"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews s
    where (s.decision_id,s.reviewer_id,s.review_id)=(d.decision_id,d.reviewer_id,d.reviewer_ref)
      and s.confirmed_at>=d.recorded_at and s.confirmed_at<d.expires_at) into confirmed;
  ref:=case when p_reviewing then d.reviewer_ref else d.operator_ref end;
  if p_reviewing and confirmed then return pg_catalog.jsonb_build_object('status','confirmed','reviewId',ref); end if;
  if not p_reviewing and won and confirmed then return pg_catalog.jsonb_build_object('status','applied','reviewId',ref); end if;
  if t>=d.expires_at or (t at time zone 'Asia/Tokyo')::date<>(d.recorded_at at time zone 'Asia/Tokyo')::date or (not p_reviewing and not confirmed)
    then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.btrim(o.name) into org_label from public.organizations o where o.id=p_org and o.deleted_at is null;
  if org_label is null then return '{"status":"denied"}'::jsonb; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('operation',x->'operation','recipientLabel',x->'label') order by i) into grants
    from pg_catalog.jsonb_array_elements(d.participants->'grants') with ordinality list(x,i);
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',d.decision_id,'reviewId',ref,'modeVersion',d.mode_version,'expiresAt',d.expires_at,
    'organizationLabel',org_label,'officeLabel',d.office_label,'workerLabel',d.participants->'subject'->'label',
    'scopeFrom',d.scope_from,'scopeUntil',d.scope_until,'contractValidUntil',d.contract_valid_until,'grantValidUntil',d.grant_valid_until,
    'hourlyYen',d.hourly_yen,'grants',grants,'canReauthenticateWithPassword',public.current_user_has_password()));
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create or replace function public.register_attendance_v2_ordinary_payroll_setup(
  p_organization_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb; d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; g jsonb; issuer jsonb; t timestamptz; day date;
  payroll_pin bigint; bind_pin bigint; rate_pin bigint; grant_pin bigint; grant_pins bigint[]:='{}'::bigint[];
  target_person uuid; native_id uuid; grant_id uuid;
begin
  s:=private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,false,true);
  if s->>'status' is distinct from 'ready' then return s; end if;
  if (s->'review'->>'reviewId')::uuid is distinct from p_review_id or
    (s->'review'->>'canReauthenticateWithPassword')::boolean is distinct from true then return '{"status":"held"}'::jsonb; end if;
  select * into strict d from private.attendance_v2_ordinary_payroll_setup_cases q
    where (q.organization_id,q.decision_id,q.operator_id,q.operator_ref)=(p_organization_id,p_decision_id,auth.uid(),p_review_id);
  if not private.consume_attendance_v2_ordinary_payroll_setup_reauth(p_organization_id,p_decision_id,d.mode_version,p_review_id,p_reauth_token)
    then return '{"status":"held"}'::jsonb; end if;
  if private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,false,true) is distinct from s then raise check_violation; end if;
  t:=pg_catalog.clock_timestamp(); day:=(t at time zone 'Asia/Tokyo')::date;
  issuer:=d.participants->'operator'; target_person:=(d.participants->'subject'->>'personId')::uuid;
  if t>=d.expires_at or day<>(d.recorded_at at time zone 'Asia/Tokyo')::date or day<d.scope_from or day>=d.grant_valid_until then raise check_violation; end if;
  insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,employment_contract_id,state,effective_from,effective_until,
    registered_at,approved_at,approved_by,approval_basis_id)
    values('payroll',pg_catalog.gen_random_uuid(),d.employer_id,d.staff_id,(d.participants->>'employmentContractId')::uuid,
      'approved',d.scope_from,d.contract_valid_until,t,t,(d.participants->'reviewer'->>'personId')::uuid,d.contract_source)
    returning version into payroll_pin;
  insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
    assignment_version,employment_version,payroll_version,scope_basis_id,valid_from,valid_until,active)
    values(pg_catalog.gen_random_uuid(),d.organization_id,d.employer_id,d.office_id,'worker',d.staff_id,d.assignment_version,
      d.employment_version,payroll_pin,d.grant_source,d.scope_from,d.grant_valid_until,true) returning version into bind_pin;
  rate_pin:=private.record_attendance_v2_ordinary_payroll_rate(d.organization_id,d.employer_id,d.office_id,d.staff_id,d.assignment_version,
    d.employment_version,payroll_pin,d.scope_from,d.scope_until,d.hourly_yen,d.rate_source,null::bigint);
  if rate_pin is null then raise check_violation; end if;
  for g in select b.value from pg_catalog.jsonb_array_elements(d.participants->'grants') with ordinality b(value,n) order by b.n loop
    native_id:=pg_catalog.gen_random_uuid();grant_id:=pg_catalog.gen_random_uuid();
    insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,actor_person_id,
      actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,target_actor_id,target_staff_id,
      target_person_id,target_account_version,target_authority_version,target_incident_version,subject_person_id,operation,relation,
      independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
      values(native_id,d.organization_id,d.employer_id,'issue',auth.uid(),(issuer->>'staffId')::uuid,(issuer->>'personId')::uuid,
        (issuer->>'accountVersion')::bigint,(issuer->>'authorityVersion')::bigint,(issuer->>'incidentVersion')::bigint,bind_pin,grant_id,
        (g->>'actorId')::uuid,(g->>'staffId')::uuid,(g->>'personId')::uuid,(g->>'accountVersion')::bigint,
        (g->>'authorityVersion')::bigint,(g->>'incidentVersion')::bigint,target_person,g->>'operation','other',d.grant_source,
        day,d.recorded_at,d.recorded_at,d.expires_at,'Independently reviewed verification payroll permission');
    insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
      holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,subject_person_id,operation,relation,
      binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,mode_version,recorded_at)
      values(grant_id,d.organization_id,d.employer_id,'grant',true,native_id,(g->>'actorId')::uuid,(g->>'personId')::uuid,
        (g->>'staffId')::uuid,(g->>'accountVersion')::bigint,(g->>'authorityVersion')::bigint,(g->>'incidentVersion')::bigint,
        target_person,g->>'operation','other',bind_pin,d.scope_from,d.scope_until,day,d.grant_valid_until,(issuer->>'personId')::uuid,
        d.responsible_version,d.mode_version,t) returning version into grant_pin;
    grant_pins:=pg_catalog.array_append(grant_pins,grant_pin);
  end loop;
  insert into private.attendance_v2_ordinary_payroll_setup_receipts(decision_id,organization_id,payroll_version,binding_version,rate_version,grant_versions,created_at)
    values(d.decision_id,d.organization_id,payroll_pin,bind_pin,rate_pin,grant_pins,t);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(d.organization_id,auth.uid(),'attendance_v2.ordinary-payroll-setup.register','attendance_v2_ordinary_payroll',d.decision_id::text,
      auth.jwt()->>'session_id',p_review_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'payrollContractVersion',payroll_pin,
        'rateRevision',rate_pin,'grantCount',pg_catalog.cardinality(grant_pins)));
  s:=private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,false,true);
  if s is distinct from pg_catalog.jsonb_build_object('status','applied','reviewId',p_review_id) or pg_catalog.clock_timestamp()>=d.expires_at
    then raise check_violation; end if;
  return s;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;
revoke all on function private.attendance_v2_payroll_setup_parties(private.attendance_v2_ordinary_payroll_setup_cases,timestamptz,boolean),
 private.attendance_v2_payroll_setup_state(uuid,uuid,boolean,boolean),
 public.register_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.register_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text) to authenticated;
