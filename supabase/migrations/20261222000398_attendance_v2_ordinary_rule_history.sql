-- #284, #281 §11 Q36/N07–08. Current disclosure is independent from
-- historical publication evidence. No write, no payroll, no read inferred
-- from proposal/approval, V1 role, or an old authority.
create function private.attendance_v2_rule_history_scope(p_org uuid,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype; i private.attendance_v2_privilege_events%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype;t timestamptz:=clock_timestamp();v_day date;
 v_worker_actor uuid;v_contract uuid;v_actors uuid[];v_pin jsonb;v_worker_label text;v_office_label text;
begin
 if p_org is null or p_grant is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
 or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
 or not private.attendance_v2_privilege_session_at(t)
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(auth.uid(),p_org) and p.deleted_at is null)
 then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,t);
 if (g.organization_id,g.holder_actor_id,g.kind,g.operation,g.relation) is distinct from(p_org,auth.uid(),'grant','attendance-rule-read','other')
 or not private.attendance_v2_ordinary_grant_provenance(p_grant,t) then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings x where x.version=g.binding_version and x.binding_kind='worker' and x.payroll_version is null;
 -- No caller-provided worker or employer is admitted before a genuine grant.
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=b.employer_id for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',g.mode_version) for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where (p.id,p.last_organization_id)=(auth.uid(),p_org) and p.deleted_at is null for share;
 if not found then return null;end if;
 select c.worker_actor_id,c.employment_contract_id into strict v_worker_actor,v_contract
 from private.attendance_v2_worker_binding_case_applications a join private.attendance_v2_worker_binding_cases c on c.case_id=a.case_id
 where a.binding_version=b.version and c.action='issue';
 i:=private.attendance_v2_privilege_current_event(g.basis_version,clock_timestamp());
 if i.kind is distinct from 'responsible' or v_worker_actor is null or v_worker_actor=auth.uid() then return null;end if;
 select array_agg(distinct x order by x) into v_actors from unnest(array[auth.uid(),v_worker_actor,i.holder_actor_id]) x;
 if array_position(v_actors,null) is not null then return null;end if;
 perform 1 from auth.users u where u.id=any(v_actors) order by u.id for share;
 perform 1 from public.organizations z where z.id=p_org and z.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id=any(v_actors) order by m.user_id for share;
 perform 1 from public.staffs s join private.attendance_v2_identity_revisions r on r.legacy_staff_id=s.id
 where (s.organization_id,r.organization_id,r.employer_id,r.kind)=(p_org,p_org,b.employer_id,'assignment')
 and s.user_id=any(v_actors) order by s.id for share of s;
 t:=clock_timestamp();v_day:=(t at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_ordinary_grant_provenance(p_grant,t) or not private.attendance_v2_independent_worker_binding_current(b.version,t)
 or exists(select 1 from private.attendance_v2_privilege_events x join private.attendance_v2_privilege_bindings y on y.version=x.binding_version
  where (x.organization_id,x.employer_id,x.holder_actor_id,x.operation,x.relation,x.mode_version)=(p_org,b.employer_id,auth.uid(),'attendance-rule-read','other',g.mode_version)
  and (y.organization_id,y.employer_id,y.office_id,y.staff_id)=(b.organization_id,b.employer_id,b.office_id,b.staff_id)
  and x.version<>p_grant and x.scope_from<g.scope_until and x.scope_until>g.scope_from
  and private.attendance_v2_ordinary_grant_provenance(x.version,t))
 or exists(select 1 from unnest(v_actors) x where not private.attendance_v2_ordinary_active_member(p_org,x,t))
 then return null;end if;
 v_pin:=private.attendance_v2_privilege_read_candidate(p_org,b.employer_id,g.version,b.version,g.operation,'other',g.scope_from,g.scope_until,g.mode_version,v_day);
 if v_pin is null then return null;end if;
 v_worker_label:=private.attendance_v2_ordinary_staff_label(p_org,b.employer_id,b.staff_id,b.assignment_version,v_worker_actor,t,true);
 v_office_label:=private.attendance_v2_ordinary_office_label(p_org,b.employer_id,b.office_id,g.basis_version);
 t:=clock_timestamp();
 if v_worker_label is null or v_office_label is null or not private.attendance_v2_ordinary_grant_provenance(g.version,t)
 or not private.attendance_v2_independent_worker_binding_current(b.version,t)
 or exists(select 1 from unnest(v_actors) x where not private.attendance_v2_ordinary_active_member(p_org,x,t))
 or private.attendance_v2_privilege_read_candidate(p_org,b.employer_id,g.version,b.version,g.operation,'other',g.scope_from,g.scope_until,g.mode_version,v_day) is distinct from v_pin
 or private.attendance_v2_ordinary_staff_label(p_org,b.employer_id,b.staff_id,b.assignment_version,v_worker_actor,t,false) is distinct from v_worker_label
 or private.attendance_v2_ordinary_office_label(p_org,b.employer_id,b.office_id,g.basis_version) is distinct from v_office_label
 then return null;end if;
 return jsonb_build_object('grantVersion',g.version,'workerLabel',v_worker_label,'officeLabel',v_office_label,
 'from',g.scope_from,'until',g.scope_until,'expiresAt',least(g.valid_until,b.valid_until)::timestamp at time zone 'Asia/Tokyo',
 'organizationId',p_org,'employerId',b.employer_id,'officeId',b.office_id,'workerId',b.staff_id,'contractId',v_contract,
 'workerPersonId',g.subject_person_id,'assignmentVersion',b.assignment_version,'employmentVersion',b.employment_version,
 'modeVersion',g.mode_version,'bindingVersion',b.version,'pin',v_pin);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

-- Do not rerun the current-event helper against historical authority. A
-- superseded/revoked former grant may be legitimate at publication time.
-- Verify the retained immutable protected issue and predecessor chronology.
create function private.attendance_v2_rule_historical_grant(p_grant bigint,p_binding bigint,p_operation text,p_actor uuid,p_person uuid,
 p_subject uuid,p_from date,p_until date,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
 select exists(select 1 from private.attendance_v2_privilege_events g
 join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id
 join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id
 join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
 join private.attendance_v2_privilege_events i on i.version=g.basis_version
 where g.version=p_grant and g.active and g.kind='grant' and g.relation='other' and c.action='issue' and d.action='issue' and c.protected_intake_required
 and (g.binding_version,g.operation,g.holder_actor_id,g.holder_person_id,g.subject_person_id)=(p_binding,p_operation,p_actor,p_person,p_subject)
 and (g.organization_id,g.employer_id,g.binding_version,g.operation,g.holder_actor_id,g.holder_staff_id,g.holder_person_id,
  g.holder_account_version,g.holder_authority_version,g.holder_incident_version,g.subject_person_id,g.scope_from,g.scope_until,g.valid_from,g.valid_until,g.mode_version,g.basis_version)
 is not distinct from(c.organization_id,c.employer_id,c.binding_version,c.operation,c.target_actor_id,c.target_staff_id,
  (c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,(c.target_pin->>'actorAuthorityVersion')::bigint,
  (c.target_pin->>'incidentVersion')::bigint,c.worker_person_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until,c.mode_version,c.issuer_version)
 and (d.organization_id,d.employer_id,d.binding_version,d.operation,d.relation,d.actor_id,d.actor_person_id,d.target_actor_id,d.target_staff_id,d.target_person_id,
  d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,d.target_record_id,d.independent_source_id,d.expires_at,d.reason)
 is not distinct from(g.organization_id,g.employer_id,g.binding_version,g.operation,g.relation,c.issuer_actor_id,g.issued_by_person_id,g.holder_actor_id,g.holder_staff_id,g.holder_person_id,
  g.holder_account_version,g.holder_authority_version,g.holder_incident_version,g.subject_person_id,g.record_id,c.evidence_id,c.expires_at,c.reason)
 and i.kind='responsible' and i.active and (i.organization_id,i.employer_id,i.version,i.holder_actor_id,i.holder_person_id)=(g.organization_id,g.employer_id,c.issuer_version,c.issuer_actor_id,g.issued_by_person_id)
 and (d.actor_staff_id,d.actor_account_version,d.actor_authority_version,d.actor_incident_version) is not distinct from
  (i.holder_staff_id,i.holder_account_version,i.holder_authority_version,i.holder_incident_version)
 and i.scope_from<=p_from and i.scope_until>=p_until
 and f.actor_id=c.reviewer_actor_id and c.recorded_at<=f.confirmed_at and f.confirmed_at<=g.recorded_at and g.recorded_at<c.expires_at
 and (c.reviewer_pin->'identity'->>'personId')::uuid not in(g.issued_by_person_id,g.holder_person_id,g.subject_person_id)
 and g.holder_person_id<>g.subject_person_id and g.issued_by_person_id<>g.subject_person_id
 and g.scope_from<=p_from and g.scope_until>=p_until and g.recorded_at<=p_at
 and (p_at at time zone 'Asia/Tokyo')::date>=g.valid_from and (p_at at time zone 'Asia/Tokyo')::date<g.valid_until
 and i.recorded_at<=p_at and (p_at at time zone 'Asia/Tokyo')::date>=i.valid_from and (p_at at time zone 'Asia/Tokyo')::date<i.valid_until
 and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version in(g.version,i.version) and n.recorded_at<=p_at)
 and private.attendance_v2_ordinary_custody_current(c,g.recorded_at))
$$;

create function private.attendance_v2_rule_history_version(s jsonb,p_version bigint,p_as_of timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_ordinary_rule_revisions%rowtype;o private.attendance_v2_ordinary_rule_offers%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype;v_current jsonb;v_origins jsonb;v_head boolean;v_selected boolean;
begin
 select * into strict r from private.attendance_v2_ordinary_rule_revisions q where q.version=p_version and q.confirmed_at<=p_as_of;
 select * into strict o from private.attendance_v2_ordinary_rule_offers q where q.offer_id=r.offer_id
 and (q.organization_id,q.employer_id,q.office_id,q.worker_id,q.employment_contract_id)=((s->>'organizationId')::uuid,(s->>'employerId')::uuid,
  (s->>'officeId')::uuid,(s->>'workerId')::uuid,(s->>'contractId')::uuid)
 and q.effective_from>=(s->>'from')::date and q.effective_until<=(s->>'until')::date;
 select * into strict b from private.attendance_v2_privilege_bindings q where q.version=o.binding_version
 and (q.organization_id,q.employer_id,q.office_id,q.staff_id,q.assignment_version,q.employment_version)=(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version);
 if not exists(select 1 from private.attendance_v2_worker_binding_case_applications x
  join private.attendance_v2_worker_binding_cases c on c.case_id=x.case_id join private.attendance_v2_worker_binding_case_confirmations f on f.case_id=c.case_id
  where x.binding_version=b.version and c.action='issue' and c.worker_person_id=(s->>'workerPersonId')::uuid
   and b.binding_kind='worker' and b.payroll_version is null and b.active
   and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.assignment_version,c.employment_version,c.binding_id,c.source_basis_id,c.valid_from,c.valid_until)
     =(b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.binding_id,b.scope_basis_id,b.valid_from,b.valid_until)
   and c.employment_contract_id=o.employment_contract_id and b.valid_from<=o.effective_from and b.valid_until>=o.effective_until
   and (r.confirmed_at at time zone 'Asia/Tokyo')::date>=b.valid_from and (r.confirmed_at at time zone 'Asia/Tokyo')::date<b.valid_until
   and c.recorded_at<=f.confirmed_at and f.confirmed_at<=x.recorded_at and x.recorded_at<=o.recorded_at and x.recorded_at<c.expires_at
   and (x.actor_id,f.actor_id)=(c.issuer_actor_id,c.reviewer_actor_id)
   and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
   and not exists(select 1 from private.attendance_v2_privilege_bindings n left join private.attendance_v2_worker_binding_case_applications a on a.binding_version=n.version
     where n.replaces_version=b.version and (a.recorded_at is null or a.recorded_at<=r.confirmed_at)))
 or not exists(select 1 from private.attendance_v2_ordinary_rule_proposals p where p.offer_id=o.offer_id
   and (p.actor_id,p.person_id)=(o.proposer_actor,o.proposer_person) and p.recorded_at between o.recorded_at and r.confirmed_at
   and private.attendance_v2_rule_historical_grant(o.proposer_grant,o.binding_version,'attendance-rule-propose',o.proposer_actor,o.proposer_person,
     (s->>'workerPersonId')::uuid,o.effective_from,o.effective_until,p.recorded_at))
 or (r.confirmed_by,r.confirmed_person,r.previous_version) is distinct from(o.confirmer_actor,o.confirmer_person,o.previous_version)
 or not private.attendance_v2_rule_historical_grant(o.proposer_grant,o.binding_version,'attendance-rule-propose',o.proposer_actor,o.proposer_person,
     (s->>'workerPersonId')::uuid,o.effective_from,o.effective_until,r.confirmed_at)
 or not private.attendance_v2_rule_historical_grant(o.confirmer_grant,o.binding_version,'attendance-rule-confirm',o.confirmer_actor,o.confirmer_person,
     (s->>'workerPersonId')::uuid,o.effective_from,o.effective_until,r.confirmed_at)
 or r.confirmed_at>=o.expires_at or r.confirmed_at<o.recorded_at or o.proposer_person=o.confirmer_person
 or exists(select 1 from private.attendance_v2_ordinary_rule_withdrawals w where w.offer_id=o.offer_id)
 or not exists(select 1 from private.attendance_v2_ordinary_rule_evidence_keys k where (k.offer_id,k.evidence_id,k.purpose)=(o.offer_id,o.source_basis_id,'basis'))
 or not exists(select 1 from private.attendance_v2_ordinary_rule_evidence_keys k where (k.offer_id,k.evidence_id,k.purpose)=(o.offer_id,o.document_ref,'document'))
 or private.resolve_attendance_v2_ordinary_rule_items(o.items,o.employer_id,o.worker_id,o.effective_from,o.effective_until) is distinct from o.resolved
 then return null;end if;
 if r.previous_version is not null and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions old
  join private.attendance_v2_ordinary_rule_offers a on a.offer_id=old.offer_id where old.version=r.previous_version and old.confirmed_at<=r.confirmed_at
  and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.employment_contract_id,a.effective_from,a.effective_until)=
   (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.employment_contract_id,o.effective_from,o.effective_until)) then return null;end if;
 v_head:=not exists(select 1 from private.attendance_v2_ordinary_rule_revisions q where q.previous_version=r.version);
 v_selected:=not exists(select 1 from private.attendance_v2_ordinary_rule_revisions q where q.previous_version=r.version and q.confirmed_at<=p_as_of);
 if v_head then v_current:=private.resolve_attendance_v2_ordinary_rule_version(o.organization_id,o.employer_id,o.office_id,o.worker_id,
   (s->>'assignmentVersion')::bigint,(s->>'employmentVersion')::bigint,o.effective_from,o.effective_until,(s->>'modeVersion')::bigint,r.version);end if;
 -- Return winning layers and their effective intervals, never raw protected
 -- source, document, actor IDs, or unselected candidate values.
 select jsonb_object_agg(k.key,(select jsonb_agg(jsonb_build_object('layer',c.v->'layer','rank',c.v->'rank',
   'from',c.v->'from','until',c.v->'until') order by c.i) from jsonb_array_elements(k.value) with ordinality c(v,i)))
 into v_origins from jsonb_each(o.resolved->'origins') k;
 return jsonb_build_object('version',r.version,'previousVersion',r.previous_version,'publishedHead',v_head,
  'selectedAtAsOf',v_selected,'current',coalesce(v_current->>'status'='resolved',false),
  'effectiveFrom',o.effective_from,'effectiveUntil',o.effective_until,'confirmedAt',to_char(r.confirmed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'summary',o.resolved->'summary','special44Applicable',o.resolved->'special44Applicable','origins',v_origins);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function public.list_attendance_v2_rule_history_scopes(p_organization_id uuid,p_after_grant bigint default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=clock_timestamp();v_ids bigint[];v_id bigint;v_card jsonb;v_cursor jsonb;v_rows jsonb:='[]'::jsonb;
 v_saved jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;v_witness jsonb;v_count int:=0;v_x jsonb;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
 or current_setting('transaction_isolation')<>'read committed' or not private.attendance_v2_privilege_session_at(t)
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(auth.uid(),p_organization_id) and p.deleted_at is null)
 then return null;end if;
 if p_after_grant is not null and not exists(select 1 from private.attendance_v2_privilege_events g where
   (g.version,g.organization_id,g.holder_actor_id,g.operation,g.relation)=(p_after_grant,p_organization_id,auth.uid(),'attendance-rule-read','other')
   and private.attendance_v2_ordinary_grant_provenance(g.version,t)) then return null;end if;
 select coalesce(array_agg(q.version order by q.version),'{}'::bigint[]) into v_ids from (
  select g.version from private.attendance_v2_privilege_events g where (g.organization_id,g.holder_actor_id,g.operation,g.relation)=
   (p_organization_id,auth.uid(),'attendance-rule-read','other') and (p_after_grant is null or g.version>p_after_grant)
  and private.attendance_v2_ordinary_grant_provenance(g.version,t) order by g.version limit 121) q;
 if cardinality(v_ids)>120 then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in(
  select g.employer_id from private.attendance_v2_privilege_events g where g.version=any(v_ids) or g.version=p_after_grant)
 order by e.employer_id for share;
 if p_after_grant is not null then
  v_cursor:=private.attendance_v2_rule_history_scope(p_organization_id,p_after_grant);if v_cursor is null then return null;end if;
 end if;
 foreach v_id in array v_ids loop
  v_card:=private.attendance_v2_rule_history_scope(p_organization_id,v_id);
  if v_card is null then continue;end if;
  if v_count=20 then v_witness:=v_card;exit;end if;
  v_count:=v_count+1;v_saved:=v_saved||jsonb_build_array(v_card);
  v_rows:=v_rows||jsonb_build_array(v_card-array['organizationId','employerId','officeId','workerId','contractId','workerPersonId','assignmentVersion','employmentVersion','modeVersion','bindingVersion','pin']);
 end loop;
 for v_x in select value from jsonb_array_elements(v_saved) loop
  if private.attendance_v2_rule_history_scope(p_organization_id,(v_x->>'grantVersion')::bigint) is distinct from v_x then return null;end if;
 end loop;
 if p_after_grant is not null and private.attendance_v2_rule_history_scope(p_organization_id,p_after_grant) is distinct from v_cursor then return null;end if;
 if v_witness is not null then
  if private.attendance_v2_rule_history_scope(p_organization_id,(v_witness->>'grantVersion')::bigint) is distinct from v_witness then return null;end if;
  v_next:=v_rows->19->'grantVersion';
 end if;
 if p_after_grant is null and v_count=0 then return null;end if;
 if not private.attendance_v2_privilege_session_at(clock_timestamp()) then return null;end if;
 return jsonb_build_object('status','ready','scopes',v_rows,'next',v_next);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function public.list_attendance_v2_rule_history(p_organization_id uuid,p_grant_version bigint,p_from date,p_until date,
 p_as_of timestamptz default null,p_after_version bigint default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb;t timestamptz:=clock_timestamp();v_at timestamptz;
 v_cursor jsonb;v_card jsonb;v_rows jsonb:='[]'::jsonb;v_saved jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;v_witness jsonb;
 v_x jsonb;v_ids bigint[];v_id bigint;v_count int:=0;v_heads bigint;v_head bigint;v_state text:='held';v_read jsonb;
begin
 s:=private.attendance_v2_rule_history_scope(p_organization_id,p_grant_version);
 if s is null or p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until) or p_from>=p_until
 or p_from<(s->>'from')::date or p_until>(s->>'until')::date
 or (p_as_of is not null and (not isfinite(p_as_of) or p_as_of>t)) then return null;end if;
 v_at:=coalesce(p_as_of,t);
 if p_after_version is not null then
  v_cursor:=private.attendance_v2_rule_history_version(s,p_after_version,v_at);
  if v_cursor is null or (v_cursor->>'effectiveFrom')::date>=p_until or (v_cursor->>'effectiveUntil')::date<=p_from then return null;end if;
 end if;
 select count(*),min(r.version) into v_heads,v_head from private.attendance_v2_ordinary_rule_revisions r
 join private.attendance_v2_ordinary_rule_offers o on o.offer_id=r.offer_id
 where (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.employment_contract_id)=((s->>'organizationId')::uuid,(s->>'employerId')::uuid,
  (s->>'officeId')::uuid,(s->>'workerId')::uuid,(s->>'contractId')::uuid)
 and r.confirmed_at<=v_at and o.effective_from<p_until and o.effective_until>p_from
 and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions n where n.previous_version=r.version and n.confirmed_at<=v_at);
 if v_heads=0 then v_state:='unconfigured';
 elsif v_heads=1 then
  v_read:=private.attendance_v2_rule_history_version(s,v_head,v_at);
  if v_read is not null and (v_read->>'effectiveFrom')::date<=p_from and (v_read->>'effectiveUntil')::date>=p_until
   and (p_as_of is not null or coalesce((v_read->>'current')::boolean,false)) then v_state:='applied';end if;
 end if;
 select coalesce(array_agg(q.version order by q.version desc),'{}'::bigint[]) into v_ids from (
  select r.version from private.attendance_v2_ordinary_rule_revisions r join private.attendance_v2_ordinary_rule_offers o on o.offer_id=r.offer_id
  where (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.employment_contract_id)=((s->>'organizationId')::uuid,(s->>'employerId')::uuid,
    (s->>'officeId')::uuid,(s->>'workerId')::uuid,(s->>'contractId')::uuid)
  and o.effective_from>=(s->>'from')::date and o.effective_until<=(s->>'until')::date
  and o.effective_from<p_until and o.effective_until>p_from and r.confirmed_at<=v_at
  and (p_after_version is null or r.version<p_after_version) order by r.version desc limit 121) q;
 if cardinality(v_ids)>120 then return null;end if;
 foreach v_id in array v_ids loop
  v_card:=private.attendance_v2_rule_history_version(s,v_id,v_at);if v_card is null then return null;end if;
  if v_count=20 then v_witness:=v_card;exit;end if;
  v_count:=v_count+1;v_saved:=v_saved||jsonb_build_array(v_card);
  v_rows:=v_rows||jsonb_build_array(v_card-array['summary','origins','special44Applicable']);
 end loop;
 for v_x in select value from jsonb_array_elements(v_saved) loop
  if private.attendance_v2_rule_history_version(s,(v_x->>'version')::bigint,v_at) is distinct from v_x then return null;end if;
 end loop;
 if p_after_version is not null and private.attendance_v2_rule_history_version(s,p_after_version,v_at) is distinct from v_cursor then return null;end if;
 if v_witness is not null then
  if private.attendance_v2_rule_history_version(s,(v_witness->>'version')::bigint,v_at) is distinct from v_witness then return null;end if;
  v_next:=v_rows->19->'version';
 end if;
 if private.attendance_v2_rule_history_scope(p_organization_id,p_grant_version) is distinct from s then return null;end if;
 return jsonb_build_object('status','ready','state',v_state,'versions',v_rows,'next',v_next,'expiresAt',s->'expiresAt',
 'workerLabel',s->'workerLabel','officeLabel',s->'officeLabel','scopeFrom',s->'from','scopeUntil',s->'until',
 'asOf',case when p_as_of is null then null else to_char(p_as_of at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_rule_history_version(p_organization_id uuid,p_grant_version bigint,p_rule_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb;v jsonb;t timestamptz:=clock_timestamp();
begin
 s:=private.attendance_v2_rule_history_scope(p_organization_id,p_grant_version);if s is null then return null;end if;
 v:=private.attendance_v2_rule_history_version(s,p_rule_version,t);if v is null then return null;end if;
 if private.attendance_v2_rule_history_version(s,p_rule_version,t) is distinct from v
 or private.attendance_v2_rule_history_scope(p_organization_id,p_grant_version) is distinct from s then return null;end if;
 return v||jsonb_build_object('expiresAt',s->'expiresAt','workerLabel',s->'workerLabel','officeLabel',s->'officeLabel');
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_rule_history_scope(uuid,bigint),
 private.attendance_v2_rule_historical_grant(bigint,bigint,text,uuid,uuid,uuid,date,date,timestamptz),
 private.attendance_v2_rule_history_version(jsonb,bigint,timestamptz),
 public.list_attendance_v2_rule_history_scopes(uuid,bigint),public.list_attendance_v2_rule_history(uuid,bigint,date,date,timestamptz,bigint),
 public.read_attendance_v2_rule_history_version(uuid,bigint,bigint) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_rule_history_scopes(uuid,bigint),
 public.list_attendance_v2_rule_history(uuid,bigint,date,date,timestamptz,bigint),public.read_attendance_v2_rule_history_version(uuid,bigint,bigint) to authenticated;
