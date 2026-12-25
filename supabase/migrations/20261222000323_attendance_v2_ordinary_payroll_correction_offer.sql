-- #292/#455/#305: the protected workbench can receive a specifically
-- identified reseal successor. It is never an automatic prior-case finder,
-- legal classification, repeated gross output or payment/offset operation.
-- Existing initial and protected native maintenance routes are unchanged.
alter table private.attendance_v2_ordinary_payroll_offers
  add column offer_kind text not null default 'initial',
  add column previous_case_id uuid references private.attendance_v2_ordinary_payroll_cases(case_id),
  add constraint attendance_v2_payroll_offer_correction_kind check (
    (offer_kind='initial' and previous_case_id is null) or
    (offer_kind in ('issued-adjustment','unissued-replacement') and previous_case_id is not null));

-- The old source trail must still be intact. An ancestral custody withdrawal
-- blocks new processing of protected successors, but never erases old results.
-- Exact strictly decreasing close versions prevent recursion/cycles.


create or replace function private.attendance_v2_ordinary_payroll_offer_custody_current(c private.attendance_v2_ordinary_payroll_cases)
returns boolean language sql stable security invoker set search_path='' as $$
 select (not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts s where s.case_id=c.case_id)
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offers o
     where o.source_id=c.source_id or o.source_fingerprint=c.source_fingerprint)
   -- A legacy case cannot repurpose any globally reserved protected
   -- evidence ID, including independent confirmation or withdrawal.
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_evidence_keys k
     where k.evidence_id=c.source_id))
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
   and (o.offer_kind='initial' or exists(
    select 1 from private.attendance_v2_ordinary_payroll_cases p
    where p.case_id=o.previous_case_id and p.close_result_version<c.close_result_version
      and (p.organization_id,p.employer_id,p.office_id,p.staff_id,p.period_start)
         =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)
      and private.attendance_v2_ordinary_payroll_offer_custody_current(p)
      and ((o.offer_kind='issued-adjustment' and exists(
        select 1 from private.attendance_v2_ordinary_payroll_revisions r
        where (r.case_id,r.previous_case_id,r.previous_close_version,r.current_close_version)
          =(c.case_id,p.case_id,p.close_result_version,c.close_result_version)))
       or (o.offer_kind='unissued-replacement' and exists(
        select 1 from private.attendance_v2_ordinary_payroll_unissued_replacements r
        where (r.case_id,r.previous_case_id,r.previous_close_version,r.current_close_version)
          =(c.case_id,p.case_id,p.close_result_version,c.close_result_version))))))
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=o.offer_id)
   and (select count(*) from private.attendance_v2_ordinary_payroll_offer_evidence_keys k where k.offer_id=o.offer_id
     and (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent')))=2
 );
$$;


-- Initial preflight retains the original whole-scope hold. Correction
-- preflight permits a prior case, but only a single new offer/current close;
-- a started successor is not recoverable via re-admission. An expired or
-- withdrawn, never-started offer can be replaced with new independent evidence.
-- Caller holds the matching employer lock.
create function private.attendance_v2_ordinary_payroll_offer_scope_available(o private.attendance_v2_ordinary_payroll_offers,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
 select not exists(select 1 from private.attendance_v2_ordinary_payroll_cases c
    where (c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)
      =(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_start)
      and (coalesce(o.offer_kind,'initial')='initial' or c.close_result_version=o.close_result_version))
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_offers other
    where other.offer_id is distinct from o.offer_id
      and (other.organization_id,other.employer_id,other.office_id,other.staff_id,other.period_start)
        =(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_start)
      and (
        (exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts x where x.offer_id=other.offer_id)
         and (coalesce(o.offer_kind,'initial')='initial' or other.close_result_version=o.close_result_version or other.previous_case_id=o.previous_case_id))
        or (not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_starts x where x.offer_id=other.offer_id)
         and other.expires_at>p_at and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=other.offer_id))))
   and (coalesce(o.offer_kind,'initial')='initial' or
        (not exists(select 1 from private.attendance_v2_ordinary_payroll_revisions r where r.previous_case_id=o.previous_case_id)
         and not exists(select 1 from private.attendance_v2_ordinary_payroll_unissued_replacements r where r.previous_case_id=o.previous_case_id)));
$$;

-- Bind exactly the existing native lineage contracts and the prior source.
-- During the post-write check the link identifies this single successor:
-- #264's own issuance/child exception must not match any other candidate.
create function private.attendance_v2_ordinary_payroll_offer_lineage(o private.attendance_v2_ordinary_payroll_offers)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype;
  p private.attendance_v2_ordinary_payroll_cases%rowtype;
begin
 if o.offer_kind not in ('issued-adjustment','unissued-replacement') or o.previous_case_id is null then return null; end if;
 c:=private.attendance_v2_ordinary_payroll_offer_case(o);
 select s.case_id into c.case_id from private.attendance_v2_ordinary_payroll_offer_starts s where s.offer_id=o.offer_id;
 select * into p from private.attendance_v2_ordinary_payroll_cases w where w.case_id=o.previous_case_id
   and (w.organization_id,w.employer_id,w.office_id,w.staff_id,w.period_start)
       =(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.period_start)
   and w.close_result_version<o.close_result_version;
 if not found or not private.attendance_v2_ordinary_payroll_offer_custody_current(p) then return null; end if;
 if o.offer_kind='issued-adjustment' then
   return private.attendance_v2_ordinary_payroll_revision_evidence(c,p.case_id);
 elsif o.offer_kind='unissued-replacement' then
   return private.attendance_v2_ordinary_payroll_unissued_evidence(c,p.case_id);
 end if;
 return null;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;


create or replace function private.attendance_v2_ordinary_payroll_offer_evidence(o private.attendance_v2_ordinary_payroll_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype;
  responsible private.attendance_v2_privilege_events%rowtype;
  a jsonb;b jsonb;f jsonb;av jsonb;bv jsonb;fv jsonb; subject_count bigint; subject_label text; subject_person uuid; lineage jsonb;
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
 if coalesce(o.offer_kind,'initial')<>'initial' then
   lineage:=private.attendance_v2_ordinary_payroll_offer_lineage(o);
   if lineage is null then return null; end if;
 end if;
 return pg_catalog.jsonb_build_object('responsibleVersion',responsible.version,'review',a,'reviewView',av,
   'final',b,'finalView',bv,'release',f,'releaseView',fv,'workerLabel',subject_label,'subjectPerson',subject_person)
   ||case when lineage is not null then pg_catalog.jsonb_build_object('offerKind',o.offer_kind,'lineage',lineage) else '{}'::jsonb end;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create function private.admit_attendance_v2_ordinary_payroll_correction_offer(
 p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_binding bigint,p_payroll bigint,
 p_period_start date,p_previous_case_id uuid,p_offer_kind text,p_close_version bigint,p_rate_version bigint,
 p_source_id uuid,p_fingerprint text,p_independent_basis uuid,
 p_classification text,p_nonwork_pay text,p_other_pay text,p_operator uuid,p_review uuid,p_final uuid,p_release uuid,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_payroll_offers%rowtype;
 responsible private.attendance_v2_privilege_events%rowtype;t timestamptz;out_id uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or p_period_start is null or not pg_catalog.isfinite(p_period_start) or extract(day from p_period_start)<>1
  or p_previous_case_id is null or p_offer_kind is null or p_offer_kind not in ('issued-adjustment','unissued-replacement')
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
 o.offer_kind:=p_offer_kind;o.previous_case_id:=p_previous_case_id;
 o.closure:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_staff,p_period_start,p_close_version);
 o.source_id:=p_source_id;o.source_fingerprint:=p_fingerprint;o.independent_basis_id:=p_independent_basis;
 o.classification:=p_classification;o.nonwork_pay:=p_nonwork_pay;o.other_pay:=p_other_pay;
 o.operator_actor:=p_operator;o.operator_person:=responsible.holder_person_id;o.responsible_version:=responsible.version;
 o.review_actor:=p_review;o.final_actor:=p_final;o.release_actor:=p_release;o.recorded_at:=t;o.expires_at:=p_expires;
 if o.closure is null or exists(select 1 from private.attendance_v2_ordinary_payroll_cases c
   where c.source_id in (p_source_id,p_independent_basis) or c.source_fingerprint=p_fingerprint)
   or not private.attendance_v2_ordinary_payroll_offer_scope_available(o,t) then return null; end if;
 o.evidence:=private.attendance_v2_ordinary_payroll_offer_evidence(o,t);
 if o.evidence is null or pg_catalog.clock_timestamp()>=p_expires then return null; end if;
 o.worker_label:=o.evidence->>'workerLabel';
 insert into private.attendance_v2_ordinary_payroll_offers(organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,mode_version,
   period_start,close_result_version,rate_version,closure,source_id,source_fingerprint,independent_basis_id,classification,nonwork_pay,other_pay,
   operator_actor,operator_person,responsible_version,review_actor,final_actor,release_actor,evidence,worker_label,recorded_at,expires_at,offer_kind,previous_case_id)
 values(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,o.mode_version,
   o.period_start,o.close_result_version,o.rate_version,o.closure,o.source_id,o.source_fingerprint,o.independent_basis_id,o.classification,o.nonwork_pay,o.other_pay,
   o.operator_actor,o.operator_person,o.responsible_version,o.review_actor,o.final_actor,o.release_actor,o.evidence,o.worker_label,o.recorded_at,o.expires_at,o.offer_kind,o.previous_case_id)
 returning offer_id into out_id;
 insert into private.attendance_v2_ordinary_payroll_offer_evidence_keys(evidence_id,offer_id,purpose)
  select v.evidence_id,out_id,v.purpose from (values(p_source_id,'source'),(p_independent_basis,'independent')) v(evidence_id,purpose)
  order by v.evidence_id;
 if pg_catalog.clock_timestamp()>=p_expires then raise check_violation; end if;
 return out_id;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.attendance_v2_ordinary_payroll_offer_state(p_org uuid,p_offer uuid,p_write boolean)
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
  or not private.attendance_v2_ordinary_payroll_offer_scope_available(o,t)
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,t) is distinct from o.evidence
  or pg_catalog.clock_timestamp()>=o.expires_at then return null; end if;
 return pg_catalog.jsonb_build_object('offerId',o.offer_id,'workerLabel',o.worker_label,
  'periodStart',o.period_start,'expiresAt',o.expires_at)
  ||case when o.offer_kind='initial' then '{}'::jsonb else pg_catalog.jsonb_build_object('offerKind',o.offer_kind) end;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;


-- Reuse #230 core and #260/#264 exact before/after lineage. A protected
-- successor needs the offer and lineage links in the same transaction before
-- the final line guard; calling the original legacy wrapper would otherwise
-- correctly reject its unlinked reserved source. No guard bypass or fake
-- issuance; any check failure rolls back all newly created rows.
create function private.record_attendance_v2_ordinary_payroll_offer_successor(o private.attendance_v2_ordinary_payroll_offers)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; stored private.attendance_v2_ordinary_payroll_offers%rowtype;
 created uuid;before_lineage jsonb;after_lineage jsonb; prior_close bigint;t timestamptz;
begin
 if o.offer_kind not in ('issued-adjustment','unissued-replacement') or o.previous_case_id is null
  or private.attendance_v2_ordinary_payroll_offer_state(o.organization_id,o.offer_id,true) is null then return null; end if;
 select * into strict stored from private.attendance_v2_ordinary_payroll_offers w where w.offer_id=o.offer_id;
 if stored is distinct from o then return null; end if;
 before_lineage:=private.attendance_v2_ordinary_payroll_offer_lineage(o);
 if before_lineage is null or before_lineage is distinct from o.evidence->'lineage' then return null; end if;
 select p.close_result_version into prior_close from private.attendance_v2_ordinary_payroll_cases p
  where p.case_id=o.previous_case_id;
 if prior_close is null or prior_close>=o.close_result_version then return null; end if;
 created:=private.record_attendance_v2_ordinary_payroll_case_core(o.organization_id,o.employer_id,o.office_id,o.staff_id,
   o.binding_version,o.payroll_version,o.period_start,o.close_result_version,o.rate_version,
   o.classification,o.nonwork_pay,o.other_pay,o.source_id,o.source_fingerprint,
   o.review_actor,o.final_actor,o.release_actor,o.expires_at);
 if created is null then return null; end if;
 select * into strict c from private.attendance_v2_ordinary_payroll_cases w where w.case_id=created;
 if o.offer_kind='issued-adjustment' then
  after_lineage:=private.attendance_v2_ordinary_payroll_revision_evidence(c,o.previous_case_id);
 else
  after_lineage:=private.attendance_v2_ordinary_payroll_unissued_evidence(c,o.previous_case_id);
 end if;
 t:=pg_catalog.clock_timestamp();
 if after_lineage is distinct from before_lineage or t>=o.expires_at then raise check_violation; end if;
 if o.offer_kind='issued-adjustment' then
  insert into private.attendance_v2_ordinary_payroll_revisions(case_id,previous_case_id,previous_close_version,current_close_version,evidence,recorded_at)
   values(created,o.previous_case_id,prior_close,c.close_result_version,after_lineage,t);
 else
  insert into private.attendance_v2_ordinary_payroll_unissued_replacements(case_id,previous_case_id,previous_close_version,current_close_version,evidence,recorded_at)
   values(created,o.previous_case_id,prior_close,c.close_result_version,after_lineage,t);
 end if;
 insert into private.attendance_v2_ordinary_payroll_offer_starts(offer_id,case_id,actor_id,person_id,recorded_at)
  values(o.offer_id,created,auth.uid(),o.operator_person,t);
 if private.attendance_v2_ordinary_payroll_line(c) is null
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,pg_catalog.clock_timestamp()) is distinct from o.evidence
  or pg_catalog.clock_timestamp()>=o.expires_at then raise check_violation; end if;
 return created;
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;


create or replace function public.start_attendance_v2_ordinary_payroll_offer(p_organization_id uuid,p_offer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_ordinary_payroll_offers%rowtype;card jsonb;c uuid;t timestamptz;
 denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
 card:=private.attendance_v2_ordinary_payroll_offer_state(p_organization_id,p_offer_id,true);
 if card is null then return denied; end if;
 select * into strict o from private.attendance_v2_ordinary_payroll_offers w
  where (w.organization_id,w.offer_id,w.operator_actor)=(p_organization_id,p_offer_id,auth.uid());
 if o.offer_kind='initial' then
  c:=private.record_attendance_v2_ordinary_payroll_case(o.organization_id,o.employer_id,o.office_id,o.staff_id,
  o.binding_version,o.payroll_version,o.period_start,o.close_result_version,o.rate_version,o.classification,o.nonwork_pay,o.other_pay,
  o.source_id,o.source_fingerprint,o.review_actor,o.final_actor,o.release_actor,o.expires_at);
 else
  c:=private.record_attendance_v2_ordinary_payroll_offer_successor(o);
 end if;
 if c is null then return held; end if;
 t:=pg_catalog.clock_timestamp();
 if t>=o.expires_at or not private.attendance_v2_privilege_session_at(t)
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,t) is distinct from o.evidence then raise check_violation; end if;
 if o.offer_kind='initial' then
  insert into private.attendance_v2_ordinary_payroll_offer_starts(offer_id,case_id,actor_id,person_id,recorded_at)
   values(o.offer_id,c,auth.uid(),o.operator_person,t);
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(o.organization_id,auth.uid(),'attendance_v2.ordinary-payroll-offer.start','attendance_v2_ordinary_payroll_offer',o.offer_id::text,
  auth.jwt()->>'session_id',o.offer_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'attendanceCloseVersion',o.close_result_version,'rateRevision',o.rate_version)
  ||case when o.offer_kind='initial' then '{}'::jsonb else pg_catalog.jsonb_build_object('offerKind',o.offer_kind) end);
 if pg_catalog.clock_timestamp()>=o.expires_at or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
  or private.attendance_v2_ordinary_payroll_offer_evidence(o,pg_catalog.clock_timestamp()) is distinct from o.evidence then raise check_violation; end if;
 return pg_catalog.jsonb_build_object('status','started','caseId',c);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;


revoke all on function
 private.attendance_v2_ordinary_payroll_offer_scope_available(private.attendance_v2_ordinary_payroll_offers,timestamptz),
 private.attendance_v2_ordinary_payroll_offer_lineage(private.attendance_v2_ordinary_payroll_offers),
 private.admit_attendance_v2_ordinary_payroll_correction_offer(uuid,uuid,uuid,uuid,bigint,bigint,date,uuid,text,bigint,bigint,uuid,text,uuid,text,text,text,uuid,uuid,uuid,uuid,timestamptz),
 private.record_attendance_v2_ordinary_payroll_offer_successor(private.attendance_v2_ordinary_payroll_offers)
 from public,anon,authenticated,service_role,mcp_import;
