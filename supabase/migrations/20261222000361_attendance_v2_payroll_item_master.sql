-- #301/#281 Q39/Q40: independently confirmed contract-bound payroll item
-- inventory and policy pins. No monetary result, legal inference or payment.
-- Dedicated payroll-item-master-* worker/other grants supplied by 332.
create table private.attendance_v2_payroll_item_master_offers (
  offer_id uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, staff_id uuid not null,
  binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  payroll_version bigint not null references private.attendance_v2_identity_revisions(version),
  contract_id uuid not null, mode_version bigint not null check(mode_version between 1 and 9007199254740991),
  effective_from date not null, effective_until date not null,
  items jsonb not null, rounding jsonb not null,
  source_id uuid not null unique, source_fingerprint text not null unique check(source_fingerprint~'^[a-f0-9]{64}$'),
  independent_basis_id uuid not null unique, policy_basis_id uuid not null unique,
  expected_previous uuid,
  proposer_grant bigint not null references private.attendance_v2_privilege_events(version),
  confirmer_grant bigint not null references private.attendance_v2_privilege_events(version),
  proposer_actor uuid not null, confirmer_actor uuid not null, proposer_person uuid not null, confirmer_person uuid not null,
  propose_ref uuid not null unique default pg_catalog.gen_random_uuid(),
  confirm_ref uuid not null unique default pg_catalog.gen_random_uuid(),
  recorded_at timestamptz not null, expires_at timestamptz not null,
  check(pg_catalog.isfinite(effective_from) and pg_catalog.isfinite(effective_until) and effective_from<effective_until),
  check(expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes'),
  check(proposer_grant<>confirmer_grant and proposer_actor<>confirmer_actor and proposer_person<>confirmer_person),
  check(propose_ref<>confirm_ref and source_id<>independent_basis_id),
  check(policy_basis_id not in (source_id,independent_basis_id))
);
create table private.attendance_v2_payroll_item_master_evidence_keys (
  evidence_id uuid primary key, offer_id uuid not null references private.attendance_v2_payroll_item_master_offers,
  purpose text not null check(purpose in ('source','independent','policy','withdrawal')), unique(offer_id,purpose)
);
create table private.attendance_v2_payroll_item_master_proposals (
  offer_id uuid primary key references private.attendance_v2_payroll_item_master_offers,
  actor_id uuid not null, person_id uuid not null, grant_version bigint not null, proposed_at timestamptz not null
);
create table private.attendance_v2_payroll_item_master_selections (
  selection_id uuid primary key references private.attendance_v2_payroll_item_master_proposals(offer_id),
  replaces_selection_id uuid unique references private.attendance_v2_payroll_item_master_selections(selection_id),
  actor_id uuid not null, person_id uuid not null, grant_version bigint not null, confirmed_at timestamptz not null,
  check(selection_id is distinct from replaces_selection_id)
);
alter table private.attendance_v2_payroll_item_master_offers add constraint master_offer_previous
  foreign key(expected_previous) references private.attendance_v2_payroll_item_master_selections(selection_id);
create table private.attendance_v2_payroll_item_master_withdrawals (
  offer_id uuid primary key references private.attendance_v2_payroll_item_master_offers,
  basis_id uuid not null unique, withdrawn_at timestamptz not null
);
create index payroll_item_master_contract_period on private.attendance_v2_payroll_item_master_offers(employer_id,contract_id,effective_from,effective_until);
do $$
declare t text;
begin
  foreach t in array array['offers','evidence_keys','proposals','selections','withdrawals'] loop
    t:='attendance_v2_payroll_item_master_'||t;
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
    execute pg_catalog.format('create trigger payroll_item_master_immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end $$;

-- Validate a complete, explicitly classified inventory, not legal rules.
-- Every item has a canonical economic key and independent policy references.
-- No source item amount or wage is supplied by this master.
create function private.validate_attendance_v2_payroll_item_master(p_items jsonb,p_rounding jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare item jsonb; k text; id_pattern constant text:='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
 kind text; basis text; credit text; stack text; n integer;
begin
 if pg_catalog.jsonb_typeof(p_items) is distinct from 'array' or pg_catalog.jsonb_array_length(p_items) not between 1 and 100
   or pg_catalog.jsonb_typeof(p_rounding) is distinct from 'object' then return false;end if;
 if (select array_agg(key order by key) from pg_catalog.jsonb_object_keys(p_rounding) key) is distinct from
   array['amountBasisId','amountMode','amountRuleRef','stage','timeMode']::text[]
  or p_rounding->>'stage' is distinct from 'final-total' or p_rounding->>'timeMode' is distinct from 'none'
  or not coalesce(p_rounding->>'amountMode' in ('none','documented-final-held'),false)
  or (p_rounding->>'amountMode'='none' and (p_rounding->'amountBasisId' is distinct from 'null'::jsonb
      or p_rounding->'amountRuleRef' is distinct from 'null'::jsonb))
  or (p_rounding->>'amountMode'='documented-final-held' and (not coalesce((p_rounding->>'amountBasisId')~id_pattern,false)
      or not coalesce((p_rounding->>'amountRuleRef')~id_pattern,false) or p_rounding->>'amountBasisId'=p_rounding->>'amountRuleRef'))
 then return false;end if;
 for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
  if pg_catalog.jsonb_typeof(item) is distinct from 'object' or
    (select array_agg(key order by key) from pg_catalog.jsonb_object_keys(item) key) is distinct from
      array['basisRef','basisTreatment','creditRef','creditTreatment','economicKey','itemId','kind','label','rateRuleRef','sourceRef','stackingGroup','stackingMode','stackingOrder','valuationUnit']::text[]
   then return false;end if;
  foreach k in array array['itemId','economicKey','basisRef','rateRuleRef','sourceRef'] loop
   if pg_catalog.jsonb_typeof(item->k) is distinct from 'string' or not coalesce((item->>k)~id_pattern,false) then return false;end if;
  end loop;
  if pg_catalog.jsonb_typeof(item->'label') is distinct from 'string'
   or char_length(item->>'label') not between 1 and 120 or item->>'label'<>pg_catalog.btrim(item->>'label')
   or item->>'label'~'[[:cntrl:]]'
   or not coalesce(item->>'valuationUnit' in ('month','day','hour','visit','shift','fixed','distance','actual-cost'),false) then return false;end if;
  kind:=item->>'kind';basis:=item->>'basisTreatment';credit:=item->>'creditTreatment';stack:=item->>'stackingMode';
  if not coalesce(kind in ('base-pay','allowance','statutory-premium','expense'),false)
    or not coalesce(basis in ('include','exclude','not-applicable'),false)
    or not coalesce(credit in ('none','eligible-with-basis'),false)
    or not coalesce(stack in ('not-applicable','coexist','max-fixed','priority','ordered-multiply'),false)
    or (kind='expense' and (basis,credit,stack) is distinct from ('not-applicable','none','not-applicable'))
    or (kind<>'expense' and basis='not-applicable')
    or (kind='base-pay' and stack<>'not-applicable')
    or (kind in ('allowance','statutory-premium') and stack='not-applicable')
    or (credit='none' and item->'creditRef' is distinct from 'null'::jsonb)
    or (credit='eligible-with-basis' and (pg_catalog.jsonb_typeof(item->'creditRef') is distinct from 'string'
       or not coalesce((item->>'creditRef')~id_pattern,false))) then return false;end if;
  if stack='max-fixed' and item->>'valuationUnit'<>'fixed' then return false;end if;
  if stack in ('max-fixed','priority','ordered-multiply') then
    if pg_catalog.jsonb_typeof(item->'stackingGroup') is distinct from 'string' or not coalesce((item->>'stackingGroup')~id_pattern,false) then return false;end if;
  elsif item->'stackingGroup' is distinct from 'null'::jsonb then return false;end if;
  if stack in ('priority','ordered-multiply') then
    if pg_catalog.jsonb_typeof(item->'stackingOrder') is distinct from 'number' or not coalesce((item->>'stackingOrder')~'^[1-9][0-9]{0,2}$',false) then return false;end if;
  elsif item->'stackingOrder' is distinct from 'null'::jsonb then return false;end if;
 end loop;
 -- Same underlying economic item cannot be twice in the inventory.
 select count(*)::integer into n from pg_catalog.jsonb_array_elements(p_items);
 if (select count(distinct v->>'itemId')<>n or count(distinct v->>'economicKey')<>n or
        count(*) filter(where v->>'kind'='base-pay')=0 from pg_catalog.jsonb_array_elements(p_items) q(v)) then return false;end if;
 if exists(select 1 from pg_catalog.jsonb_array_elements(p_items) q(v) where v->>'stackingGroup' is not null
   group by v->>'stackingGroup' having count(distinct v->>'stackingMode')<>1 or
      (count(*) filter(where v->>'stackingOrder' is not null)<>count(distinct v->>'stackingOrder')))
 then return false;end if;
 return true;
exception when data_exception then return false;
end $$;
-- Binding, contract and employer are resolved from the current native identity,
-- never from a label or a browser-supplied identity. Paired dates must cover the
-- entire master effective interval. Existing setup/ordinary payroll is untouched.
create function private.attendance_v2_payroll_item_master_scope(o private.attendance_v2_payroll_item_master_offers,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(private.validate_attendance_v2_payroll_item_master(o.items,o.rounding) and exists(select 1
    from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_office_controls c on c.organization_id=b.organization_id
    join private.attendance_v2_identity_revisions pc on pc.version=b.payroll_version
    join private.attendance_v2_identity_revisions emp on emp.version=b.employment_version
    where (b.version,b.organization_id,b.employer_id,b.office_id,b.staff_id,b.payroll_version)=
      (o.binding_version,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.payroll_version)
      and b.binding_kind='worker' and b.payroll_version is not null
      and c.mode='formal' and c.state_version=o.mode_version
      and pc.kind='payroll' and (pc.employer_id,pc.staff_id,pc.entity_id,pc.employment_contract_id)=
        (o.employer_id,o.staff_id,o.contract_id,emp.entity_id)
      and emp.kind='employment'
      and b.valid_from<=o.effective_from and b.valid_until>=o.effective_until
      and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
      and private.attendance_v2_q11_binding_for_purpose(b.version,'payroll-item-master-read',p_at)
      and (select count(*) from private.attendance_v2_identity_live_revisions(o.employer_id,o.staff_id,p_at) r
        where r.version in (b.assignment_version,b.employment_version,b.payroll_version)
          and r.effective_from<=o.effective_from and (r.effective_until is null or r.effective_until>=o.effective_until))=3
      and not exists(select 1 from private.attendance_v2_identity_incident_state(
        o.employer_id,o.staff_id,o.effective_from,o.effective_until,p_at) i where i.blocked)),false);
$$;

-- Pinned direct responsible issuance only for the first protected workflow.
-- Pending approval cannot outlive either selected grant; completed history is
-- not rewritten when a grant later expires.
create function private.attendance_v2_payroll_item_master_grant(o private.attendance_v2_payroll_item_master_offers,p_grant bigint,p_operation text,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  subject uuid;
begin
  if p_operation not in ('payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read')
    or not private.attendance_v2_payroll_item_master_scope(o,p_at) then return null; end if;
  select s.person_id into subject from private.attendance_v2_identity_staff s where (s.employer_id,s.staff_id)=(o.employer_id,o.staff_id);
  g:=private.attendance_v2_privilege_current_event(p_grant,p_at);
  if subject is null or g.version is null or g.kind<>'grant'
    or (g.organization_id,g.employer_id,g.binding_version,g.mode_version,g.operation,g.relation,g.subject_person_id)
      is distinct from (o.organization_id,o.employer_id,o.binding_version,o.mode_version,p_operation,'other',subject)
    or g.holder_person_id=subject or g.scope_from>o.effective_from or g.scope_until<o.effective_until
    or not private.attendance_v2_privilege_use_kind(p_operation,'other')
    or not private.attendance_v2_ordinary_grant_provenance(g.version,p_at)
    or (select count(*) from private.attendance_v2_privilege_events e where
      (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.mode_version,e.operation,e.relation)=
      (o.organization_id,o.employer_id,o.binding_version,g.holder_actor_id,o.mode_version,p_operation,'other')
      and e.scope_from<=o.effective_from and e.scope_until>=o.effective_until
      and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version)<>1
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
    or not exists(select 1 from public.organization_members m join auth.users u on u.id=m.user_id
      where (m.organization_id,m.user_id)=(o.organization_id,g.holder_actor_id) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))
    then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
  if issuer.version is null or issuer.kind<>'responsible'
    or (issuer.organization_id,issuer.employer_id,issuer.holder_person_id) is distinct from
      (o.organization_id,o.employer_id,g.issued_by_person_id)
    or not private.attendance_v2_privilege_binding_is_current(issuer.binding_version,p_at)
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=issuer.binding_version and b.office_id=o.office_id)
    or not private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,
      issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,p_at)
    or not exists(select 1 from public.organization_members m join auth.users u on u.id=m.user_id
      where (m.organization_id,m.user_id)=(o.organization_id,issuer.holder_actor_id) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))
    then return null; end if;
  -- Pin membership and active Auth users under row locks before returning
  -- evidence, same employer -> mode -> session/profile -> actor lock order.
  perform 1 from auth.users u where u.id in (g.holder_actor_id,issuer.holder_actor_id)
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at) order by u.id for share;
  if (select count(*) from auth.users u where u.id in (g.holder_actor_id,issuer.holder_actor_id)
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))
    <>(case when g.holder_actor_id=issuer.holder_actor_id then 1 else 2 end) then return null;end if;
  perform 1 from public.organization_members m join public.organizations z on z.id=m.organization_id
   where m.organization_id=o.organization_id and m.user_id in (g.holder_actor_id,issuer.holder_actor_id)
    and z.deleted_at is null order by m.user_id for share of m,z;
  if (select count(*) from public.organization_members m join public.organizations z on z.id=m.organization_id
      where m.organization_id=o.organization_id and m.user_id in (g.holder_actor_id,issuer.holder_actor_id) and z.deleted_at is null)
     <>(case when g.holder_actor_id=issuer.holder_actor_id then 1 else 2 end) then return null;end if;
  return g;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create function private.attendance_v2_payroll_item_master_open(o private.attendance_v2_payroll_item_master_offers,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(o.expires_at>p_at and o.effective_from>=(p_at at time zone 'Asia/Tokyo')::date
    and not exists(select 1 from private.attendance_v2_payroll_item_master_withdrawals w where w.offer_id=o.offer_id)
    and (select count(*) from private.attendance_v2_payroll_item_master_evidence_keys k where k.offer_id=o.offer_id and
      (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent'),(o.policy_basis_id,'policy')))
      =3
    and exists(select 1 from private.attendance_v2_payroll_item_master_grant(o,o.proposer_grant,'payroll-item-master-propose',p_at) g
      where (g.holder_actor_id,g.holder_person_id)=(o.proposer_actor,o.proposer_person))
    and exists(select 1 from private.attendance_v2_payroll_item_master_grant(o,o.confirmer_grant,'payroll-item-master-confirm',p_at) g
      where (g.holder_actor_id,g.holder_person_id)=(o.confirmer_actor,o.confirmer_person))
    and not exists(select 1 from private.attendance_v2_payroll_item_master_selections v where v.selection_id=o.offer_id),false);
$$;

-- No overlapping current master per canonical contract, even across office or
-- binding versions. A change requires the exact previous selection for the
-- exact same future/current period. Partial overlap and retroactivity held.
-- Existing ordinary verification cases also hold a new master selection for
-- their overlapping scope in this first slice. Never rewrite/pay a result.
create function private.attendance_v2_payroll_item_master_available(o private.attendance_v2_payroll_item_master_offers)
returns boolean language sql stable security invoker set search_path='' as $$
  with overlapping as materialized (
    select s.selection_id,v.organization_id,v.office_id,v.staff_id,v.effective_from,v.effective_until from private.attendance_v2_payroll_item_master_selections s
    join private.attendance_v2_payroll_item_master_offers v on v.offer_id=s.selection_id
    where (v.employer_id,v.contract_id)=(o.employer_id,o.contract_id)
      and v.effective_from<o.effective_until and o.effective_from<v.effective_until
      and not exists(select 1 from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=s.selection_id)
  )
  select (case when o.expected_previous is null then (select count(*)=0 from overlapping)
     else (select count(*)=1 and bool_and(selection_id=o.expected_previous and (organization_id,office_id,staff_id,effective_from,effective_until)=
       (o.organization_id,o.office_id,o.staff_id,o.effective_from,o.effective_until)) from overlapping) end)
  and not exists(select 1 from private.attendance_v2_ordinary_payroll_cases c
    join private.attendance_v2_identity_revisions pc on pc.version=c.payroll_version and pc.kind='payroll'
    where (pc.employer_id,pc.entity_id)=(o.employer_id,o.contract_id)
      and c.period_start<o.effective_until and o.effective_from<c.period_end);
$$;

-- Confidential protected intake only. Custodian attests source documents and
-- separate independent basis. The full item inventory and policy basis are independently confirmed.
create function private.admit_attendance_v2_payroll_item_master_offer(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_mode bigint,p_from date,p_until date,p_items jsonb,p_rounding jsonb,p_source uuid,p_fingerprint text,p_basis uuid,p_policy_basis uuid,
 p_previous uuid,p_propose_grant bigint,p_confirm_grant bigint,p_expires timestamptz)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_item_master_offers%rowtype; a private.attendance_v2_privilege_events%rowtype;
 b private.attendance_v2_privilege_events%rowtype; t timestamptz; result uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or p_org is null or p_employer is null or p_office is null or p_worker is null or p_binding is null or p_payroll is null or p_contract is null
   or p_mode is null or p_from is null or p_until is null or not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until
   or not private.validate_attendance_v2_payroll_item_master(p_items,p_rounding) or p_source is null or p_basis is null or p_policy_basis is null or p_fingerprint is null
   or p_fingerprint!~'^[a-f0-9]{64}$' or p_source=p_basis or p_policy_basis in (p_source,p_basis)
   or p_propose_grant is null or p_confirm_grant is null or p_expires is null then return null; end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for update;
 if not found then return null; end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if p_from<(t at time zone 'Asia/Tokyo')::date or p_expires<=t or p_expires>t+interval '30 minutes' then return null; end if;
 o:=pg_catalog.jsonb_populate_record(null::private.attendance_v2_payroll_item_master_offers,pg_catalog.jsonb_build_object(
  'organization_id',p_org,'employer_id',p_employer,'office_id',p_office,'staff_id',p_worker,'binding_version',p_binding,
  'payroll_version',p_payroll,'contract_id',p_contract,'mode_version',p_mode,'effective_from',p_from,'effective_until',p_until,
  'items',p_items,'rounding',p_rounding,'source_id',p_source,'source_fingerprint',p_fingerprint,'independent_basis_id',p_basis,
  'policy_basis_id',p_policy_basis,'expected_previous',p_previous,'proposer_grant',p_propose_grant,'confirmer_grant',p_confirm_grant));
 a:=private.attendance_v2_payroll_item_master_grant(o,p_propose_grant,'payroll-item-master-propose',t);
 b:=private.attendance_v2_payroll_item_master_grant(o,p_confirm_grant,'payroll-item-master-confirm',t);
 if a.version is null or b.version is null or a.holder_actor_id=b.holder_actor_id or a.holder_person_id=b.holder_person_id
   or not private.attendance_v2_payroll_item_master_available(o) then return null; end if;
 t:=pg_catalog.clock_timestamp();
 if p_expires<=t or p_from<(t at time zone 'Asia/Tokyo')::date
    or private.attendance_v2_payroll_item_master_grant(o,p_propose_grant,'payroll-item-master-propose',t) is distinct from a
    or private.attendance_v2_payroll_item_master_grant(o,p_confirm_grant,'payroll-item-master-confirm',t) is distinct from b then return null;end if;
 insert into private.attendance_v2_payroll_item_master_offers(organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,contract_id,mode_version,
 effective_from,effective_until,items,rounding,source_id,source_fingerprint,independent_basis_id,policy_basis_id,expected_previous,
 proposer_grant,confirmer_grant,proposer_actor,confirmer_actor,proposer_person,confirmer_person,recorded_at,expires_at)
 values(p_org,p_employer,p_office,p_worker,p_binding,p_payroll,p_contract,p_mode,p_from,p_until,p_items,p_rounding,p_source,p_fingerprint,p_basis,p_policy_basis,p_previous,
 p_propose_grant,p_confirm_grant,a.holder_actor_id,b.holder_actor_id,a.holder_person_id,b.holder_person_id,t,p_expires) returning offer_id into result;
 insert into private.attendance_v2_payroll_item_master_evidence_keys values(p_source,result,'source'),(p_basis,result,'independent');
 insert into private.attendance_v2_payroll_item_master_evidence_keys values(p_policy_basis,result,'policy');
 return result;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_payroll_item_master_offer(p_org uuid,p_offer uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_item_master_offers%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_basis is null then return false;end if;
 select * into o from private.attendance_v2_payroll_item_master_offers where (organization_id,offer_id)=(p_org,p_offer);
 if not found then return false;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for update;
 insert into private.attendance_v2_payroll_item_master_evidence_keys values(p_basis,p_offer,'withdrawal');
 insert into private.attendance_v2_payroll_item_master_withdrawals values(p_offer,p_basis,pg_catalog.clock_timestamp());
 return true;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

-- Native browser role pin. Selection-read may use only a separately granted
-- read purpose, never one of the proposal/confirmation or prior payroll rights.
create function private.attendance_v2_payroll_item_master_browser_grant(o private.attendance_v2_payroll_item_master_offers,p_operation text,p_pin bigint,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype; pin bigint; cnt integer;
begin
 if not private.attendance_v2_privilege_session_at(p_at)
   or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=o.organization_id and p.deleted_at is null) then return null;end if;
 if p_pin is null then
   select count(*)::integer,min(e.version) into cnt,pin from private.attendance_v2_privilege_events e
   where (e.organization_id,e.employer_id,e.holder_actor_id,e.binding_version,e.operation,e.relation)=
    (o.organization_id,o.employer_id,auth.uid(),o.binding_version,p_operation,'other')
     and e.scope_from<=o.effective_from and e.scope_until>=o.effective_until
     and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version;
   if cnt<>1 then return null;end if;
 else pin:=p_pin;end if;
 g:=private.attendance_v2_payroll_item_master_grant(o,pin,p_operation,p_at);
 if g.version is null or g.holder_actor_id<>auth.uid() then return null;end if;
 return private.attendance_v2_privilege_read_candidate(o.organization_id,o.employer_id,pin,o.binding_version,p_operation,'other',
  o.effective_from,o.effective_until,o.mode_version,(p_at at time zone 'Asia/Tokyo')::date);
end $$;

-- Role-specific stage, with independent current authorization and session.
-- An opaque offer ID does not grant access.
create function private.attendance_v2_payroll_item_master_case(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_item_master_offers%rowtype; phase text; operation text; grant_pin bigint;
 t timestamptz; ref uuid; proof jsonb; label text; item_view jsonb;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
   or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
   or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null) then return null;end if;
 -- An opaque offer is not admission. Before any employer lock, require
 -- the current actor's exact protected operation at this actual stage.
 -- The checked and locked case below still proves full authority afresh.
 t:=pg_catalog.clock_timestamp();
 select v.* into o from private.attendance_v2_payroll_item_master_offers v
 where (v.organization_id,v.offer_id)=(p_org,p_offer)
  and not exists(select 1 from private.attendance_v2_payroll_item_master_withdrawals w where w.offer_id=v.offer_id)
  and exists(select 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)=(v.organization_id,v.mode_version,'formal'))
  and exists(select 1 from private.attendance_v2_privilege_events g
   join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
   where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation,g.mode_version)=
     (v.organization_id,v.employer_id,v.binding_version,auth.uid(),'grant','other',v.mode_version)
    and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.payroll_version,b.binding_kind)=
     (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.payroll_version,'worker')
    and g.scope_from<=v.effective_from and g.scope_until>=v.effective_until
    and b.valid_from<=v.effective_from and b.valid_until>=v.effective_until
    and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
    and private.attendance_v2_privilege_binding_is_current(b.version,t)
    and private.attendance_v2_ordinary_grant_provenance(g.version,t)
    and (
      (t<v.expires_at and not exists(select 1 from private.attendance_v2_payroll_item_master_selections x where x.selection_id=v.offer_id)
       and ((g.operation='payroll-item-master-propose' and g.version=v.proposer_grant and auth.uid()=v.proposer_actor
             and not exists(select 1 from private.attendance_v2_payroll_item_master_proposals x where x.offer_id=v.offer_id))
         or (g.operation='payroll-item-master-confirm' and g.version=v.confirmer_grant and auth.uid()=v.confirmer_actor
             and exists(select 1 from private.attendance_v2_payroll_item_master_proposals x where
               (x.offer_id,x.actor_id,x.person_id,x.grant_version)=(v.offer_id,v.proposer_actor,v.proposer_person,v.proposer_grant)))))
      or (not p_write and g.operation='payroll-item-master-read'
          and exists(select 1 from private.attendance_v2_payroll_item_master_selections x where
            (x.selection_id,x.actor_id,x.person_id,x.grant_version)=(v.offer_id,v.confirmer_actor,v.confirmer_person,v.confirmer_grant)
            and not exists(select 1 from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=x.selection_id)))));
 if not found then return null;end if;
 if p_write then perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for update;
 else perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_payroll_item_master_scope(o,t) then return null;end if;
 if private.attendance_v2_payroll_item_master_open(o,t) and private.attendance_v2_payroll_item_master_available(o) then
  if not exists(select 1 from private.attendance_v2_payroll_item_master_proposals p where p.offer_id=o.offer_id) and auth.uid()=o.proposer_actor then
   phase:='propose';operation:='payroll-item-master-propose';grant_pin:=o.proposer_grant;ref:=o.propose_ref;
  elsif exists(select 1 from private.attendance_v2_payroll_item_master_proposals p where p.offer_id=o.offer_id and
    (p.actor_id,p.person_id,p.grant_version)=(o.proposer_actor,o.proposer_person,o.proposer_grant)) and auth.uid()=o.confirmer_actor then
   phase:='confirm';operation:='payroll-item-master-confirm';grant_pin:=o.confirmer_grant;ref:=o.confirm_ref;
  end if;
 elsif exists(select 1 from private.attendance_v2_payroll_item_master_selections s where s.selection_id=o.offer_id and
    (s.actor_id,s.person_id,s.grant_version)=(o.confirmer_actor,o.confirmer_person,o.confirmer_grant)
     and not exists(select 1 from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=s.selection_id))
   and exists(select 1 from private.attendance_v2_payroll_item_master_proposals p
     where (p.offer_id,p.actor_id,p.person_id,p.grant_version)=(o.offer_id,o.proposer_actor,o.proposer_person,o.proposer_grant))
   and not exists(select 1 from private.attendance_v2_payroll_item_master_withdrawals w where w.offer_id=o.offer_id)
   and (select count(*) from private.attendance_v2_payroll_item_master_evidence_keys k where k.offer_id=o.offer_id and
      (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent'),(o.policy_basis_id,'policy')))
       =3
   and not exists(select 1 from private.attendance_v2_payroll_item_master_selections s
      join private.attendance_v2_payroll_item_master_offers w on w.offer_id=s.selection_id
      where s.selection_id<>o.offer_id and (w.employer_id,w.contract_id)=(o.employer_id,o.contract_id)
       and w.effective_from<o.effective_until and o.effective_from<w.effective_until and
       not exists(select 1 from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=s.selection_id)) then
   phase:='selected';operation:='payroll-item-master-read';
 end if;
 if phase is null or (p_write and phase='selected') then return null;end if;
 proof:=private.attendance_v2_payroll_item_master_browser_grant(o,operation,grant_pin,t);
 if proof is null then return null;end if;
 select s.name into strict label from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
 join public.staffs s on (s.organization_id,s.id)=(o.organization_id,a.legacy_staff_id)
 where b.version=o.binding_version and s.deleted_at is null and s.archived_at is null for share of s;
 if label is null or label<>pg_catalog.btrim(label) or char_length(label) not between 1 and 120 or label~'[[:cntrl:]]' then return null;end if;
 select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',v->'label','kind',v->'kind','valuationUnit',v->'valuationUnit',
   'basisTreatment',v->'basisTreatment','creditTreatment',v->'creditTreatment','stackingMode',v->'stackingMode',
   'stackingOrder',v->'stackingOrder','stackingGroupOrdinal',group_no) order by n) into item_view
  from (select v,n,case when v->>'stackingGroup' is not null then dense_rank() over(order by v->>'stackingGroup') else null end group_no
    from pg_catalog.jsonb_array_elements(o.items) with ordinality q(v,n)) q;
 if private.attendance_v2_payroll_item_master_browser_grant(o,operation,grant_pin,pg_catalog.clock_timestamp()) is distinct from proof
   or (phase<>'selected' and not private.attendance_v2_payroll_item_master_open(o,pg_catalog.clock_timestamp()))
 then return null;end if;
 return pg_catalog.jsonb_build_object('caseId',o.offer_id,'stage',phase,'workerLabel',label,
  'from',o.effective_from,'until',o.effective_until,'items',item_view,'roundingMode',o.rounding->>'amountMode','replacesPrior',o.expected_previous is not null,
  'expiresAt',case when phase<>'selected' then o.expires_at else null end,'actionId',ref,
  'canReauthenticateWithPassword',phase<>'selected' and public.current_user_has_password());
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_payroll_item_master_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;
begin
 v:=private.attendance_v2_payroll_item_master_case(p_organization_id,p_case_id,false);
 if v is null then return '{"status":"denied"}'::jsonb;end if;
 return '{"status":"ready"}'::jsonb||v;
end $$;

-- Limit a prefiltered same-actor candidate set; never return total numbers or
-- inaccessible rows. Each projected card goes through the exact case reader.
create function public.list_attendance_v2_payroll_item_master_cases(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ids uuid[]; x uuid; v jsonb; old_card jsonb; cards jsonb:='[]'::jsonb; at_read timestamptz;
begin
 at_read:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_privilege_session_at(at_read) or not exists(select 1 from public.profiles p
   where p.id=auth.uid() and p.last_organization_id=p_organization_id and p.deleted_at is null) then return '{"status":"denied"}'::jsonb;end if;
 select array_agg(q.offer_id order by q.offer_id) into ids from (
  select o.offer_id from private.attendance_v2_payroll_item_master_offers o where o.organization_id=p_organization_id
   and not exists(select 1 from private.attendance_v2_payroll_item_master_withdrawals w where w.offer_id=o.offer_id)
   and ((auth.uid() in (o.proposer_actor,o.confirmer_actor) and o.expires_at>at_read)
    or exists(select 1 from private.attendance_v2_privilege_events e where (e.organization_id,e.holder_actor_id,e.binding_version,e.operation,e.relation)=
      (p_organization_id,auth.uid(),o.binding_version,'payroll-item-master-read','other')
       and e.scope_from<=o.effective_from and e.scope_until>=o.effective_until
       and (private.attendance_v2_privilege_current_event(e.version,at_read)).version=e.version
       and exists(select 1 from private.attendance_v2_payroll_item_master_selections s where s.selection_id=o.offer_id
        and not exists(select 1 from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=s.selection_id))))
   order by o.offer_id limit 21) q;
 if ids is null or cardinality(ids)>20 then return '{"status":"denied"}'::jsonb;end if;
 -- Match the existing employer-before-session lock order across every row.
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
   (select o.employer_id from private.attendance_v2_payroll_item_master_offers o where o.offer_id=any(ids)) order by e.employer_id for share;
 foreach x in array ids loop
   v:=private.attendance_v2_payroll_item_master_case(p_organization_id,x,false);
   if v is not null then cards:=cards||pg_catalog.jsonb_build_array(v-'actionId'-'canReauthenticateWithPassword'-'items'-'roundingMode');end if;
 end loop;
 -- Re-read each projected card after traversing the bounded set. If either
 -- source or live stage changed, fail closed rather than disclose a partial
 -- stale inbox. Expired cards are not kept during longer reads.
 for old_card in select value from pg_catalog.jsonb_array_elements(cards) loop
   v:=private.attendance_v2_payroll_item_master_case(p_organization_id,(old_card->>'caseId')::uuid,false);
   if v is null or (v-'actionId'-'canReauthenticateWithPassword'-'items'-'roundingMode') is distinct from old_card then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if cards='[]'::jsonb or exists(select 1 from pg_catalog.jsonb_array_elements(cards) q(value) where
     q.value->>'expiresAt' is not null and (q.value->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp())
   or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
   or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',cards);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

create function public.confirm_attendance_v2_payroll_item_master_stage(p_organization_id uuid,p_case_id uuid,p_action_id uuid,p_stage text,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_payroll_item_master_offers%rowtype; v jsonb; t timestamptz; actor uuid:=auth.uid();
begin
 if p_stage not in ('propose','confirm') or p_stage is null or p_action_id is null then return '{"status":"held"}'::jsonb;end if;
 v:=private.attendance_v2_payroll_item_master_case(p_organization_id,p_case_id,true);
 if v is null or (v->>'stage',(v->>'actionId')::uuid) is distinct from (p_stage,p_action_id) then return '{"status":"held"}'::jsonb;end if;
 select * into strict o from private.attendance_v2_payroll_item_master_offers where (organization_id,offer_id)=(p_organization_id,p_case_id);
 if not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_case_id,null,p_action_id,p_reauth_token)
   then return '{"status":"held"}'::jsonb;end if;
 -- Fail transactionally after consuming a proof if authority changed; no
 -- partially recorded stage and no success on an unrecognized replay.
 if private.attendance_v2_payroll_item_master_case(p_organization_id,p_case_id,true) is distinct from v then raise check_violation;end if;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_payroll_item_master_open(o,t) or not private.attendance_v2_payroll_item_master_available(o) then raise check_violation;end if;
 if p_stage='propose' then
  insert into private.attendance_v2_payroll_item_master_proposals values(o.offer_id,actor,o.proposer_person,o.proposer_grant,t);
 else
  insert into private.attendance_v2_payroll_item_master_selections values(o.offer_id,o.expected_previous,actor,o.confirmer_person,o.confirmer_grant,t);
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_organization_id,actor,'attendance_v2.payroll-item-master.'||p_stage,'attendance_v2_payroll_item_master',p_case_id::text,
  auth.jwt()->>'session_id',p_action_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'itemCount',pg_catalog.jsonb_array_length(o.items),'modeVersion',o.mode_version));
 t:=pg_catalog.clock_timestamp();
 if t>=o.expires_at or not private.attendance_v2_privilege_session_at(t)
  or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or not private.attendance_v2_payroll_item_master_scope(o,t)
  or (private.attendance_v2_payroll_item_master_grant(o,o.proposer_grant,'payroll-item-master-propose',t)).version is distinct from o.proposer_grant
  or (private.attendance_v2_payroll_item_master_grant(o,o.confirmer_grant,'payroll-item-master-confirm',t)).version is distinct from o.confirmer_grant
  then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',case when p_stage='propose' then 'proposed' else 'selected' end);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;

-- To be used ONLY by a future independently authorized consumer. Current
-- master is NOT proof of amount, legal applicability or formal result. No current official payroll computation/output calls it.
-- Every required downstream evidence source must still be pinned. Multiple
-- active rows, missing/withdrawn/current version mismatch => null, not fallback.
create function private.resolve_attendance_v2_payroll_item_master(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_from date,p_until date,p_expected_master uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_item_master_offers%rowtype; t timestamptz;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_from is null or p_until is null or
   not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 select v.* into strict o from private.attendance_v2_payroll_item_master_selections s
 join private.attendance_v2_payroll_item_master_offers v on v.offer_id=s.selection_id
 where (v.employer_id,v.contract_id)=(p_employer,p_contract)
   and v.effective_from<p_until and p_from<v.effective_until
   and not exists(select 1 from private.attendance_v2_payroll_item_master_selections n where n.replaces_selection_id=s.selection_id);
 if (o.organization_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version) is distinct from
   (p_org,p_office,p_worker,p_binding,p_payroll) or o.effective_from>p_from or o.effective_until<p_until
   or (p_expected_master is not null and o.offer_id<>p_expected_master)
   or not private.attendance_v2_payroll_item_master_scope(o,t)
   or not exists(select 1 from private.attendance_v2_payroll_item_master_selections s
     join private.attendance_v2_payroll_item_master_proposals p on p.offer_id=s.selection_id
     where s.selection_id=o.offer_id and (s.actor_id,s.person_id,s.grant_version)=(o.confirmer_actor,o.confirmer_person,o.confirmer_grant)
      and (p.actor_id,p.person_id,p.grant_version)=(o.proposer_actor,o.proposer_person,o.proposer_grant)
      and p.proposed_at<=s.confirmed_at and s.confirmed_at<o.expires_at)
   or exists(select 1 from private.attendance_v2_payroll_item_master_withdrawals w where w.offer_id=o.offer_id)
   or (select count(*) from private.attendance_v2_payroll_item_master_evidence_keys k where k.offer_id=o.offer_id and
      (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent'),(o.policy_basis_id,'policy')))
       <>3 then return null;end if;
 return pg_catalog.jsonb_build_object('masterVersion',o.offer_id,'contractId',o.contract_id,'items',o.items,'rounding',o.rounding,
  'payrollVersion',o.payroll_version,'bindingVersion',o.binding_version,'effectiveFrom',o.effective_from,'effectiveUntil',o.effective_until,
  'sourceId',o.source_id,'sourceFingerprint',o.source_fingerprint,'independentBasisId',o.independent_basis_id,
  'policyBasisId',o.policy_basis_id,'formalResultReady',false);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_payroll_item_master_scope(private.attendance_v2_payroll_item_master_offers,timestamptz),
 private.attendance_v2_payroll_item_master_grant(private.attendance_v2_payroll_item_master_offers,bigint,text,timestamptz),
 private.attendance_v2_payroll_item_master_open(private.attendance_v2_payroll_item_master_offers,timestamptz),
 private.attendance_v2_payroll_item_master_available(private.attendance_v2_payroll_item_master_offers),
 private.admit_attendance_v2_payroll_item_master_offer(uuid,uuid,uuid,uuid,bigint,bigint,uuid,bigint,date,date,jsonb,jsonb,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz),
 private.validate_attendance_v2_payroll_item_master(jsonb,jsonb),
 private.withdraw_attendance_v2_payroll_item_master_offer(uuid,uuid,uuid),
 private.attendance_v2_payroll_item_master_browser_grant(private.attendance_v2_payroll_item_master_offers,text,bigint,timestamptz),
 private.attendance_v2_payroll_item_master_case(uuid,uuid,boolean),
 private.resolve_attendance_v2_payroll_item_master(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid),
 public.read_attendance_v2_payroll_item_master_case(uuid,uuid),public.list_attendance_v2_payroll_item_master_cases(uuid),
 public.confirm_attendance_v2_payroll_item_master_stage(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_payroll_item_master_case(uuid,uuid),public.list_attendance_v2_payroll_item_master_cases(uuid),
 public.confirm_attendance_v2_payroll_item_master_stage(uuid,uuid,uuid,text,text) to authenticated;
