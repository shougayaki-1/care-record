-- #303/Q39–42: separately attested variable-item valuation policy.
-- Never reuse a fixed 401 packet as a variable rule. A protected authority
-- basis for the expressly variable material and distinct human roles are
-- required. This stores policy evidence, not payroll amounts or payment.
create table private.attendance_v2_allocation_value_offers (
 offer_id uuid primary key default pg_catalog.gen_random_uuid(),
 previous_id uuid unique references private.attendance_v2_allocation_value_offers,
 organization_id uuid not null,employer_id uuid not null,office_id uuid not null,worker_id uuid not null,
 subject_actor_id uuid not null,subject_person_id uuid not null,
 worker_binding bigint not null references private.attendance_v2_privilege_bindings(version),
 payroll_binding bigint not null references private.attendance_v2_privilege_bindings(version),
 assignment_version bigint not null,employment_version bigint not null,payroll_version bigint not null,contract_id uuid not null,
 mode_version bigint not null,period_from date not null,period_until date not null,
 source_selection uuid not null references private.attendance_v2_payroll_source_selections(selection_id),
 master_selection uuid not null references private.attendance_v2_payroll_item_master_selections(selection_id),
 item_id uuid not null,economic_key uuid not null,item_label text not null,
 item_kind text not null check(item_kind in ('allowance','expense')),
 valuation_unit text not null check(valuation_unit in ('visit','distance','actual-cost')),
 method text not null check(method in ('per-unit','actual-cost-in-full')),unit_yen text,
 source_id uuid not null unique,source_fingerprint text not null unique check(source_fingerprint~'^[a-f0-9]{64}$'),
 policy_basis_id uuid not null,independent_basis_id uuid not null,authority_basis_id uuid not null,
 basis_pin text not null check(basis_pin~'^[a-f0-9]{64}$'),
 proposer_grant bigint not null references private.attendance_v2_privilege_events(version),
 confirmer_grant bigint not null references private.attendance_v2_privilege_events(version),
 proposer_actor uuid not null,proposer_person uuid not null,confirmer_actor uuid not null,confirmer_person uuid not null,
 propose_ref uuid not null unique default pg_catalog.gen_random_uuid(),confirm_ref uuid not null unique default pg_catalog.gen_random_uuid(),
 recorded_at timestamptz not null,expires_at timestamptz not null,
 check(pg_catalog.isfinite(period_from) and pg_catalog.isfinite(period_until) and
   period_from=date_trunc('month',period_from::timestamp)::date and period_until=(period_from+interval '1 month')::date),
 check(expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes'),
 check(worker_binding<>payroll_binding and previous_id is distinct from offer_id and propose_ref<>confirm_ref),
 check(subject_actor_id not in(proposer_actor,confirmer_actor) and subject_person_id not in(proposer_person,confirmer_person)),
 check(proposer_actor<>confirmer_actor and proposer_person<>confirmer_person and proposer_grant<>confirmer_grant),
 check((method='actual-cost-in-full' and valuation_unit='actual-cost' and item_kind='expense' and unit_yen is null)
   or (method='per-unit' and valuation_unit in ('visit','distance') and unit_yen is not null)),
 check(source_id not in(policy_basis_id,independent_basis_id,authority_basis_id)
   and policy_basis_id not in(independent_basis_id,authority_basis_id) and independent_basis_id<>authority_basis_id)
);
create unique index allocation_value_item_root on private.attendance_v2_allocation_value_offers(employer_id,contract_id,period_from,item_id) where previous_id is null;
create unique index allocation_value_economic_root on private.attendance_v2_allocation_value_offers(employer_id,contract_id,period_from,economic_key) where previous_id is null;
-- A single UUID reservation covers every new policy, reader authority
-- and withdrawal across employers/columns, not merely a preflight EXISTS.
create table private.attendance_v2_allocation_value_materials (
 evidence_id uuid primary key,offer_id uuid not null references private.attendance_v2_allocation_value_offers,
 authority_id uuid,
 purpose text not null check(purpose in ('source','policy','independent','variable-authority','withdrawal','reader-source','reader-independent','reader-withdrawal')),
 check((purpose in ('reader-source','reader-independent','reader-withdrawal'))=(authority_id is not null))
);
create unique index allocation_value_offer_material on private.attendance_v2_allocation_value_materials(offer_id,purpose) where authority_id is null;
create unique index allocation_value_reader_material on private.attendance_v2_allocation_value_materials(authority_id,purpose) where authority_id is not null;
create table private.attendance_v2_allocation_value_proposals (
 offer_id uuid primary key references private.attendance_v2_allocation_value_offers,
 actor_id uuid not null,person_id uuid not null,grant_version bigint not null,action_ref uuid not null unique,
 session_id text not null check(length(session_id)>0),audit_id uuid not null unique,proposed_at timestamptz not null
);
create table private.attendance_v2_allocation_value_confirmations (
 offer_id uuid primary key references private.attendance_v2_allocation_value_proposals,
 actor_id uuid not null,person_id uuid not null,grant_version bigint not null,action_ref uuid not null unique,
 session_id text not null check(length(session_id)>0),audit_id uuid not null unique,confirmed_at timestamptz not null
);
create table private.attendance_v2_allocation_value_withdrawals (
 offer_id uuid primary key references private.attendance_v2_allocation_value_offers,
 basis_id uuid not null unique,withdrawn_at timestamptz not null
);
-- Each variable-reading authority is a separate protected original. A reader
-- may be handed off to a newly granted person without rewriting the policy's
-- historical proposal/confirmation. Existing fixed-only grants never imply it.
create table private.attendance_v2_allocation_value_reader_authorities (
 authority_id uuid primary key default pg_catalog.gen_random_uuid(),
 offer_id uuid not null references private.attendance_v2_allocation_value_offers,
 purpose text not null check(purpose in ('policy-read','candidate-read')),
 primary_grant bigint not null references private.attendance_v2_privilege_events(version),
 allocation_grant bigint references private.attendance_v2_privilege_events(version),
 holder_actor uuid not null,holder_person uuid not null,
 basis_id uuid not null unique,independent_basis_id uuid not null unique,
 fingerprint text not null unique check(fingerprint~'^[a-f0-9]{64}$'),recorded_at timestamptz not null,
 check((purpose='candidate-read')=(allocation_grant is not null)),check(basis_id<>independent_basis_id),
 unique nulls not distinct(offer_id,purpose,primary_grant,allocation_grant)
);
alter table private.attendance_v2_allocation_value_reader_authorities add constraint allocation_value_reader_offer_key unique(offer_id,authority_id);
alter table private.attendance_v2_allocation_value_materials add constraint allocation_value_material_reader_key
 foreign key(offer_id,authority_id) references private.attendance_v2_allocation_value_reader_authorities(offer_id,authority_id);
create table private.attendance_v2_allocation_value_reader_withdrawals (
 authority_id uuid primary key references private.attendance_v2_allocation_value_reader_authorities,
 basis_id uuid not null unique,withdrawn_at timestamptz not null
);
do $$declare t text;begin
 foreach t in array array['offers','materials','proposals','confirmations','withdrawals','reader_authorities','reader_withdrawals'] loop
  t:='attendance_v2_allocation_value_'||t;
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger allocation_value_immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

-- Fixed or quantity-only evidence may not be promoted to a variable rate
-- document. The older ledgers are left unchanged; current reads also veto
-- newly observed overlap rather than trusting an old preflight forever.
create function private.attendance_v2_allocation_value_evidence_is_new(ids uuid[])
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(array_length(ids,1)>0 and (select count(distinct v) from unnest(ids) x(v))=cardinality(ids) and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_evidence_keys x where x.evidence_id=any(ids))
  and not exists(select 1 from private.attendance_v2_allocation_claim_materials x where x.evidence_id=any(ids)),false)
$$;

-- This narrow slice never decides statutory exclusions, multiple credits,
-- partial reimbursement or rounding. Wages included in the premium basis
-- may be measured as an individual component, but no gross/premium total
-- is calculated here. Expenses are separately attested as such.
create function private.attendance_v2_allocation_value_policy_valid(p_item jsonb,p_method text,p_rate text)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_typeof(p_item)='object'
  and ((p_item->>'kind'='allowance' and p_item->>'valuationUnit' in ('visit','distance')
       and (p_item->>'basisTreatment',p_item->>'creditTreatment',p_item->>'stackingMode')=('include','none','coexist'))
    or (p_item->>'kind'='expense' and p_item->>'valuationUnit' in ('distance','actual-cost')
       and (p_item->>'basisTreatment',p_item->>'creditTreatment',p_item->>'stackingMode')=('not-applicable','none','not-applicable')))
  and p_item->'creditRef'='null'::jsonb and p_item->'stackingGroup'='null'::jsonb and p_item->'stackingOrder'='null'::jsonb
  and ((p_method='actual-cost-in-full' and p_item->>'valuationUnit'='actual-cost' and p_rate is null)
   or (p_method='per-unit' and p_item->>'valuationUnit' in ('visit','distance')
       and p_rate!~'[[:cntrl:][:space:]]' and p_rate~'^(0|[1-9][0-9]{0,5}|1000000)(\.[0-9]{1,6})?$'
       and (case when p_rate~'^(0|[1-9][0-9]{0,5}|1000000)(\.[0-9]{1,6})?$' then p_rate::numeric<=1000000 else false end))),false)
$$;

create function private.attendance_v2_allocation_value_basis(o private.attendance_v2_allocation_value_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype;pb private.attendance_v2_privilege_bindings%rowtype;
 c private.attendance_v2_worker_binding_cases%rowtype;src jsonb;master jsonb;item jsonb;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or o.period_from not between date '1000-01-01' and date '9999-11-01'
  or o.period_from is distinct from date_trunc('month',o.period_from::timestamp)::date
  or o.period_until is distinct from (o.period_from+interval '1 month')::date
  or not exists(select 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)=(o.organization_id,o.mode_version,'formal'))
 then return null;end if;
 select v.* into strict b from private.attendance_v2_privilege_bindings v where
  (v.version,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.assignment_version,v.employment_version,v.binding_kind)=
  (o.worker_binding,o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version,'worker')
  and v.payroll_version is null and v.valid_from<=o.period_from and v.valid_until>=o.period_until;
 select v.* into strict pb from private.attendance_v2_privilege_bindings v where
  (v.version,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.assignment_version,v.employment_version,v.payroll_version,v.binding_kind)=
  (o.payroll_binding,o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version,o.payroll_version,'worker')
  and v.valid_from<=o.period_from and v.valid_until>=o.period_until;
 if private.attendance_v2_independent_worker_binding_current(b.version,p_at) is distinct from true
  or private.attendance_v2_privilege_binding_is_current(pb.version,p_at) is distinct from true then return null;end if;
 select v.* into strict c from private.attendance_v2_worker_binding_case_applications a
  join private.attendance_v2_worker_binding_cases v on v.case_id=a.case_id where a.binding_version=b.version and v.action='issue'
  and (v.organization_id,v.employer_id,v.office_id,v.worker_id,v.assignment_version,v.employment_version,v.mode_version)=
  (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version,o.mode_version);
 if (c.worker_actor_id,c.worker_person_id) is distinct from (o.subject_actor_id,o.subject_person_id)
  or private.attendance_v2_ordinary_active_member(o.organization_id,o.subject_actor_id,p_at) is distinct from true then return null;end if;
 src:=private.resolve_attendance_v2_payroll_contract_source(o.organization_id,o.employer_id,o.office_id,o.worker_id,
  pb.version,o.payroll_version,o.contract_id,o.period_from,o.period_until,o.source_selection);
 if src->>'sourceKind' is distinct from 'internal' then return null;end if;
 master:=private.resolve_attendance_v2_payroll_item_master(o.organization_id,o.employer_id,o.office_id,o.worker_id,
  pb.version,o.payroll_version,o.contract_id,o.period_from,o.period_until,o.master_selection);
 if master is null or master->'rounding'->>'amountMode' is distinct from 'none' then return null;end if;
 select j.v into strict item from jsonb_array_elements(master->'items') j(v) where j.v->>'itemId'=o.item_id::text;
 if (item->>'economicKey',item->>'label',item->>'kind',item->>'valuationUnit') is distinct from
   (o.economic_key::text,o.item_label,o.item_kind,o.valuation_unit)
   or private.attendance_v2_allocation_value_policy_valid(item,o.method,o.unit_yen) is distinct from true
   or private.resolve_attendance_v2_payroll_contract_source(o.organization_id,o.employer_id,o.office_id,o.worker_id,
     pb.version,o.payroll_version,o.contract_id,o.period_from,o.period_until,o.source_selection) is distinct from src then return null;end if;
 return pg_catalog.jsonb_build_object('source',src,'master',master,'item',item,'method',o.method,'unitYen',o.unit_yen,
  'sourceId',o.source_id,'fingerprint',o.source_fingerprint,'policyBasis',o.policy_basis_id,
  'independentBasis',o.independent_basis_id,'variableAuthorityBasis',o.authority_basis_id,'workerBinding',b.version);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

-- Existing Q39 other-only policy-source permissions, not candidate/read or
-- worker claim privileges. The protected authority basis explicitly attests
-- application of these grant versions to this variable material.
create function private.attendance_v2_allocation_value_grant(o private.attendance_v2_allocation_value_offers,p_purpose text,p_grant bigint,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;i private.attendance_v2_privilege_events%rowtype;
begin
 if p_purpose is null or p_purpose not in ('payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read')
  or private.attendance_v2_q11_binding_for_purpose(o.payroll_binding,p_purpose,p_at) is distinct from true then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,p_at);
 if g.version is null or g.version is distinct from p_grant
  or (g.organization_id,g.employer_id,g.binding_version,g.mode_version,g.kind,g.operation,g.relation,g.subject_person_id) is distinct from
    (o.organization_id,o.employer_id,o.payroll_binding,o.mode_version,'grant',p_purpose,'other',o.subject_person_id)
  or g.holder_actor_id=o.subject_actor_id or g.holder_person_id=o.subject_person_id
  or g.scope_from>o.period_from or g.scope_until<o.period_until
  or private.attendance_v2_ordinary_grant_provenance(g.version,p_at) is distinct from true
  or private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
     g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at) is distinct from true
  or private.attendance_v2_ordinary_active_member(o.organization_id,g.holder_actor_id,p_at) is distinct from true
  or private.attendance_v2_ordinary_active_member(o.organization_id,o.subject_actor_id,p_at) is distinct from true
  or (select count(*) from private.attendance_v2_privilege_events e where
    (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.operation,e.relation)=
      (o.organization_id,o.employer_id,o.payroll_binding,g.holder_actor_id,p_purpose,'other')
    and e.scope_from<=o.period_from and e.scope_until>=o.period_until
    and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version)<>1 then return null;end if;
 i:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if i.version is null or i.kind is distinct from 'responsible'
  or (i.organization_id,i.employer_id,i.holder_person_id) is distinct from (o.organization_id,o.employer_id,g.issued_by_person_id)
  or (private.attendance_v2_office_grant_issuer(o.organization_id,o.office_id,i.holder_actor_id,p_at)).version is distinct from g.basis_version
  or private.attendance_v2_ordinary_active_member(o.organization_id,i.holder_actor_id,p_at) is distinct from true then return null;end if;
 return g;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function private.attendance_v2_allocation_value_open(o private.attendance_v2_allocation_value_offers)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(o.offer_id is not null
  and not exists(select 1 from private.attendance_v2_allocation_value_offers n where n.previous_id=o.offer_id)
  and not exists(select 1 from private.attendance_v2_allocation_value_withdrawals w where w.offer_id=o.offer_id)
  and private.attendance_v2_allocation_value_evidence_is_new(array[o.source_id,o.policy_basis_id,o.independent_basis_id,o.authority_basis_id])
  and (select count(*) from private.attendance_v2_allocation_value_materials m where m.offer_id=o.offer_id and m.authority_id is null and
   (m.evidence_id,m.purpose) in ((o.source_id,'source'),(o.policy_basis_id,'policy'),(o.independent_basis_id,'independent'),(o.authority_basis_id,'variable-authority')))=4,false)
$$;

create function private.attendance_v2_allocation_value_available(o private.attendance_v2_allocation_value_offers)
returns boolean language sql stable security invoker set search_path='' as $$
 select case when o.previous_id is null then not exists(select 1 from private.attendance_v2_allocation_value_offers v
  where v.previous_id is null and (v.employer_id,v.contract_id,v.period_from)=(o.employer_id,o.contract_id,o.period_from)
   and (v.item_id=o.item_id or v.economic_key=o.economic_key))
 else exists(select 1 from private.attendance_v2_allocation_value_offers v where v.offer_id=o.previous_id
  and (v.organization_id,v.employer_id,v.office_id,v.worker_id,v.subject_person_id,v.contract_id,v.period_from,v.item_id,v.economic_key)=
    (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_person_id,o.contract_id,o.period_from,o.item_id,o.economic_key)
  and not exists(select 1 from private.attendance_v2_allocation_value_offers n where n.previous_id=v.offer_id)) end
$$;

-- Protected custody only. No public grant, raw direct write, or fabricated
-- approvals. The distinct human proposal and confirmation occur later.
create function private.admit_attendance_v2_allocation_value_policy(p_worker bigint,p_payroll bigint,p_period date,p_source_selection uuid,p_master uuid,
 p_item uuid,p_method text,p_unit_yen text,p_src uuid,p_fingerprint text,p_policy uuid,p_independent uuid,p_authority uuid,
 p_previous uuid,p_proposer bigint,p_confirmer bigint,p_expires timestamptz)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype;pb private.attendance_v2_privilege_bindings%rowtype;
 c private.attendance_v2_worker_binding_cases%rowtype; o private.attendance_v2_allocation_value_offers%rowtype;
 a private.attendance_v2_privilege_events%rowtype;i private.attendance_v2_privilege_events%rowtype;
 t timestamptz;mo bigint;master jsonb;item jsonb;basis jsonb;v_id uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or p_period is null or p_period not between date '1000-01-01' and date '9999-11-01'
  or p_period is distinct from date_trunc('month',p_period::timestamp)::date or p_expires is null
  or p_item is null or p_source_selection is null or p_master is null or p_src is null or p_policy is null
  or p_independent is null or p_authority is null or not coalesce(p_fingerprint~'^[a-f0-9]{64}$',false) then return null;end if;
 select x.* into strict b from private.attendance_v2_privilege_bindings x where x.version=p_worker and x.binding_kind='worker' and x.payroll_version is null;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=b.employer_id for update;
 if not found then return null;end if;
 select x.state_version into strict mo from private.attendance_v2_office_controls x where x.organization_id=b.organization_id and x.mode='formal' for share;
 select x.* into strict pb from private.attendance_v2_privilege_bindings x where
  (x.version,x.organization_id,x.employer_id,x.office_id,x.staff_id,x.assignment_version,x.employment_version,x.binding_kind)=
  (p_payroll,b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,'worker') and x.payroll_version is not null;
 select v.* into strict c from private.attendance_v2_worker_binding_case_applications x join private.attendance_v2_worker_binding_cases v on v.case_id=x.case_id
  where x.binding_version=b.version and v.action='issue';
 o.organization_id:=b.organization_id;o.employer_id:=b.employer_id;o.office_id:=b.office_id;o.worker_id:=b.staff_id;
 o.worker_binding:=b.version;o.payroll_binding:=pb.version;o.assignment_version:=b.assignment_version;o.employment_version:=b.employment_version;
 o.payroll_version:=pb.payroll_version;o.mode_version:=mo;o.period_from:=p_period;o.period_until:=(p_period+interval '1 month')::date;
 o.subject_actor_id:=c.worker_actor_id;o.subject_person_id:=c.worker_person_id;
 select x.entity_id into strict o.contract_id from private.attendance_v2_identity_revisions x where
  (x.version,x.employer_id,x.staff_id,x.kind)=(o.payroll_version,o.employer_id,o.worker_id,'payroll');
 o.source_selection:=p_source_selection;o.master_selection:=p_master;o.item_id:=p_item;o.method:=p_method;o.unit_yen:=p_unit_yen;
 master:=private.resolve_attendance_v2_payroll_item_master(o.organization_id,o.employer_id,o.office_id,o.worker_id,pb.version,o.payroll_version,
  o.contract_id,o.period_from,o.period_until,p_master);
 if master is null then return null;end if;
 select x.v into strict item from jsonb_array_elements(master->'items') x(v) where x.v->>'itemId'=p_item::text;
 o.economic_key:=(item->>'economicKey')::uuid;o.item_label:=item->>'label';o.item_kind:=item->>'kind';o.valuation_unit:=item->>'valuationUnit';
 o.source_id:=p_src;o.source_fingerprint:=p_fingerprint;o.policy_basis_id:=p_policy;o.independent_basis_id:=p_independent;o.authority_basis_id:=p_authority;
 o.previous_id:=p_previous;o.proposer_grant:=p_proposer;o.confirmer_grant:=p_confirmer;
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_value_evidence_is_new(array[p_src,p_policy,p_independent,p_authority]) is distinct from true then return null;end if;
 if p_expires<=t or p_expires>t+interval '30 minutes' or private.attendance_v2_allocation_value_available(o) is distinct from true then return null;end if;
 basis:=private.attendance_v2_allocation_value_basis(o,t);
 if basis is null then return null;end if;
 o.basis_pin:=private.attendance_v2_month_close_hash(basis);
 a:=private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-propose',p_proposer,pg_catalog.clock_timestamp());
 i:=private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-confirm',p_confirmer,pg_catalog.clock_timestamp());
 if a.version is null or i.version is null or a.holder_actor_id=i.holder_actor_id or a.holder_person_id=i.holder_person_id then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_value_basis(o,t) is distinct from basis
  or private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-propose',p_proposer,pg_catalog.clock_timestamp()) is distinct from a
  or private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-confirm',p_confirmer,pg_catalog.clock_timestamp()) is distinct from i
  or p_expires<=pg_catalog.clock_timestamp() then return null;end if;
 t:=pg_catalog.clock_timestamp();
 insert into private.attendance_v2_allocation_value_offers(previous_id,organization_id,employer_id,office_id,worker_id,subject_actor_id,subject_person_id,
  worker_binding,payroll_binding,assignment_version,employment_version,payroll_version,contract_id,mode_version,period_from,period_until,
  source_selection,master_selection,item_id,economic_key,item_label,item_kind,valuation_unit,method,unit_yen,source_id,source_fingerprint,
  policy_basis_id,independent_basis_id,authority_basis_id,basis_pin,proposer_grant,confirmer_grant,proposer_actor,proposer_person,confirmer_actor,confirmer_person,
  recorded_at,expires_at)
 values(o.previous_id,o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_actor_id,o.subject_person_id,
  b.version,pb.version,o.assignment_version,o.employment_version,o.payroll_version,o.contract_id,mo,o.period_from,o.period_until,
  o.source_selection,o.master_selection,o.item_id,o.economic_key,o.item_label,o.item_kind,o.valuation_unit,o.method,o.unit_yen,o.source_id,o.source_fingerprint,
  o.policy_basis_id,o.independent_basis_id,o.authority_basis_id,o.basis_pin,p_proposer,p_confirmer,a.holder_actor_id,a.holder_person_id,i.holder_actor_id,i.holder_person_id,t,p_expires)
 returning offer_id into v_id;
 insert into private.attendance_v2_allocation_value_materials(evidence_id,offer_id,purpose)
 values(p_src,v_id,'source'),(p_policy,v_id,'policy'),(p_independent,v_id,'independent'),(p_authority,v_id,'variable-authority');
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(o.organization_id,'attendance_v2.allocation-value.admitted','attendance_v2_allocation_value',v_id::text,p_src::text,'success');
 return v_id;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

create function private.withdraw_attendance_v2_allocation_value_policy(p_org uuid,p_offer uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_allocation_value_offers%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_basis is null or private.attendance_v2_allocation_value_evidence_is_new(array[p_basis]) is distinct from true then return false;end if;
 select x.* into strict o from private.attendance_v2_allocation_value_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer);
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for update;
 if not found then return false;end if;
 insert into private.attendance_v2_allocation_value_materials(evidence_id,offer_id,purpose) values(p_basis,p_offer,'withdrawal');
 insert into private.attendance_v2_allocation_value_withdrawals values(p_offer,p_basis,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(p_org,'attendance_v2.allocation-value.withdrawn','attendance_v2_allocation_value',p_offer::text,p_basis::text,'success');
 return true;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return false;
end$$;

-- Candidate scope also independently proves the non-payroll allocation
-- reader grant. It is not authority to present policy internals by itself.
create function private.attendance_v2_allocation_value_claim_read_grant(o private.attendance_v2_allocation_value_offers,p_grant bigint,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;i private.attendance_v2_privilege_events%rowtype;
begin
 if private.attendance_v2_q11_binding_for_purpose(o.worker_binding,'payroll-allocation-read',p_at) is distinct from true then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,p_at);
 if g.version is null or g.version is distinct from p_grant or
  (g.organization_id,g.employer_id,g.binding_version,g.mode_version,g.kind,g.operation,g.relation,g.subject_person_id) is distinct from
   (o.organization_id,o.employer_id,o.worker_binding,o.mode_version,'grant','payroll-allocation-read','other',o.subject_person_id)
  or g.holder_actor_id=o.subject_actor_id or g.holder_person_id=o.subject_person_id
  or g.scope_from>o.period_from or g.scope_until<o.period_until
  or private.attendance_v2_ordinary_grant_provenance(g.version,p_at) is distinct from true
  or private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
   g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at) is distinct from true
  or private.attendance_v2_ordinary_active_member(o.organization_id,g.holder_actor_id,p_at) is distinct from true
  or (select count(*) from private.attendance_v2_privilege_events e where
    (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.operation,e.relation)=
      (o.organization_id,o.employer_id,o.worker_binding,g.holder_actor_id,'payroll-allocation-read','other')
    and e.scope_from<=o.period_from and e.scope_until>=o.period_until
    and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version)<>1 then return null;end if;
 i:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if i.version is null or i.kind is distinct from 'responsible'
  or (i.organization_id,i.employer_id,i.holder_person_id) is distinct from (o.organization_id,o.employer_id,g.issued_by_person_id)
  or (private.attendance_v2_office_grant_issuer(o.organization_id,o.office_id,i.holder_actor_id,p_at)).version is distinct from g.basis_version
  or private.attendance_v2_ordinary_active_member(o.organization_id,i.holder_actor_id,p_at) is distinct from true then return null;end if;
 return g;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function private.admit_attendance_v2_allocation_value_reader(p_org uuid,p_offer uuid,p_purpose text,p_primary bigint,p_allocation bigint,
 p_basis uuid,p_independent uuid,p_fingerprint text)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_allocation_value_offers%rowtype;g private.attendance_v2_privilege_events%rowtype;
 h private.attendance_v2_privilege_events%rowtype;op text;basis jsonb;t timestamptz;v_id uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_purpose is null or p_purpose not in ('policy-read','candidate-read')
  or (p_allocation is not null) is distinct from (p_purpose='candidate-read') or p_basis is null or p_independent is null or p_basis=p_independent
  or not coalesce(p_fingerprint~'^[a-f0-9]{64}$',false) then return null;end if;
 select x.* into strict o from private.attendance_v2_allocation_value_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer);
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for update;
 if not found then return null;end if;
 if private.attendance_v2_allocation_value_open(o) is distinct from true
  or private.attendance_v2_allocation_value_evidence_is_new(array[p_basis,p_independent]) is distinct from true then return null;end if;
 t:=pg_catalog.clock_timestamp();basis:=private.attendance_v2_allocation_value_basis(o,t);
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin then return null;end if;
 op:=case when p_purpose='policy-read' then 'payroll-ordinary-value-read' else 'payroll-ordinary-candidate-read' end;
 g:=private.attendance_v2_allocation_value_grant(o,op,p_primary,pg_catalog.clock_timestamp());
 if g.version is null then return null;end if;
 if p_purpose='candidate-read' then
  h:=private.attendance_v2_allocation_value_claim_read_grant(o,p_allocation,pg_catalog.clock_timestamp());
  if h.version is null or (h.holder_actor_id,h.holder_person_id) is distinct from (g.holder_actor_id,g.holder_person_id) then return null;end if;
 end if;
 if private.attendance_v2_allocation_value_basis(o,pg_catalog.clock_timestamp()) is distinct from basis
  or private.attendance_v2_allocation_value_grant(o,op,p_primary,pg_catalog.clock_timestamp()) is distinct from g
  or (p_purpose='candidate-read' and private.attendance_v2_allocation_value_claim_read_grant(o,p_allocation,pg_catalog.clock_timestamp()) is distinct from h)
  then return null;end if;
 insert into private.attendance_v2_allocation_value_reader_authorities(offer_id,purpose,primary_grant,allocation_grant,holder_actor,holder_person,
   basis_id,independent_basis_id,fingerprint,recorded_at)
 values(o.offer_id,p_purpose,p_primary,p_allocation,g.holder_actor_id,g.holder_person_id,p_basis,p_independent,p_fingerprint,pg_catalog.clock_timestamp())
 returning authority_id into v_id;
 insert into private.attendance_v2_allocation_value_materials(evidence_id,offer_id,authority_id,purpose)
 values(p_basis,p_offer,v_id,'reader-source'),(p_independent,p_offer,v_id,'reader-independent');
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(p_org,'attendance_v2.allocation-value.reader-admitted','attendance_v2_allocation_value_reader',v_id::text,p_basis::text,'success');
 return v_id;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

create function private.withdraw_attendance_v2_allocation_value_reader(p_org uuid,p_authority uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare emp uuid;off uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_basis is null
  or private.attendance_v2_allocation_value_evidence_is_new(array[p_basis]) is distinct from true then return false;end if;
 select o.employer_id,o.offer_id into strict emp,off from private.attendance_v2_allocation_value_reader_authorities v
  join private.attendance_v2_allocation_value_offers o on o.offer_id=v.offer_id
  where (o.organization_id,v.authority_id)=(p_org,p_authority);
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=emp for update;
 if not found then return false;end if;
 insert into private.attendance_v2_allocation_value_materials(evidence_id,offer_id,authority_id,purpose) values(p_basis,off,p_authority,'reader-withdrawal');
 insert into private.attendance_v2_allocation_value_reader_withdrawals values(p_authority,p_basis,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(p_org,'attendance_v2.allocation-value.reader-withdrawn','attendance_v2_allocation_value_reader',p_authority::text,p_basis::text,'success');
 return true;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return false;
end$$;

create function private.attendance_v2_allocation_value_reader_authority(o private.attendance_v2_allocation_value_offers,p_purpose text,p_primary bigint,p_allocation bigint,p_at timestamptz)
returns private.attendance_v2_allocation_value_reader_authorities language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_allocation_value_reader_authorities%rowtype;g private.attendance_v2_privilege_events%rowtype;
 h private.attendance_v2_privilege_events%rowtype;op text;
begin
 if p_purpose is null or p_purpose not in ('policy-read','candidate-read') or
   (p_allocation is not null) is distinct from (p_purpose='candidate-read') or private.attendance_v2_allocation_value_open(o) is distinct from true then return null;end if;
 select x.* into strict a from private.attendance_v2_allocation_value_reader_authorities x where
  (x.offer_id,x.purpose,x.primary_grant)=(o.offer_id,p_purpose,p_primary) and x.allocation_grant is not distinct from p_allocation
  and x.recorded_at<=p_at and not exists(select 1 from private.attendance_v2_allocation_value_reader_withdrawals w where w.authority_id=x.authority_id);
 if private.attendance_v2_allocation_value_evidence_is_new(array[a.basis_id,a.independent_basis_id]) is distinct from true
   or (select count(*) from private.attendance_v2_allocation_value_materials m where (m.offer_id,m.authority_id)=(o.offer_id,a.authority_id)
      and (m.evidence_id,m.purpose) in ((a.basis_id,'reader-source'),(a.independent_basis_id,'reader-independent')))<>2 then return null;end if;
 op:=case when p_purpose='policy-read' then 'payroll-ordinary-value-read' else 'payroll-ordinary-candidate-read' end;
 g:=private.attendance_v2_allocation_value_grant(o,op,p_primary,p_at);
 if g.version is null or (g.holder_actor_id,g.holder_person_id) is distinct from (a.holder_actor,a.holder_person) then return null;end if;
 if p_purpose='candidate-read' then
  h:=private.attendance_v2_allocation_value_claim_read_grant(o,p_allocation,p_at);
  if h.version is null or (h.holder_actor_id,h.holder_person_id) is distinct from (a.holder_actor,a.holder_person) then return null;end if;
 end if;
 return a;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

revoke all on function private.attendance_v2_allocation_value_evidence_is_new(uuid[]),private.attendance_v2_allocation_value_policy_valid(jsonb,text,text),
 private.attendance_v2_allocation_value_basis(private.attendance_v2_allocation_value_offers,timestamptz),
 private.attendance_v2_allocation_value_grant(private.attendance_v2_allocation_value_offers,text,bigint,timestamptz),
 private.attendance_v2_allocation_value_open(private.attendance_v2_allocation_value_offers),
 private.attendance_v2_allocation_value_available(private.attendance_v2_allocation_value_offers),
 private.admit_attendance_v2_allocation_value_policy(bigint,bigint,date,uuid,uuid,uuid,text,text,uuid,text,uuid,uuid,uuid,uuid,bigint,bigint,timestamptz),
 private.withdraw_attendance_v2_allocation_value_policy(uuid,uuid,uuid),
 private.attendance_v2_allocation_value_claim_read_grant(private.attendance_v2_allocation_value_offers,bigint,timestamptz),
 private.admit_attendance_v2_allocation_value_reader(uuid,uuid,text,bigint,bigint,uuid,uuid,text),
 private.withdraw_attendance_v2_allocation_value_reader(uuid,uuid,uuid),
 private.attendance_v2_allocation_value_reader_authority(private.attendance_v2_allocation_value_offers,text,bigint,bigint,timestamptz) from public,anon,authenticated,service_role,mcp_import;
