-- #284/#281 Q36/R19. Human-checked protected item evidence; effective
-- dates and source versions are separate from confirmation time. The
-- first formal resolver is deliberately ordinary statutory rules only.
create sequence private.attendance_v2_ordinary_rule_version as bigint minvalue 1 maxvalue 9007199254740991 no cycle;
revoke all on sequence private.attendance_v2_ordinary_rule_version from public,anon,authenticated,service_role,mcp_import;
create table private.attendance_v2_ordinary_rule_offers (
 offer_id uuid primary key default pg_catalog.gen_random_uuid(),
 propose_review_id uuid not null unique default pg_catalog.gen_random_uuid(),
 confirm_review_id uuid not null unique default pg_catalog.gen_random_uuid(),
 organization_id uuid not null,employer_id uuid not null,office_id uuid not null,worker_id uuid not null,
 assignment_version bigint not null,employment_version bigint not null,employment_contract_id uuid not null,
 binding_version bigint not null,mode_version bigint not null,
 proposer_grant bigint not null,confirmer_grant bigint not null,
 proposer_actor uuid not null,proposer_person uuid not null,confirmer_actor uuid not null,confirmer_person uuid not null,
 source_basis_id uuid not null unique,document_ref uuid not null unique,fingerprint text not null unique check(fingerprint~'^[0-9a-f]{64}$'),
 evidence_checked_at timestamptz not null,recorded_at timestamptz not null,expires_at timestamptz not null,
 effective_from date not null,effective_until date not null,
 expected_head bigint,previous_version bigint,
 items jsonb not null,resolved jsonb not null,
 check(effective_from<effective_until),check(evidence_checked_at<=recorded_at and recorded_at<expires_at and expires_at<=recorded_at+interval '30 minutes'),
 check(proposer_actor<>confirmer_actor and proposer_person<>confirmer_person),check(offer_id<>propose_review_id and offer_id<>confirm_review_id and propose_review_id<>confirm_review_id)
);
create table private.attendance_v2_ordinary_rule_evidence_keys (
 evidence_id uuid primary key,
 offer_id uuid not null references private.attendance_v2_ordinary_rule_offers(offer_id),
 purpose text not null check(purpose in ('basis','document','withdrawal')),
 unique(offer_id,purpose)
);
create table private.attendance_v2_ordinary_rule_proposals (
 offer_id uuid primary key references private.attendance_v2_ordinary_rule_offers(offer_id),
 actor_id uuid not null,person_id uuid not null,recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_rule_withdrawals (
 offer_id uuid primary key references private.attendance_v2_ordinary_rule_offers(offer_id),
 withdrawal_basis uuid not null unique,recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_rule_revisions (
 version bigint primary key default pg_catalog.nextval('private.attendance_v2_ordinary_rule_version'::regclass),
 offer_id uuid not null unique references private.attendance_v2_ordinary_rule_proposals(offer_id),
 previous_version bigint unique references private.attendance_v2_ordinary_rule_revisions(version),
 confirmed_by uuid not null,confirmed_person uuid not null,confirmed_at timestamptz not null
);
do $$ declare t text;begin
 foreach t in array array['attendance_v2_ordinary_rule_offers','attendance_v2_ordinary_rule_evidence_keys','attendance_v2_ordinary_rule_proposals','attendance_v2_ordinary_rule_withdrawals','attendance_v2_ordinary_rule_revisions'] loop
 execute pg_catalog.format('alter table private.%I enable row level security',t);
 execute pg_catalog.format('alter table private.%I force row level security',t);
 execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
 execute pg_catalog.format('create trigger immutable_ordinary_rule before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;
create index attendance_v2_ordinary_rule_scope on private.attendance_v2_ordinary_rule_offers(organization_id,employer_id,office_id,worker_id,employment_version,effective_from,effective_until);

-- For this first formal slice, each candidate covers the entire offered
-- interval; if a rule changes mid-period, submit separately checked adjacent
-- intervals. Each source's identifier/version/evidence is retained, not
-- merely a flattened resolved value. No rank, source or unset is fabricated.
create function private.attendance_v2_ordinary_rule_value_valid(p_key text,p_value jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(case p_key
 when 'regime' then p_value='"ordinary"'::jsonb
 when 'weekStartsOn' then jsonb_typeof(p_value)='number' and p_value::text~'^[0-6]$'
 when 'dailyLimitSeconds' then p_value::text='28800'
 when 'weeklyLimitSeconds' then p_value::text in ('144000','158400')
 when 'special44Applicable' then jsonb_typeof(p_value)='boolean'
 when 'nightWindow' then p_value='{"startSecond":79200,"endSecond":18000}'::jsonb
 when 'monthlyOvertimePeriod' then jsonb_typeof(p_value)='object' and p_value-'startDay'='{}'::jsonb
   and jsonb_typeof(p_value->'startDay')='number' and (p_value->>'startDay')~'^([1-9]|1[0-9]|2[0-8])$'
 when 'crossWeekAllocation' then p_value='"unresolved"'::jsonb
 when 'payrollBoundaryAllocation' then p_value='"unresolved"'::jsonb
 else false end,false)
$$;
create function private.resolve_attendance_v2_ordinary_rule_items(p_items jsonb,p_employer uuid,p_worker uuid,p_from date,p_until date)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare v_item jsonb;v_c jsonb;v_key text;v_level int;v_rank int;v_needs_rank boolean;
 v_winners jsonb;v_explicit jsonb;v_sources jsonb;v_value jsonb;v_summary jsonb:='{}'::jsonb;v_origins jsonb:='{}'::jsonb;
begin
 if p_employer is null or p_worker is null or p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until)
 or p_from>=p_until or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<>9 then return null;end if;
 for v_item in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(v_item) is distinct from 'object' or v_item-array['key','axis','employerId','workerId','candidates']<>'{}'::jsonb
  or v_item->>'axis' is distinct from 'employer-staff' or v_item->>'employerId' is distinct from p_employer::text
  or v_item->>'workerId' is distinct from p_worker::text or jsonb_typeof(v_item->'candidates') is distinct from 'array'
  or jsonb_array_length(v_item->'candidates') not between 1 and 32 then return null;end if;
  v_key:=v_item->>'key';
  if v_key is null or v_key not in ('regime','weekStartsOn','dailyLimitSeconds','weeklyLimitSeconds','special44Applicable','nightWindow','monthlyOvertimePeriod','crossWeekAllocation','payrollBoundaryAllocation')
  or v_summary?v_key then return null;end if;
  v_sources:='[]'::jsonb;
  for v_c in select value from jsonb_array_elements(v_item->'candidates') loop
   if jsonb_typeof(v_c) is distinct from 'object' or v_c-array['layer','sourceId','revisionId','from','until','kind','value','rank','basisId','special44EvidenceId']<>'{}'::jsonb
   or v_c->>'layer' not in ('staff','group','workplace','organization') or v_c->>'layer' is null
   or v_c->>'kind' not in ('set','inherit') or v_c->>'kind' is null
   or v_c->>'sourceId' is null or v_c->>'revisionId' is null or v_c->>'basisId' is null
   or ((v_c->>'sourceId')::uuid)::text is distinct from v_c->>'sourceId' or ((v_c->>'revisionId')::uuid)::text is distinct from v_c->>'revisionId' or ((v_c->>'basisId')::uuid)::text is distinct from v_c->>'basisId'
   or v_c->>'from' is null or v_c->>'until' is null or (v_c->>'from')!~'^\d{4}-\d{2}-\d{2}$' or (v_c->>'until')!~'^\d{4}-\d{2}-\d{2}$'
   or (v_c->>'from')::date>p_from or (v_c->>'until')::date<p_until
   or not (v_c?'value') or not (v_c?'rank') or not (v_c?'special44EvidenceId')
   or (v_c->>'layer'<>'group' and v_c->'rank'<>'null'::jsonb)
   or (v_c->'rank'<>'null'::jsonb and (jsonb_typeof(v_c->'rank')<>'number' or v_c->>'rank'!~'^[0-9]{1,6}$'))
   or (v_c->'special44EvidenceId'<>'null'::jsonb and ((v_c->>'special44EvidenceId')::uuid is null))
   or (v_c->>'kind'='inherit' and v_c->'value'<>'null'::jsonb)
   or (v_c->>'kind'='set' and not private.attendance_v2_ordinary_rule_value_valid(v_key,v_c->'value'))
   then return null;end if;
   if exists(select 1 from jsonb_array_elements(v_sources) z where
      z->>'layer'=v_c->>'layer' and (z->>'sourceId'=v_c->>'sourceId' or v_c->>'layer'<>'group'))
   then return null;end if;
   v_sources:=v_sources||jsonb_build_array(v_c);
  end loop;
  select min(case z->>'layer' when 'staff' then 0 when 'group' then 1 when 'workplace' then 2 else 3 end)
   into v_level from jsonb_array_elements(v_sources) z where z->>'kind'='set';
  if v_level is null then return null;end if;
  select jsonb_agg(z order by z->>'sourceId') into v_explicit from jsonb_array_elements(v_sources) z where z->>'kind'='set'
   and (case z->>'layer' when 'staff' then 0 when 'group' then 1 when 'workplace' then 2 else 3 end)=v_level;
  v_winners:=v_explicit;
  if v_level=1 and jsonb_array_length(v_explicit)>1 then
   select exists(select 1 from jsonb_array_elements(v_explicit) z where z->'rank'='null'::jsonb),min((z->>'rank')::int)
    into v_needs_rank,v_rank from jsonb_array_elements(v_explicit) z;
   if not v_needs_rank then
    select jsonb_agg(z order by z->>'sourceId') into v_winners from jsonb_array_elements(v_explicit) z where (z->>'rank')::int=v_rank;
   end if;
  end if;
  v_value:=v_winners->0->'value';
  if v_value is null or exists(select 1 from jsonb_array_elements(v_winners) z where z->'value' is distinct from v_value) then return null;end if;
  if v_key='weeklyLimitSeconds' and v_value='158400'::jsonb and exists(select 1 from jsonb_array_elements(v_winners) z where z->'special44EvidenceId'='null'::jsonb)
   then return null;end if;
  v_summary:=v_summary||jsonb_build_object(v_key,v_value);
  v_origins:=v_origins||jsonb_build_object(v_key,v_winners);
 end loop;
 if (v_summary->'special44Applicable'='true'::jsonb) is distinct from (v_summary->'weeklyLimitSeconds'='158400'::jsonb) then return null;end if;
 return jsonb_build_object('summary',v_summary-'special44Applicable','special44Applicable',v_summary->'special44Applicable','origins',v_origins);
exception when data_exception then return null;
end $$;

-- Both distinct current purpose grants and true worker scope are required.
-- A grant held for another person's narrower interval does not grant access
-- to this employment/whole rule period.
create function private.attendance_v2_ordinary_rule_offer_valid(o private.attendance_v2_ordinary_rule_offers,p_at timestamptz,p_post_write boolean default false)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype;g private.attendance_v2_privilege_events%rowtype;
 f private.attendance_v2_privilege_events%rowtype;v_head bigint;
begin
 if o.offer_id is null or p_at>=o.expires_at or p_at<o.recorded_at or (p_at at time zone 'Asia/Tokyo')::date>o.effective_from
 or exists(select 1 from private.attendance_v2_ordinary_rule_withdrawals w where w.offer_id=o.offer_id)
 or not exists(select 1 from private.attendance_v2_office_controls c where (c.organization_id,c.mode,c.state_version)=(o.organization_id,'formal',o.mode_version))
 or not private.attendance_v2_independent_worker_binding_current(o.binding_version,p_at)
 or not private.attendance_v2_ordinary_grant_provenance(o.proposer_grant,p_at)
 or not private.attendance_v2_ordinary_grant_provenance(o.confirmer_grant,p_at)
 then return false;end if;
 select * into strict b from private.attendance_v2_privilege_bindings x where x.version=o.binding_version;
 g:=private.attendance_v2_privilege_current_event(o.proposer_grant,p_at);f:=private.attendance_v2_privilege_current_event(o.confirmer_grant,p_at);
 if (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version)
   is distinct from(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version)
 or (g.binding_version,g.operation,g.relation,g.holder_actor_id,g.holder_person_id,g.mode_version)
   is distinct from(o.binding_version,'attendance-rule-propose','other',o.proposer_actor,o.proposer_person,o.mode_version)
 or (f.binding_version,f.operation,f.relation,f.holder_actor_id,f.holder_person_id,f.mode_version)
   is distinct from(o.binding_version,'attendance-rule-confirm','other',o.confirmer_actor,o.confirmer_person,o.mode_version)
 or g.subject_person_id is distinct from f.subject_person_id or o.proposer_person in(o.confirmer_person,g.subject_person_id) or o.confirmer_person=g.subject_person_id
 or o.effective_from<greatest(b.valid_from,g.scope_from,f.scope_from) or o.effective_until>least(b.valid_until,g.scope_until,f.scope_until)
 or private.resolve_attendance_v2_ordinary_rule_items(o.items,o.employer_id,o.worker_id,o.effective_from,o.effective_until) is distinct from o.resolved
 or exists(select 1 from private.attendance_v2_privilege_events x
    where x.organization_id=o.organization_id and x.employer_id=o.employer_id and x.binding_version=o.binding_version
      and ((x.operation='attendance-rule-propose' and x.holder_actor_id=o.proposer_actor and x.version<>o.proposer_grant)
        or (x.operation='attendance-rule-confirm' and x.holder_actor_id=o.confirmer_actor and x.version<>o.confirmer_grant))
      and x.scope_from<=o.effective_from and x.scope_until>=o.effective_until
      and private.attendance_v2_ordinary_grant_provenance(x.version,p_at))
 then return false;end if;
 if p_post_write then return true;end if;
 select max(r.version) into v_head from private.attendance_v2_ordinary_rule_revisions r join private.attendance_v2_ordinary_rule_offers a on a.offer_id=r.offer_id
 where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.employment_contract_id)=(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.employment_contract_id);
 if v_head is distinct from o.expected_head then return false;end if;
 return not exists(select 1 from private.attendance_v2_ordinary_rule_revisions r join private.attendance_v2_ordinary_rule_offers a on a.offer_id=r.offer_id
 where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.employment_contract_id)=(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.employment_contract_id)
 and a.effective_from<o.effective_until and o.effective_from<a.effective_until
 and r.version is distinct from o.previous_version and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions n where n.previous_version=r.version))
 and (o.previous_version is null or exists(select 1 from private.attendance_v2_ordinary_rule_revisions r join private.attendance_v2_ordinary_rule_offers a on a.offer_id=r.offer_id
 where r.version=o.previous_version and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.employment_contract_id,a.effective_from,a.effective_until)
 =(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.employment_contract_id,o.effective_from,o.effective_until)
 and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions n where n.previous_version=r.version)));
exception when no_data_found or data_exception then return false;
end $$;

-- Protected human attestation includes completeness of the candidate layers,
-- source document identity/fingerprint, applicability and special44 evidence.
-- A UUID alone is not authority; this admission is private maintenance only.
create function private.admit_attendance_v2_ordinary_rule_offer(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_mode bigint,
 p_propose_grant bigint,p_confirm_grant bigint,p_from date,p_until date,p_expected_head bigint,p_previous_version bigint,
 p_source_basis uuid,p_document_ref uuid,p_fingerprint text,p_checked_at timestamptz,p_expires_at timestamptz,p_items jsonb)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_rule_offers%rowtype; b private.attendance_v2_privilege_bindings%rowtype;
 g private.attendance_v2_privilege_events%rowtype; f private.attendance_v2_privilege_events%rowtype;t timestamptz;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_source_basis is null or p_document_ref is null
 or p_source_basis=p_document_ref or p_fingerprint is null or p_fingerprint!~'^[0-9a-f]{64}$' or p_from is null or p_until is null
 or not isfinite(p_from) or not isfinite(p_until) or p_from>=p_until or p_checked_at is null or p_expires_at is null then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',p_mode) for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if p_checked_at>t or p_expires_at<=t or p_expires_at>least(t+interval '30 minutes',((t at time zone 'Asia/Tokyo')::date+1)::timestamp at time zone 'Asia/Tokyo')
 or p_from<(t at time zone 'Asia/Tokyo')::date then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings x where x.version=p_binding and (x.organization_id,x.employer_id,x.office_id,x.staff_id)=(p_org,p_employer,p_office,p_worker);
 g:=private.attendance_v2_privilege_current_event(p_propose_grant,t); f:=private.attendance_v2_privilege_current_event(p_confirm_grant,t);
 o.offer_id:=pg_catalog.gen_random_uuid();o.propose_review_id:=pg_catalog.gen_random_uuid();o.confirm_review_id:=pg_catalog.gen_random_uuid();
 o.organization_id:=p_org;o.employer_id:=p_employer;o.office_id:=p_office;o.worker_id:=p_worker;
 o.assignment_version:=b.assignment_version;o.employment_version:=b.employment_version;
 select a.entity_id into strict o.employment_contract_id from private.attendance_v2_identity_revisions a where a.version=b.employment_version and a.kind='employment';
 o.binding_version:=p_binding;o.mode_version:=p_mode;o.proposer_grant:=p_propose_grant;o.confirmer_grant:=p_confirm_grant;
 o.proposer_actor:=g.holder_actor_id;o.proposer_person:=g.holder_person_id;o.confirmer_actor:=f.holder_actor_id;o.confirmer_person:=f.holder_person_id;
 o.source_basis_id:=p_source_basis;o.document_ref:=p_document_ref;o.fingerprint:=p_fingerprint;o.evidence_checked_at:=p_checked_at;o.recorded_at:=t;o.expires_at:=p_expires_at;
 o.effective_from:=p_from;o.effective_until:=p_until;o.expected_head:=p_expected_head;o.previous_version:=p_previous_version;
 o.items:=p_items;o.resolved:=private.resolve_attendance_v2_ordinary_rule_items(p_items,p_employer,p_worker,p_from,p_until);
 if o.resolved is null or not private.attendance_v2_ordinary_rule_offer_valid(o,clock_timestamp()) then return null;end if;
 insert into private.attendance_v2_ordinary_rule_offers select o.*;
 insert into private.attendance_v2_ordinary_rule_evidence_keys values(p_source_basis,o.offer_id,'basis'),(p_document_ref,o.offer_id,'document');
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(p_org,'attendance_v2.ordinary_rule.admit','attendance_v2_ordinary_rule_offer',o.offer_id::text,p_source_basis::text,'success');
 return o.offer_id;
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_ordinary_rule_offer(p_org uuid,p_offer uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_rule_offers%rowtype;
begin
 if p_basis is null then return false;end if;
 select * into o from private.attendance_v2_ordinary_rule_offers q where (q.organization_id,q.offer_id)=(p_org,p_offer);
 if not found then return false;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
 if not found or p_basis in(o.source_basis_id,o.document_ref)
 or exists(select 1 from private.attendance_v2_ordinary_rule_revisions r where r.offer_id=o.offer_id) then return false;end if;
 insert into private.attendance_v2_ordinary_rule_evidence_keys values(p_basis,o.offer_id,'withdrawal');
 insert into private.attendance_v2_ordinary_rule_withdrawals values(o.offer_id,p_basis,clock_timestamp());
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(p_org,'attendance_v2.ordinary_rule.withdraw','attendance_v2_ordinary_rule_offer',o.offer_id::text,p_basis::text,'success');
 return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

-- Exact resolved provider for internal authorized consumer, never a
-- browser-wide read. No fallback to comparison, V1 or office source choice.
create function private.resolve_attendance_v2_ordinary_rule_version(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,
 p_assignment bigint,p_employment bigint,p_from date,p_until date,p_mode_version bigint,p_expected_version bigint default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_rule_offers%rowtype;r private.attendance_v2_ordinary_rule_revisions%rowtype;v_count bigint;v_version bigint;t timestamptz;
 held constant jsonb:='{"status":"held"}'::jsonb;
begin
 if p_org is null or p_employer is null or p_office is null or p_worker is null or p_assignment is null or p_employment is null
 or p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until) or p_from>=p_until
 or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return held;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
 if not found then return held;end if;
 perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',p_mode_version) for share;
 if not found then return held;end if;
 t:=pg_catalog.clock_timestamp();
 -- Count intersecting current revisions before choosing a covering version;
 -- no fallback when a newer/competing effective rule exists.
 select count(*),min(q.version) into v_count,v_version from private.attendance_v2_ordinary_rule_revisions q
 join private.attendance_v2_ordinary_rule_offers a on a.offer_id=q.offer_id
 where (a.organization_id,a.employer_id,a.office_id,a.worker_id)=(p_org,p_employer,p_office,p_worker)
 and a.effective_from<p_until and p_from<a.effective_until
 and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions n where n.previous_version=q.version);
 if v_count<>1 or (p_expected_version is not null and p_expected_version is distinct from v_version) then return held;end if;
 select * into strict r from private.attendance_v2_ordinary_rule_revisions q where q.version=v_version;
 select * into strict o from private.attendance_v2_ordinary_rule_offers q where q.offer_id=r.offer_id;
 if (o.assignment_version,o.employment_version,o.mode_version) is distinct from(p_assignment,p_employment,p_mode_version)
 or o.effective_from>p_from or o.effective_until<p_until
 or not private.attendance_v2_independent_worker_binding_current(o.binding_version,t)
 or not exists(select 1 from private.attendance_v2_ordinary_rule_proposals q where q.offer_id=o.offer_id and
   (q.actor_id,q.person_id)=(o.proposer_actor,o.proposer_person) and q.recorded_at>=o.recorded_at and q.recorded_at<=r.confirmed_at)
 or (r.confirmed_by,r.confirmed_person) is distinct from(o.confirmer_actor,o.confirmer_person)
 or r.confirmed_at>=o.expires_at or r.confirmed_at>t or exists(select 1 from private.attendance_v2_ordinary_rule_withdrawals w where w.offer_id=o.offer_id)
 or not exists(select 1 from private.attendance_v2_ordinary_rule_evidence_keys k where (k.offer_id,k.evidence_id,k.purpose)=(o.offer_id,o.source_basis_id,'basis'))
 or not exists(select 1 from private.attendance_v2_ordinary_rule_evidence_keys k where (k.offer_id,k.evidence_id,k.purpose)=(o.offer_id,o.document_ref,'document'))
 or private.resolve_attendance_v2_ordinary_rule_items(o.items,o.employer_id,o.worker_id,o.effective_from,o.effective_until) is distinct from o.resolved
 then return held;end if;
 if not private.attendance_v2_independent_worker_binding_current(o.binding_version,clock_timestamp()) then return held;end if;
 return pg_catalog.jsonb_build_object('status','resolved','ruleVersion',r.version,'contextVersion',o.binding_version,
 'sourceBasisId',o.source_basis_id,'from',o.effective_from,'until',o.effective_until,
 'approvedAt',to_char(r.confirmed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'assignmentVersion',o.assignment_version,'employmentVersion',o.employment_version,
 'special44Applicable',o.resolved->'special44Applicable')||(o.resolved->'summary');
exception when no_data_found or data_exception or serialization_failure or deadlock_detected then return held;
end $$;

revoke all on function private.attendance_v2_ordinary_rule_value_valid(text,jsonb),
 private.resolve_attendance_v2_ordinary_rule_items(jsonb,uuid,uuid,date,date),
 private.attendance_v2_ordinary_rule_offer_valid(private.attendance_v2_ordinary_rule_offers,timestamptz,boolean),
 private.admit_attendance_v2_ordinary_rule_offer(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,date,date,bigint,bigint,uuid,uuid,text,timestamptz,timestamptz,jsonb),
 private.withdraw_attendance_v2_ordinary_rule_offer(uuid,uuid,uuid),
 private.resolve_attendance_v2_ordinary_rule_version(uuid,uuid,uuid,uuid,bigint,bigint,date,date,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
