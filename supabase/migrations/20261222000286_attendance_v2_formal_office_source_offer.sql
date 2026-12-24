-- #284: protected custody offers a specific already checked office-source
-- choice. The current configure grantee starts it; #211 independent approval
-- and apply remain the only setting publisher. No policy/amount/MCP inference.
create table private.attendance_v2_office_source_offers (
 offer_id uuid primary key default pg_catalog.gen_random_uuid(),
 approval_basis_id uuid not null unique,
 fingerprint text not null unique check(fingerprint~'^[a-f0-9]{64}$'),
 proposal private.attendance_v2_office_source_decisions not null,
 check ((proposal).approval_basis_id=approval_basis_id)
);
create table private.attendance_v2_office_source_offer_starts (
 offer_id uuid primary key references private.attendance_v2_office_source_offers(offer_id),
 decision_id uuid not null unique references private.attendance_v2_office_source_decisions(decision_id),
 actor_id uuid not null, recorded_at timestamptz not null
);
create table private.attendance_v2_office_source_offer_withdrawals (
 offer_id uuid primary key references private.attendance_v2_office_source_offers(offer_id),
 basis_id uuid not null unique, recorded_at timestamptz not null
);
do $$
declare t text;
begin
 foreach t in array array['attendance_v2_office_source_offers','attendance_v2_office_source_offer_starts','attendance_v2_office_source_offer_withdrawals'] loop
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger %I before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t||'_immutable',t);
 end loop;
end $$;

-- A protected independent basis cannot be repurposed across new and old
-- intake. Serialize the reference (not a tenant-derived role or approval).
create function private.attendance_v2_office_source_offer_lock_basis(p_basis uuid)
returns void language sql volatile security invoker set search_path='' as $$
 select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_basis::text,8262806))
$$;
create function private.attendance_v2_office_source_offer_basis_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform private.attendance_v2_office_source_offer_lock_basis(new.approval_basis_id);
 if exists(select 1 from private.attendance_v2_office_source_offer_withdrawals w where w.basis_id=new.approval_basis_id)
 then raise check_violation;end if;
 return new;
end $$;
create trigger attendance_v2_office_source_offer_basis_before_insert
 before insert on private.attendance_v2_office_source_decisions
 for each row execute function private.attendance_v2_office_source_offer_basis_guard();

-- The offer's opaque draft row is never a decision. Only the same pinned
-- semantics, after ordinary #211 native validation, can be started by its
-- current actor. Existing legacy decisions retain their historical path.
create function private.attendance_v2_office_source_offer_matches(
 p private.attendance_v2_office_source_decisions,d private.attendance_v2_office_source_decisions)
returns boolean language sql immutable security invoker set search_path='' as $$
 select (p.organization_id,p.employer_id,p.office_id,p.binding_version,p.grant_version,p.mode_version,p.action_actor_id,p.office_label,
  p.approver_version,p.approver_actor_id,p.approver_person_id,p.approval_basis_id,p.rule_revision_id,p.source_selection,p.effective_from,p.effective_until,
  p.expected_head,p.supersedes_revision,p.evidence_checked_at,p.expires_at)
 is not distinct from
 (d.organization_id,d.employer_id,d.office_id,d.binding_version,d.grant_version,d.mode_version,d.action_actor_id,d.office_label,
  d.approver_version,d.approver_actor_id,d.approver_person_id,d.approval_basis_id,d.rule_revision_id,d.source_selection,d.effective_from,d.effective_until,
  d.expected_head,d.supersedes_revision,d.evidence_checked_at,d.expires_at)
 and d.recorded_at>=p.recorded_at and d.recorded_at<p.expires_at
$$;
create function private.attendance_v2_office_source_offer_link_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare o private.attendance_v2_office_source_offers%rowtype;
begin
 select * into o from private.attendance_v2_office_source_offers w where w.approval_basis_id=new.approval_basis_id;
 if not found then return new;end if;
 if not private.attendance_v2_office_source_offer_matches(o.proposal,new)
   or exists(select 1 from private.attendance_v2_office_source_offer_withdrawals w where w.offer_id=o.offer_id)
   or not exists(select 1 from private.attendance_v2_office_source_offer_starts s where
     (s.offer_id,s.decision_id,s.actor_id)=(o.offer_id,new.decision_id,new.action_actor_id)
     and s.recorded_at>=new.recorded_at and s.recorded_at<new.expires_at)
 then raise check_violation;end if;
 return new;
end $$;
create constraint trigger attendance_v2_office_source_offer_link_at_commit
 after insert on private.attendance_v2_office_source_decisions
 deferrable initially deferred for each row execute function private.attendance_v2_office_source_offer_link_guard();

-- Same preconditions as existing #211 private recorder. Existing recorder
-- itself still checks all again at actual start. Protected input must be
-- independently checked by a human; no UUID or hash verifies authenticity.
create function private.attendance_v2_office_source_offer_valid(d private.attendance_v2_office_source_decisions,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;a private.attendance_v2_privilege_events%rowtype;v_scope jsonb;
begin
 if not exists(select 1 from private.attendance_v2_office_controls m where
  (m.organization_id,m.mode,m.state_version)=(d.organization_id,'formal',d.mode_version)) then return false;end if;
 v_scope:=private.attendance_v2_office_source_scope(d.organization_id,d.employer_id,d.effective_from,d.effective_until);
 if v_scope is null or (v_scope->>'officeId',v_scope->>'bindingVersion') is distinct from (d.office_id::text,d.binding_version::text) then return false;end if;
 g:=private.attendance_v2_privilege_current_event(d.grant_version,p_at);
 a:=private.attendance_v2_privilege_current_event(d.approver_version,p_at);
 return coalesce(g.version is not null and a.version is not null
   and (g.holder_actor_id,a.holder_actor_id,a.holder_person_id)=(d.action_actor_id,d.approver_actor_id,d.approver_person_id)
   and private.attendance_v2_ordinary_office_label(d.organization_id,d.employer_id,d.office_id,d.approver_version)=d.office_label
   and private.attendance_v2_office_source_independent_basis_at(d,g,p_at)
   and private.attendance_v2_office_source_accepts_change(d,p_at),false);
end $$;

create function private.admit_attendance_v2_office_source_offer(
 p_org uuid,p_office uuid,p_employer uuid,p_binding bigint,p_grant bigint,p_mode bigint,p_approver bigint,
 p_approval_basis uuid,p_rule_revision uuid,p_fingerprint text,p_evidence_checked_at timestamptz,p_expires_at timestamptz,
 p_office_label text,p_source_selection text,p_from date,p_until date,p_expected_head bigint,p_supersedes_revision bigint
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_office_source_decisions%rowtype;g private.attendance_v2_privilege_events%rowtype;
 a private.attendance_v2_privilege_events%rowtype;t timestamptz;v_out uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_org is null or p_employer is null
  or p_office is null or p_binding is null or p_grant is null or p_mode is null or p_approver is null or p_approval_basis is null
  or p_rule_revision is null or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
  or p_evidence_checked_at is null or not pg_catalog.isfinite(p_evidence_checked_at)
  or p_expires_at is null or not pg_catalog.isfinite(p_expires_at)
  or p_office_label is null or p_office_label<>pg_catalog.btrim(p_office_label) or length(p_office_label) not between 1 and 120
  or p_office_label~'[[:cntrl:]]' or p_source_selection is null or p_source_selection not in ('clock','care_records','manual')
  or p_from is null or p_until is null or not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until
  or (p_expected_head is not null and p_expected_head not between 1 and 9007199254740991)
  or (p_supersedes_revision is not null and p_supersedes_revision not between 1 and 9007199254740991)
 then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.mode,m.state_version)=(p_org,'formal',p_mode) for share;
 if not found then return null;end if;
 perform private.attendance_v2_office_source_offer_lock_basis(p_approval_basis);
 t:=pg_catalog.clock_timestamp();
 if p_evidence_checked_at>t or p_expires_at<=t or p_expires_at>least(t+interval '30 minutes',
   (((t at time zone 'Asia/Tokyo')::date+1)::timestamp at time zone 'Asia/Tokyo'))
  or exists(select 1 from private.attendance_v2_office_source_decisions q where q.approval_basis_id=p_approval_basis)
  or exists(select 1 from private.attendance_v2_office_source_offer_withdrawals q where q.basis_id=p_approval_basis)
  or exists(select 1 from private.attendance_v2_office_source_offers q where
   ((q.proposal).organization_id,(q.proposal).employer_id,(q.proposal).office_id)=(p_org,p_employer,p_office)
    and (q.proposal).expires_at>t and not exists(select 1 from private.attendance_v2_office_source_offer_withdrawals w where w.offer_id=q.offer_id)
    and not exists(select 1 from private.attendance_v2_office_source_offer_starts w where w.offer_id=q.offer_id))
 then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,t);a:=private.attendance_v2_privilege_current_event(p_approver,t);
 d:=row(pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),p_org,p_employer,p_office,p_binding,p_grant,p_mode,
   g.holder_actor_id,p_office_label,p_approver,a.holder_actor_id,a.holder_person_id,p_approval_basis,p_rule_revision,p_source_selection,
   p_from,p_until,p_expected_head,p_supersedes_revision,p_evidence_checked_at,t,p_expires_at)::private.attendance_v2_office_source_decisions;
 if not private.attendance_v2_office_source_offer_valid(d,t) then return null;end if;
 insert into private.attendance_v2_office_source_offers(approval_basis_id,fingerprint,proposal) values(p_approval_basis,p_fingerprint,d) returning offer_id into v_out;
 if not private.attendance_v2_office_source_offer_valid(d,pg_catalog.clock_timestamp()) then raise check_violation;end if;
 return v_out;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_office_source_offer(p_org uuid,p_offer uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_office_source_offers%rowtype;
begin
 if p_basis is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return false;end if;
 select * into o from private.attendance_v2_office_source_offers q where q.offer_id=p_offer and (q.proposal).organization_id=p_org;
 if not found or p_basis=o.approval_basis_id then return false;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=(o.proposal).employer_id for no key update;
 if not found then return false;end if;
 perform private.attendance_v2_office_source_offer_lock_basis(p_basis);
 if exists(select 1 from private.attendance_v2_office_source_offer_starts x where x.offer_id=p_offer)
  or exists(select 1 from private.attendance_v2_office_source_decisions x where x.approval_basis_id=p_basis)
  or exists(select 1 from private.attendance_v2_office_source_offers x where x.approval_basis_id=p_basis)
 then return false;end if;
 insert into private.attendance_v2_office_source_offer_withdrawals values(p_offer,p_basis,pg_catalog.clock_timestamp());
 return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

create function private.attendance_v2_office_source_offer_state(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_office_source_offers%rowtype;d private.attendance_v2_office_source_decisions%rowtype;t timestamptz;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null;end if;
 select * into o from private.attendance_v2_office_source_offers w where w.offer_id=p_offer and
   ((w.proposal).organization_id,(w.proposal).action_actor_id)=(p_org,auth.uid());
 if not found then return null;end if;d:=o.proposal;
 if p_write then perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
 else perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for share;end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.mode,m.state_version)=(p_org,'formal',d.mode_version) for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles q where q.id=auth.uid() and q.last_organization_id=p_org and q.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in (d.action_actor_id,d.approver_actor_id)
   order by m.user_id for share;
 perform 1 from auth.users u where u.id in (d.action_actor_id,d.approver_actor_id) order by u.id for share;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_privilege_session_at(t) or exists(select 1 from private.attendance_v2_office_source_offer_withdrawals w where w.offer_id=p_offer)
  or exists(select 1 from private.attendance_v2_office_source_offer_starts s where s.offer_id=p_offer)
  or exists(select 1 from private.attendance_v2_office_source_decisions x where x.approval_basis_id=o.approval_basis_id)
  or not private.attendance_v2_office_source_offer_valid(d,t) then return null;end if;
 return pg_catalog.jsonb_build_object('id',p_offer,'stage','start','officeLabel',d.office_label,'source',d.source_selection,
    'from',d.effective_from,'until',d.effective_until,'expiresAt',d.expires_at);
end $$;

create function public.start_attendance_v2_office_source_offer(p_organization_id uuid,p_offer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_office_source_offers%rowtype;d private.attendance_v2_office_source_decisions%rowtype;
 v_decision uuid;v_actual private.attendance_v2_office_source_decisions%rowtype;t timestamptz;
begin
 if private.attendance_v2_office_source_offer_state(p_organization_id,p_offer_id,true) is null then return '{"status":"held"}'::jsonb;end if;
 select * into strict o from private.attendance_v2_office_source_offers w where w.offer_id=p_offer_id;d:=o.proposal;
 v_decision:=private.record_attendance_v2_office_source_decision(d.organization_id,d.office_id,d.employer_id,d.binding_version,
  d.grant_version,d.mode_version,d.approver_version,d.approval_basis_id,d.rule_revision_id,d.evidence_checked_at,d.expires_at,
  d.office_label,d.source_selection,d.effective_from,d.effective_until,d.expected_head,d.supersedes_revision);
 if v_decision is null then return '{"status":"held"}'::jsonb;end if;
 select * into strict v_actual from private.attendance_v2_office_source_decisions q where q.decision_id=v_decision;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_office_source_offer_matches(d,v_actual) or not private.attendance_v2_privilege_session_at(t)
   or not private.attendance_v2_office_source_offer_valid(d,t) then raise check_violation;end if;
 insert into private.attendance_v2_office_source_offer_starts values(p_offer_id,v_decision,auth.uid(),t);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.office_source.offer_started','attendance_v2_office_source_offer',
 p_offer_id::text,auth.jwt()->>'session_id',p_offer_id::text,'success');
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_privilege_session_at(t) or not private.attendance_v2_office_source_offer_valid(d,t) then raise check_violation;end if;
 return '{"status":"started"}'::jsonb;
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;

create function private.attendance_v2_office_source_task_card(p_org uuid,p_id uuid,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_state jsonb;d jsonb;
begin
 if p_stage='start' then return private.attendance_v2_office_source_offer_state(p_org,p_id,false);end if;
 if p_stage not in ('approve','apply') then return null;end if;
 v_state:=private.attendance_v2_office_source_decision_state(p_org,p_id);d:=v_state->'review';
 if v_state->>'status' is distinct from 'ready' or d->>'stage' is distinct from p_stage
  or d->>'decisionId' is distinct from p_id::text then return null;end if;
 return pg_catalog.jsonb_build_object('id',p_id,'stage',p_stage,'officeLabel',d->'officeLabel','source',d->'sourceSelection',
  'from',d->'from','until',d->'until','expiresAt',d->'reviewExpiresAt');
end $$;

-- Prefilter actor/stage/expiry/withdrawal before locking any other employer.
-- A cursor is the last admitted card, not evidence or arbitrary row access.
create function public.list_attendance_v2_office_source_tasks(p_organization_id uuid,p_after_id uuid default null,p_after_stage text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_at timestamptz;v_day date;v_actor uuid:=auth.uid();v_after_expiry timestamptz;v_after_employer uuid;
 v_candidates jsonb;v_row jsonb;v_cursor jsonb;v_card jsonb;v_witness jsonb;v_tasks jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;v_more boolean:=false;
begin
 if p_organization_id is null or v_actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' or (p_after_id is null)<>(p_after_stage is null)
  or (p_after_stage is not null and p_after_stage not in ('start','approve','apply')) then return null;end if;
 v_at:=pg_catalog.clock_timestamp();v_day:=(v_at at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return null;end if;
 if p_after_id is not null then
  if p_after_stage='start' then
   select (o.proposal).expires_at,(o.proposal).employer_id into v_after_expiry,v_after_employer
   from private.attendance_v2_office_source_offers o where o.offer_id=p_after_id and
    ((o.proposal).organization_id,(o.proposal).action_actor_id)=(p_organization_id,v_actor)
    and (o.proposal).expires_at>v_at
    and not exists(select 1 from private.attendance_v2_office_source_offer_starts s where s.offer_id=o.offer_id)
    and not exists(select 1 from private.attendance_v2_office_source_offer_withdrawals w where w.offer_id=o.offer_id);
  else
   select d.expires_at,d.employer_id into v_after_expiry,v_after_employer
   from private.attendance_v2_office_source_decisions d where (d.organization_id,d.decision_id)=(p_organization_id,p_after_id)
    and d.expires_at>v_at and not exists(select 1 from private.attendance_v2_office_source_revisions r where r.decision_id=d.decision_id)
    and not exists(select 1 from private.attendance_v2_office_source_withdrawals w where w.decision_id=d.decision_id)
    and ((p_after_stage='approve' and d.approver_actor_id=v_actor and not exists(
      select 1 from private.attendance_v2_office_source_confirmations c where c.decision_id=d.decision_id))
      or (p_after_stage='apply' and d.action_actor_id=v_actor and exists(
      select 1 from private.attendance_v2_office_source_confirmations c where c.decision_id=d.decision_id and c.approver_actor_id=d.approver_actor_id)));
  end if;
  if v_after_expiry is null or v_after_employer is null then return null;end if;
 end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.expires,q.stage,q.id),'[]') into v_candidates
 from (
  select x.* from (
   select o.offer_id id,'start'::text stage,(o.proposal).employer_id employer,(o.proposal).expires_at expires
   from private.attendance_v2_office_source_offers o where ((o.proposal).organization_id,(o.proposal).action_actor_id)=(p_organization_id,v_actor)
    and (o.proposal).expires_at>v_at
    and not exists(select 1 from private.attendance_v2_office_source_offer_starts s where s.offer_id=o.offer_id)
    and not exists(select 1 from private.attendance_v2_office_source_offer_withdrawals w where w.offer_id=o.offer_id)
   union all
   select d.decision_id,case when d.approver_actor_id=v_actor then 'approve' else 'apply' end,d.employer_id,d.expires_at
   from private.attendance_v2_office_source_decisions d where d.organization_id=p_organization_id and d.expires_at>v_at
    and not exists(select 1 from private.attendance_v2_office_source_revisions r where r.decision_id=d.decision_id)
    and not exists(select 1 from private.attendance_v2_office_source_withdrawals w where w.decision_id=d.decision_id)
    and ((d.approver_actor_id=v_actor and not exists(select 1 from private.attendance_v2_office_source_confirmations c where c.decision_id=d.decision_id))
      or (d.action_actor_id=v_actor and exists(select 1 from private.attendance_v2_office_source_confirmations c where c.decision_id=d.decision_id and c.approver_actor_id=d.approver_actor_id)))
  ) x where p_after_id is null or (x.expires,x.stage,x.id)>(v_after_expiry,p_after_stage,p_after_id)
  order by x.expires,x.stage,x.id limit 121
 ) q;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_after_employer or e.employer_id in
  (select (x->>'employer')::uuid from pg_catalog.jsonb_array_elements(v_candidates) x)
  order by e.employer_id for share;
 if p_after_id is not null then
  v_cursor:=private.attendance_v2_office_source_task_card(p_organization_id,p_after_id,p_after_stage);
  if v_cursor is null then return null;end if;
 end if;
 for v_row in select x from pg_catalog.jsonb_array_elements(v_candidates) x loop
  v_card:=private.attendance_v2_office_source_task_card(p_organization_id,(v_row->>'id')::uuid,v_row->>'stage');
  if v_card is null then continue;end if;
  if pg_catalog.jsonb_array_length(v_tasks)=20 then v_more:=true;v_witness:=v_card;exit;end if;
  v_tasks:=v_tasks||pg_catalog.jsonb_build_array(v_card);
 end loop;
 if not v_more and pg_catalog.jsonb_array_length(v_candidates)=121 then return null;end if;
 if v_more then
  v_card:=v_tasks->19;v_next:=pg_catalog.jsonb_build_object('id',v_card->>'id','stage',v_card->>'stage');
  if private.attendance_v2_office_source_task_card(p_organization_id,(v_witness->>'id')::uuid,v_witness->>'stage') is distinct from v_witness
  then return null;end if;
 end if;
 for v_card in select x from pg_catalog.jsonb_array_elements(v_tasks) x loop
  if private.attendance_v2_office_source_task_card(p_organization_id,(v_card->>'id')::uuid,v_card->>'stage') is distinct from v_card
  then return null;end if;
 end loop;
 if p_after_id is not null and private.attendance_v2_office_source_task_card(p_organization_id,p_after_id,p_after_stage) is distinct from v_cursor then return null;end if;
 v_at:=pg_catalog.clock_timestamp();
 if (v_at at time zone 'Asia/Tokyo')::date<>v_day or not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or exists(select 1 from pg_catalog.jsonb_array_elements(v_tasks) x where (x->>'expiresAt')::timestamptz<=v_at)
  or (p_after_id is not null and v_after_expiry<=v_at) or (v_more and (v_witness->>'expiresAt')::timestamptz<=v_at)
 then return null;end if;
 if v_tasks='[]' and p_after_id is null then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',v_tasks,'next',v_next);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_office_source_offer_lock_basis(uuid),
 private.attendance_v2_office_source_offer_basis_guard(),private.attendance_v2_office_source_offer_matches(private.attendance_v2_office_source_decisions,private.attendance_v2_office_source_decisions),
 private.attendance_v2_office_source_offer_link_guard(),
 private.attendance_v2_office_source_offer_valid(private.attendance_v2_office_source_decisions,timestamptz),
 private.admit_attendance_v2_office_source_offer(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,text,timestamptz,timestamptz,text,text,date,date,bigint,bigint),
 private.withdraw_attendance_v2_office_source_offer(uuid,uuid,uuid),private.attendance_v2_office_source_offer_state(uuid,uuid,boolean),
 private.attendance_v2_office_source_task_card(uuid,uuid,text),public.start_attendance_v2_office_source_offer(uuid,uuid),
 public.list_attendance_v2_office_source_tasks(uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.start_attendance_v2_office_source_offer(uuid,uuid),
 public.list_attendance_v2_office_source_tasks(uuid,uuid,text) to authenticated;
