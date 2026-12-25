-- #301/#305: protected source custody and a human workbench for the INITIAL
-- verification-only ordinary payroll case. The existing #230 independent
-- review/finalization/release and separate issue/download remain mandatory.
-- The custodian must independently check the source document: no hours-based
-- legal classification, new privileges, formal payroll, transmission/payment.
create table private.attendance_v2_ordinary_payroll_offers (
  offer_id uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,employer_id uuid not null,office_id uuid not null,staff_id uuid not null,
  binding_version bigint not null,payroll_version bigint not null,mode_version bigint not null,
  period_start date not null,close_result_version bigint not null,rate_version bigint not null,
  closure jsonb not null check (jsonb_typeof(closure)='object'),
  source_id uuid not null unique,source_fingerprint text not null unique check(source_fingerprint~'^[0-9a-f]{64}$'),
  independent_basis_id uuid not null unique check(independent_basis_id<>source_id),
  classification text not null check(classification='ordinary-only'),
  nonwork_pay text not null check(nonwork_pay='none-confirmed'),
  other_pay text not null check(other_pay='none-confirmed'),
  operator_actor uuid not null,operator_person uuid not null,responsible_version bigint not null,
  review_actor uuid not null,final_actor uuid not null,release_actor uuid not null,
  evidence jsonb not null check(jsonb_typeof(evidence)='object'),
  worker_label text not null check(char_length(worker_label) between 1 and 120 and worker_label!~'[[:cntrl:]]'),
  recorded_at timestamptz not null,expires_at timestamptz not null check(expires_at>recorded_at)
);
-- Active uniqueness is maintained under the employer lock because expiry and
-- append-only withdrawal cannot be a time-dependent unique index predicate.
create index attendance_v2_payroll_offer_scope_idx on private.attendance_v2_ordinary_payroll_offers
 (organization_id,employer_id,office_id,staff_id,period_start,expires_at);
-- A protected source, independent review basis, and withdrawal basis are
-- distinct global, single-use evidence IDs (even across different employers).
create table private.attendance_v2_ordinary_payroll_offer_evidence_keys (
 evidence_id uuid primary key,offer_id uuid not null references private.attendance_v2_ordinary_payroll_offers(offer_id),
 purpose text not null check(purpose in ('source','independent','withdrawal')),unique(offer_id,purpose)
);
create table private.attendance_v2_ordinary_payroll_offer_starts (
  offer_id uuid primary key references private.attendance_v2_ordinary_payroll_offers(offer_id),
  case_id uuid not null unique references private.attendance_v2_ordinary_payroll_cases(case_id),
  actor_id uuid not null,person_id uuid not null,recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_payroll_offer_withdrawals (
  offer_id uuid primary key references private.attendance_v2_ordinary_payroll_offers(offer_id),
  basis_id uuid not null unique,recorded_at timestamptz not null
);
do $$
declare t text;
begin
 foreach t in array array['offers','offer_evidence_keys','offer_starts','offer_withdrawals'] loop
  t:='attendance_v2_ordinary_payroll_'||t;
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger immutable_payroll_offer before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;
create function private.attendance_v2_ordinary_payroll_offer_case(o private.attendance_v2_ordinary_payroll_offers)
returns private.attendance_v2_ordinary_payroll_cases language plpgsql immutable security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype;
begin
 c.organization_id:=o.organization_id;c.employer_id:=o.employer_id;c.office_id:=o.office_id;c.staff_id:=o.staff_id;
 c.binding_version:=o.binding_version;c.payroll_version:=o.payroll_version;c.mode_version:=o.mode_version;
 c.period_start:=o.period_start;c.period_end:=(o.period_start+interval '1 month')::date;
 c.close_result_version:=o.close_result_version;c.rate_version:=o.rate_version;c.closure:=o.closure;
 c.classification:=o.classification;c.nonwork_pay:=o.nonwork_pay;c.other_pay:=o.other_pay;
 c.source_id:=o.source_id;c.source_fingerprint:=o.source_fingerprint;
 c.review_actor:=o.review_actor;c.final_actor:=o.final_actor;c.release_actor:=o.release_actor;
 c.expires_at:=o.expires_at;
 return c;
end $$;

-- Caller uses the normal employer serialization. Capture actual roles,
-- canonical binding and source evidence, never an ambient trust inference.
-- The initial verification calculation must already accept the exact full
-- month artifact. No calculation amount is exposed by the offer reader.
create function private.attendance_v2_ordinary_payroll_offer_evidence(o private.attendance_v2_ordinary_payroll_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype;
  responsible private.attendance_v2_privilege_events%rowtype;
  a jsonb;b jsonb;f jsonb;av jsonb;bv jsonb;fv jsonb; subject_count bigint; subject_label text; subject_person uuid;
begin
 c:=private.attendance_v2_ordinary_payroll_offer_case(o);
 responsible:=private.attendance_v2_office_grant_issuer(o.organization_id,o.office_id,o.operator_actor,p_at);
 if responsible.version is distinct from o.responsible_version or responsible.holder_person_id is distinct from o.operator_person
  or responsible.employer_id is distinct from o.employer_id
  or responsible.scope_from>o.period_start or responsible.scope_until<c.period_end
  or not exists(select 1 from public.organization_members m where (m.organization_id,m.user_id)=(o.organization_id,o.operator_actor))
  or not exists(select 1 from auth.users u where u.id=o.operator_actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))
  or private.attendance_v2_ordinary_payroll_line(c) is null then return null; end if;
 a:=private.attendance_v2_ordinary_payroll_authority(c,o.review_actor,'payroll-finalize',p_at);
 b:=private.attendance_v2_ordinary_payroll_authority(c,o.final_actor,'payroll-finalize',p_at);
 f:=private.attendance_v2_ordinary_payroll_authority(c,o.release_actor,'payroll-export-formal',p_at);
 av:=private.attendance_v2_ordinary_payroll_authority(c,o.review_actor,'payroll-view-simulation',p_at);
 bv:=private.attendance_v2_ordinary_payroll_authority(c,o.final_actor,'payroll-view-simulation',p_at);
 fv:=private.attendance_v2_ordinary_payroll_authority(c,o.release_actor,'payroll-view-simulation',p_at);
 if a is null or b is null or f is null or av is null or bv is null or fv is null
  or a->>'personId' is distinct from av->>'personId' or b->>'personId' is distinct from bv->>'personId'
  or f->>'personId' is distinct from fv->>'personId'
  or (select count(distinct x) from unnest(array[o.operator_person,(a->>'personId')::uuid,(b->>'personId')::uuid,(f->>'personId')::uuid]) x)<>4
  or (select count(distinct x) from unnest(array[o.operator_actor,o.review_actor,o.final_actor,o.release_actor]) x)<>4 then return null; end if;
 select count(*),min(d.participants->'subject'->>'label'),(array_agg((d.participants->'subject'->>'personId')::uuid))[1]
  into subject_count,subject_label,subject_person
 from private.attendance_v2_ordinary_payroll_setup_receipts r
 join private.attendance_v2_ordinary_payroll_setup_cases d on d.decision_id=r.decision_id
 where (r.organization_id,r.binding_version,r.payroll_version,r.rate_version,
   d.organization_id,d.employer_id,d.office_id,d.staff_id,d.scope_from,d.scope_until)
  =(c.organization_id,c.binding_version,c.payroll_version,c.rate_version,
    c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end);
 if subject_count<>1 or subject_label is null or char_length(subject_label) not between 1 and 120 or subject_label~'[[:cntrl:]]'
  or subject_person is null or subject_person=any(array[o.operator_person,(a->>'personId')::uuid,(b->>'personId')::uuid,(f->>'personId')::uuid])
  then return null; end if;
 return pg_catalog.jsonb_build_object('responsibleVersion',responsible.version,'review',a,'reviewView',av,
   'final',b,'finalView',bv,'release',f,'releaseView',fv,'workerLabel',subject_label,'subjectPerson',subject_person);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

-- This trusted custody method is deliberately private, not a form accepting
-- arbitrary classification or approval IDs. The protected document is
-- checked outside this function by a genuine independent custodian.
create function private.admit_attendance_v2_ordinary_payroll_offer(
 p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_binding bigint,p_payroll bigint,
 p_period_start date,p_close_version bigint,p_rate_version bigint,p_source_id uuid,p_fingerprint text,p_independent_basis uuid,
 p_classification text,p_nonwork_pay text,p_other_pay text,p_operator uuid,p_review uuid,p_final uuid,p_release uuid,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_payroll_offers%rowtype;
 responsible private.attendance_v2_privilege_events%rowtype;t timestamptz;out_id uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or p_period_start is null or not pg_catalog.isfinite(p_period_start) or extract(day from p_period_start)<>1
  or p_source_id is null or p_independent_basis is null or p_source_id=p_independent_basis
  or p_fingerprint is null or p_fingerprint!~'^[0-9a-f]{64}$'
  or (p_classification,p_nonwork_pay,p_other_pay) is distinct from ('ordinary-only','none-confirmed','none-confirmed')
  or p_expires is null or not pg_catalog.isfinite(p_expires) then return null; end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
 if not found then return null; end if;
 select m.state_version into o.mode_version from private.attendance_v2_office_controls m where m.organization_id=p_org and m.mode='formal' for share;
 t:=pg_catalog.clock_timestamp();
 if o.mode_version is null or p_expires<=t or p_expires>t+interval '15 minutes'
  or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date then return null; end if;
 responsible:=private.attendance_v2_office_grant_issuer(p_org,p_office,p_operator,t);
 if responsible.version is null or responsible.employer_id is distinct from p_employer then return null; end if;
 o.organization_id:=p_org;o.employer_id:=p_employer;o.office_id:=p_office;o.staff_id:=p_staff;
 o.binding_version:=p_binding;o.payroll_version:=p_payroll;o.period_start:=p_period_start;o.close_result_version:=p_close_version;o.rate_version:=p_rate_version;
 o.closure:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_staff,p_period_start,p_close_version);
 o.source_id:=p_source_id;o.source_fingerprint:=p_fingerprint;o.independent_basis_id:=p_independent_basis;
 o.classification:=p_classification;o.nonwork_pay:=p_nonwork_pay;o.other_pay:=p_other_pay;
 o.operator_actor:=p_operator;o.operator_person:=responsible.holder_person_id;o.responsible_version:=responsible.version;
 o.review_actor:=p_review;o.final_actor:=p_final;o.release_actor:=p_release;o.recorded_at:=t;o.expires_at:=p_expires;
 if o.closure is null or exists(select 1 from private.attendance_v2_ordinary_payroll_cases c
   where (c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)=(p_org,p_employer,p_office,p_staff,p_period_start)
      or c.source_id in (p_source_id,p_independent_basis) or c.source_fingerprint=p_fingerprint)
  then return null; end if;
 -- A fresh protected, independently checked document may replace only an
 -- unstarted expired/withdrawn offer; retain the original and all evidence.
 -- Any current unstarted offer in the same business scope blocks admission.
 if exists(select 1 from private.attendance_v2_ordinary_payroll_offers previous where
    (previous.organization_id,previous.employer_id,previous.office_id,previous.staff_id,previous.period_start)
      =(p_org,p_employer,p_office,p_staff,p_period_start)
    and (exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts x where x.offer_id=previous.offer_id)
      or (previous.expires_at>t and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=previous.offer_id))))
    then return null; end if;
 o.evidence:=private.attendance_v2_ordinary_payroll_offer_evidence(o,t);
 if o.evidence is null or pg_catalog.clock_timestamp()>=p_expires then return null; end if;
 o.worker_label:=o.evidence->>'workerLabel';
 insert into private.attendance_v2_ordinary_payroll_offers(organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,mode_version,
   period_start,close_result_version,rate_version,closure,source_id,source_fingerprint,independent_basis_id,classification,nonwork_pay,other_pay,
   operator_actor,operator_person,responsible_version,review_actor,final_actor,release_actor,evidence,worker_label,recorded_at,expires_at)
 values(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.mode_version,
   o.period_start,o.close_result_version,o.rate_version,o.closure,o.source_id,o.source_fingerprint,o.independent_basis_id,o.classification,o.nonwork_pay,o.other_pay,
   o.operator_actor,o.operator_person,o.responsible_version,o.review_actor,o.final_actor,o.release_actor,o.evidence,o.worker_label,o.recorded_at,o.expires_at)
 returning offer_id into out_id;
 insert into private.attendance_v2_ordinary_payroll_offer_evidence_keys(evidence_id,offer_id,purpose)
  select v.evidence_id,out_id,v.purpose from (values(p_source_id,'source'),(p_independent_basis,'independent')) v(evidence_id,purpose)
  order by v.evidence_id;
 if pg_catalog.clock_timestamp()>=p_expires then raise check_violation; end if;
 return out_id;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.attendance_v2_ordinary_payroll_offer_state(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_payroll_offers%rowtype;t timestamptz;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
 select * into o from private.attendance_v2_ordinary_payroll_offers w
  where (w.organization_id,w.offer_id,w.operator_actor)=(p_org,p_offer,auth.uid());
 if not found then return null; end if;
 if p_write then
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
 else
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;
 end if;
 if not found then return null; end if;
 perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)=(o.organization_id,o.mode_version,'formal') for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=o.organization_id and p.deleted_at is null for share;
 if not found then return null; end if;
 perform 1 from public.organization_members m where m.organization_id=o.organization_id and
  m.user_id in (o.operator_actor,o.review_actor,o.final_actor,o.release_actor) order by m.user_id for share;
 perform 1 from auth.users u where u.id in (o.operator_actor,o.review_actor,o.final_actor,o.release_actor) order by u.id for share;
 t:=pg_catalog.clock_timestamp();
 if t>=o.expires_at or not private.attendance_v2_privilege_session_at(t)
  or exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts s where s.offer_id=o.offer_id)
  or exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=o.offer_id)
  or (select count(*) from private.attendance_v2_ordinary_payroll_offer_evidence_keys k where k.offer_id=o.offer_id
   and (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent')))<>2
  or exists(select 1 from private.attendance_v2_ordinary_payroll_offers other where other.offer_id<>o.offer_id
   and (other.organization_id,other.employer_id,other.office_id,other.staff_id,other.period_start)
    =(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_start)
   and (exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts x where x.offer_id=other.offer_id)
     or (other.expires_at>t and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=other.offer_id))))
  or exists(select 1 from private.attendance_v2_ordinary_payroll_cases c where
    (c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)=(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_start))
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,t) is distinct from o.evidence
  or pg_catalog.clock_timestamp()>=o.expires_at then return null; end if;
 return pg_catalog.jsonb_build_object('offerId',o.offer_id,'workerLabel',o.worker_label,
  'periodStart',o.period_start,'expiresAt',o.expires_at);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create function public.list_attendance_v2_ordinary_payroll_offers(p_organization_id uuid,p_period_start date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); t timestamptz;ids uuid[]; candidate uuid;card jsonb;cards jsonb:='[]'::jsonb;
 denied constant jsonb:='{"status":"denied"}'::jsonb;
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or p_period_start is null or not pg_catalog.isfinite(p_period_start) or extract(day from p_period_start)<>1 then return denied; end if;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_privilege_session_at(t) or not exists(select 1 from public.profiles p
  where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null) then return denied; end if;
 select pg_catalog.array_agg(q.offer_id order by q.offer_id) into ids from (
  select o.offer_id from private.attendance_v2_ordinary_payroll_offers o
  where (o.organization_id,o.period_start,o.operator_actor)=(p_organization_id,p_period_start,actor) and o.expires_at>t
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts s where s.offer_id=o.offer_id)
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=o.offer_id)
  order by o.offer_id limit 41
 ) q;
 if ids is null or pg_catalog.cardinality(ids)>40 then return denied; end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
  (select o.employer_id from private.attendance_v2_ordinary_payroll_offers o where o.offer_id=any(ids)) order by e.employer_id for share;
 foreach candidate in array ids loop
  card:=private.attendance_v2_ordinary_payroll_offer_state(p_organization_id,candidate,false);
  if card is not null then cards:=cards||pg_catalog.jsonb_build_array(card); end if;
 end loop;
 t:=pg_catalog.clock_timestamp();
 select coalesce(pg_catalog.jsonb_agg(q.card order by q.n),'[]'::jsonb) into cards
  from pg_catalog.jsonb_array_elements(cards) with ordinality q(card,n)
  where (q.card->>'expiresAt')::timestamptz>t;
 if cards='[]'::jsonb or not private.attendance_v2_privilege_session_at(t) then return denied; end if;
 return pg_catalog.jsonb_build_object('status','ready','offers',cards);
exception when data_exception or serialization_failure or deadlock_detected then return denied;
end $$;

-- This records only case admission, not any review/final/release or CSV.
-- The old record_case function's exact role/custody/rate/close verification
-- and no-duplicate guard are reused; no direct user-supplied classification.
create function public.start_attendance_v2_ordinary_payroll_offer(p_organization_id uuid,p_offer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_ordinary_payroll_offers%rowtype;card jsonb;c uuid;t timestamptz;
 denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
 card:=private.attendance_v2_ordinary_payroll_offer_state(p_organization_id,p_offer_id,true);
 if card is null then return denied; end if;
 select * into strict o from private.attendance_v2_ordinary_payroll_offers w
  where (w.organization_id,w.offer_id,w.operator_actor)=(p_organization_id,p_offer_id,auth.uid());
 c:=private.record_attendance_v2_ordinary_payroll_case(o.organization_id,o.employer_id,o.office_id,o.staff_id,
  o.binding_version,o.payroll_version,o.period_start,o.close_result_version,o.rate_version,o.classification,o.nonwork_pay,o.other_pay,
  o.source_id,o.source_fingerprint,o.review_actor,o.final_actor,o.release_actor,o.expires_at);
 if c is null then return held; end if;
 t:=pg_catalog.clock_timestamp();
 if t>=o.expires_at or not private.attendance_v2_privilege_session_at(t)
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,t) is distinct from o.evidence then raise check_violation; end if;
 insert into private.attendance_v2_ordinary_payroll_offer_starts(offer_id,case_id,actor_id,person_id,recorded_at)
 values(o.offer_id,c,auth.uid(),o.operator_person,t);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(o.organization_id,auth.uid(),'attendance_v2.ordinary-payroll-offer.start','attendance_v2_ordinary_payroll_offer',o.offer_id::text,
  auth.jwt()->>'session_id',o.offer_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'attendanceCloseVersion',o.close_result_version,'rateRevision',o.rate_version));
 if pg_catalog.clock_timestamp()>=o.expires_at or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,pg_catalog.clock_timestamp()) is distinct from o.evidence then raise check_violation; end if;
 return pg_catalog.jsonb_build_object('status','started','caseId',c);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

create function private.withdraw_attendance_v2_ordinary_payroll_offer(p_org uuid,p_offer uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_payroll_offers%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_basis is null then return false; end if;
 select * into o from private.attendance_v2_ordinary_payroll_offers w where (w.organization_id,w.offer_id)=(p_org,p_offer);
 if not found then return false; end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
 if not found or exists(select 1 from private.attendance_v2_ordinary_payroll_cases c where c.source_id=p_basis) then return false; end if;
 insert into private.attendance_v2_ordinary_payroll_offer_evidence_keys(evidence_id,offer_id,purpose)
 values(p_basis,o.offer_id,'withdrawal');
 insert into private.attendance_v2_ordinary_payroll_offer_withdrawals(offer_id,basis_id,recorded_at)
 values(o.offer_id,p_basis,pg_catalog.clock_timestamp());
 return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

-- #264 existing current-line guard remains unchanged except linked offer
-- custody. Source withdrawal blocks future review/issue/retrieval; recording
-- expiry is used only for intake, not retroactively for immutable outputs.
-- Legacy #230/#260/#264 cases without this new offer are unchanged.
create function private.attendance_v2_ordinary_payroll_offer_custody_current(c private.attendance_v2_ordinary_payroll_cases)
returns boolean language sql stable security invoker set search_path='' as $$
 select (not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts s where s.case_id=c.case_id)
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offers o
     where o.source_id=c.source_id or o.source_fingerprint=c.source_fingerprint))
 or exists(
  select 1 from private.attendance_v2_ordinary_payroll_offer_starts s
  join private.attendance_v2_ordinary_payroll_offers o on o.offer_id=s.offer_id
  where s.case_id=c.case_id and (s.actor_id,s.person_id)=(o.operator_actor,o.operator_person)
   and (o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.mode_version,
     o.period_start,o.close_result_version,o.rate_version,o.source_id,o.source_fingerprint,o.closure,
     o.classification,o.nonwork_pay,o.other_pay,o.review_actor,o.final_actor,o.release_actor)
    =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.binding_version,c.payroll_version,c.mode_version,
     c.period_start,c.close_result_version,c.rate_version,c.source_id,c.source_fingerprint,c.closure,
     c.classification,c.nonwork_pay,c.other_pay,c.review_actor,c.final_actor,c.release_actor)
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=o.offer_id)
   and (select count(*) from private.attendance_v2_ordinary_payroll_offer_evidence_keys k where k.offer_id=o.offer_id
     and (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent')))=2
 );
$$;

create or replace function private.attendance_v2_ordinary_payroll_revision_source_current(c private.attendance_v2_ordinary_payroll_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare revision private.attendance_v2_ordinary_payroll_revisions%rowtype;
  replacement private.attendance_v2_ordinary_payroll_unissued_replacements%rowtype;
begin
  if not private.attendance_v2_ordinary_payroll_offer_custody_current(c) then return false; end if;
  if exists(select 1 from private.attendance_v2_ordinary_payroll_unissued_replacements r
    where r.previous_case_id=c.case_id) then return false; end if;
  select * into revision from private.attendance_v2_ordinary_payroll_revisions d where d.case_id=c.case_id;
  if found then
    return revision.current_close_version=c.close_result_version and
      private.attendance_v2_ordinary_payroll_revision_evidence(c,revision.previous_case_id) is not distinct from revision.evidence;
  end if;
  select * into replacement from private.attendance_v2_ordinary_payroll_unissued_replacements d where d.case_id=c.case_id;
  if found then
    return replacement.current_close_version=c.close_result_version and
      private.attendance_v2_ordinary_payroll_unissued_evidence(c,replacement.previous_case_id) is not distinct from replacement.evidence;
  end if;
  return not exists (
    select 1 from private.attendance_v2_ordinary_payroll_cases other_case
    join private.attendance_v2_ordinary_payroll_results r on r.case_id=other_case.case_id
    where other_case.case_id<>c.case_id
      and (other_case.organization_id,other_case.employer_id,other_case.office_id,other_case.staff_id,other_case.period_start)
        =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start));
end
$$;
revoke all on function private.attendance_v2_ordinary_payroll_offer_case(private.attendance_v2_ordinary_payroll_offers),
 private.attendance_v2_ordinary_payroll_offer_evidence(private.attendance_v2_ordinary_payroll_offers,timestamptz),
 private.admit_attendance_v2_ordinary_payroll_offer(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,bigint,uuid,text,uuid,text,text,text,uuid,uuid,uuid,uuid,timestamptz),
 private.attendance_v2_ordinary_payroll_offer_state(uuid,uuid,boolean),
 private.withdraw_attendance_v2_ordinary_payroll_offer(uuid,uuid,uuid),
 private.attendance_v2_ordinary_payroll_offer_custody_current(private.attendance_v2_ordinary_payroll_cases),
 private.attendance_v2_ordinary_payroll_revision_source_current(private.attendance_v2_ordinary_payroll_cases),
 public.list_attendance_v2_ordinary_payroll_offers(uuid,date),public.start_attendance_v2_ordinary_payroll_offer(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_ordinary_payroll_offers(uuid,date),public.start_attendance_v2_ordinary_payroll_offer(uuid,uuid) to authenticated;
