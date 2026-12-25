-- #510: tracked, sealed offers for the ordinary approval workflow.
-- Existing cases retain their original at-most-thirty-minute lifetime. New
-- cases cannot be reviewed/applied without a successfully redeemed offer.
alter table private.attendance_v2_ordinary_approval_cases
  add column protected_intake_required boolean not null default false;
alter table private.attendance_v2_ordinary_approval_cases
  alter column protected_intake_required set default true;

create table private.attendance_v2_ordinary_offers (
  offer_id uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  office_id uuid not null,
  issuer_version bigint not null,
  issuer_actor_id uuid not null,
  reviewer_pin jsonb not null,
  mode_version bigint not null,
  binding_version bigint not null,
  operation text not null check (operation in ('attendance-view-detail','attendance-approve','attendance-finalize',
    'ordinary-one-stage','attendance-view-own','attendance-request-own-correction','attendance-reopen')),
  action text not null check(action in ('issue','revoke-grant')),
  prior_version bigint,
  target_actor_id uuid,
  target_staff_id uuid,
  scope_from date not null,
  scope_until date not null,
  valid_from date not null,
  valid_until date not null,
  evidence_id uuid not null unique,
  independent_basis_id uuid not null unique,
  document_reference text not null unique
    check (document_reference=btrim(document_reference)
      and char_length(document_reference) between 1 and 240 and document_reference !~ '[[:cntrl:]]'),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  reason text not null check (reason=btrim(reason) and char_length(reason) between 1 and 500 and reason !~ '[[:cntrl:]]'),
  admitted_at timestamptz not null,
  expires_at timestamptz not null,
  check (evidence_id<>independent_basis_id and admitted_at<expires_at),
  check (isfinite(scope_from) and isfinite(scope_until) and isfinite(valid_from) and isfinite(valid_until)
    and scope_from<scope_until and valid_from<valid_until),
  check ((action='revoke-grant')=(prior_version is not null)),
  check (case when operation='ordinary-one-stage' then action='issue' and target_actor_id is null and target_staff_id is null
    else target_actor_id is not null and target_staff_id is not null end)
);
create table private.attendance_v2_ordinary_offer_starts (
  offer_id uuid primary key references private.attendance_v2_ordinary_offers(offer_id),
  case_id uuid not null unique references private.attendance_v2_ordinary_approval_cases(case_id),
  started_at timestamptz not null
);
create table private.attendance_v2_ordinary_offer_withdrawals (
  offer_id uuid primary key references private.attendance_v2_ordinary_offers(offer_id),
  withdrawal_basis_id uuid not null unique,
  withdrawn_at timestamptz not null
);
alter table private.attendance_v2_ordinary_offers enable row level security;
alter table private.attendance_v2_ordinary_offers force row level security;
alter table private.attendance_v2_ordinary_offer_starts enable row level security;
alter table private.attendance_v2_ordinary_offer_starts force row level security;
alter table private.attendance_v2_ordinary_offer_withdrawals enable row level security;
alter table private.attendance_v2_ordinary_offer_withdrawals force row level security;
revoke all on private.attendance_v2_ordinary_offers,private.attendance_v2_ordinary_offer_starts,
  private.attendance_v2_ordinary_offer_withdrawals from public,anon,authenticated,service_role,mcp_import;
create trigger ordinary_offers_immutable before update or delete or truncate on private.attendance_v2_ordinary_offers
  for each statement execute function private.attendance_v2_privilege_immutable();
create trigger ordinary_offer_starts_immutable before update or delete or truncate on private.attendance_v2_ordinary_offer_starts
  for each statement execute function private.attendance_v2_privilege_immutable();
create trigger ordinary_offer_withdrawals_immutable before update or delete or truncate on private.attendance_v2_ordinary_offer_withdrawals
  for each statement execute function private.attendance_v2_privilege_immutable();
create index attendance_v2_ordinary_offer_issuer_inbox
  on private.attendance_v2_ordinary_offers(organization_id,issuer_actor_id,expires_at,offer_id);

-- Trusted maintenance admits a verified reference from protected custody.
-- Does NOT prepare a case, approve it, or mint an effective grant.
create function private.admit_attendance_v2_ordinary_offer(
  p_org uuid,p_employer uuid,p_office uuid,p_issuer_version bigint,p_binding_version bigint,
  p_operation text,p_action text,p_prior_version bigint,p_target_actor uuid,p_target_staff uuid,
  p_scope_from date,p_scope_until date,p_valid_from date,p_valid_until date,p_evidence uuid,p_fingerprint text,
  p_reason text,p_expires_at timestamptz,p_independent_basis uuid,p_document_reference text
)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare issuer private.attendance_v2_privilege_events%rowtype; reviewer jsonb; mode_pin bigint;
  v_offer uuid; at_admit timestamptz; today date;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select o.state_version into mode_pin from private.attendance_v2_office_controls o
    where o.organization_id=p_org and (o.mode='formal' or p_action='revoke-grant') for share;
  if mode_pin is null then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(p_issuer_version,pg_catalog.clock_timestamp());
  if issuer.kind is distinct from 'responsible' or (issuer.organization_id,issuer.employer_id) is distinct from (p_org,p_employer)
    then return null; end if;
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,pg_catalog.clock_timestamp());
  at_admit:=pg_catalog.clock_timestamp();
  today:=(at_admit at time zone 'Asia/Tokyo')::date;
  if p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=at_admit
    or p_expires_at>least(at_admit+interval '30 minutes',(today+1)::timestamp at time zone 'Asia/Tokyo')
    or reviewer is null or reviewer->>'actorId'=issuer.holder_actor_id::text
    or reviewer->'identity'->>'personId'=issuer.holder_person_id::text
    or reviewer is distinct from private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,at_admit,false)
    or (private.attendance_v2_office_grant_issuer(p_org,p_office,issuer.holder_actor_id,at_admit)).version is distinct from p_issuer_version
    or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,at_admit)
    or not exists(select 1 from private.attendance_v2_privilege_bindings b
      where (b.organization_id,b.employer_id,b.office_id,b.version)=(p_org,p_employer,p_office,p_binding_version)
        and b.binding_kind=case when p_operation='ordinary-one-stage' then 'office-settings' else 'worker' end
        and (p_operation not in ('attendance-view-own','attendance-request-own-correction') or b.staff_id=p_target_staff))
    then return null; end if;
  insert into private.attendance_v2_ordinary_offers(
    organization_id,employer_id,office_id,issuer_version,issuer_actor_id,reviewer_pin,mode_version,binding_version,operation,action,
    prior_version,target_actor_id,target_staff_id,scope_from,scope_until,valid_from,valid_until,evidence_id,independent_basis_id,
    document_reference,fingerprint,reason,admitted_at,expires_at)
  values(p_org,p_employer,p_office,p_issuer_version,issuer.holder_actor_id,reviewer,mode_pin,p_binding_version,p_operation,p_action,
    p_prior_version,p_target_actor,p_target_staff,p_scope_from,p_scope_until,p_valid_from,p_valid_until,p_evidence,p_independent_basis,
    p_document_reference,p_fingerprint,p_reason,at_admit,p_expires_at)
  returning offer_id into v_offer;
  return v_offer;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_ordinary_offer(p_org uuid,p_offer uuid,p_withdrawal_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare source private.attendance_v2_ordinary_offers%rowtype;
begin
  if p_withdrawal_basis is null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return false; end if;
  select * into source from private.attendance_v2_ordinary_offers q where (q.organization_id,q.offer_id)=(p_org,p_offer);
  if not found then return false; end if;
  -- Same employer lock order as starting, confirming, and applying a case.
  -- Withdrawal before application is not a substitute for revoking a grant.
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=source.employer_id for no key update;
  if not found or p_withdrawal_basis in (source.evidence_id,source.independent_basis_id)
    or exists(select 1 from private.attendance_v2_ordinary_offer_starts a
      join private.attendance_v2_privilege_decisions d on d.decision_id=a.case_id where a.offer_id=p_offer)
    or exists(select 1 from private.attendance_v2_ordinary_offer_starts a
      join private.attendance_v2_ordinary_approval_policies p on p.case_id=a.case_id where a.offer_id=p_offer)
    then return false; end if;
  insert into private.attendance_v2_ordinary_offer_withdrawals
    (offer_id,withdrawal_basis_id,withdrawn_at) values(p_offer,p_withdrawal_basis,pg_catalog.clock_timestamp());
  return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

create function private.attendance_v2_ordinary_custody_current(c private.attendance_v2_ordinary_approval_cases,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
  select not c.protected_intake_required or exists(
    select 1 from private.attendance_v2_ordinary_offers q
    join private.attendance_v2_ordinary_offer_starts a on a.offer_id=q.offer_id
    where (q.organization_id,q.employer_id,a.case_id,q.evidence_id,q.fingerprint,q.issuer_version,q.reviewer_pin)
      =(c.organization_id,c.employer_id,c.case_id,c.evidence_id,c.fingerprint,c.issuer_version,c.reviewer_pin)
      and (q.office_id,q.mode_version,q.binding_version,q.issuer_actor_id,q.operation,q.action,q.prior_version,
        q.target_actor_id,q.target_staff_id,q.scope_from,q.scope_until,q.valid_from,q.valid_until,q.reason,q.expires_at)
        is not distinct from (c.office_id,c.mode_version,c.binding_version,c.issuer_actor_id,c.operation,c.action,c.prior_version,
          c.target_actor_id,c.target_staff_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until,c.reason,c.expires_at)
      and a.started_at between c.recorded_at and p_at and p_at<q.expires_at
      and not exists(select 1 from private.attendance_v2_ordinary_offer_withdrawals w where w.offer_id=q.offer_id)
  );
$$;

-- The locked version is used only before START: list takes the same employer
-- SHARE locks up front and passes false; START serializes with withdraw/apply.
create function private.attendance_v2_ordinary_offer_state(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_offers%rowtype; actor uuid:=auth.uid();
  at_read timestamptz; mode text; mode_pin bigint; display text;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  select * into o from private.attendance_v2_ordinary_offers q
    where (q.organization_id,q.offer_id,q.issuer_actor_id)=(p_org,p_offer,actor);
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;
  end if;
  if not found then return null; end if;
  select c.mode,c.state_version into mode,mode_pin from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
  if mode_pin is distinct from o.mode_version or (o.action='issue' and mode is distinct from 'formal')
    or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from public.profiles p where p.id=actor and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return null; end if;
  perform private.attendance_v2_ordinary_reviewer_pin(p_org,o.employer_id,pg_catalog.clock_timestamp());
  perform 1 from auth.users u where u.id=actor for share;
  perform 1 from public.organization_members m join public.organizations g on g.id=m.organization_id
    where (m.organization_id,m.user_id)=(p_org,actor) and g.deleted_at is null for share of m,g;
  if not found then return null; end if;
  at_read:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(at_read) or at_read>=o.expires_at
    or not private.attendance_v2_ordinary_active_member(p_org,actor,at_read)
    or (private.attendance_v2_office_grant_issuer(p_org,o.office_id,actor,at_read)).version is distinct from o.issuer_version
    or private.attendance_v2_ordinary_reviewer_pin(p_org,o.employer_id,at_read,false) is distinct from o.reviewer_pin
    or (o.action='issue' and (not private.attendance_v2_privilege_binding_is_current(o.binding_version,at_read)
      or (at_read at time zone 'Asia/Tokyo')::date is distinct from o.valid_from))
    or exists(select 1 from private.attendance_v2_ordinary_offer_starts a where a.offer_id=p_offer)
    or exists(select 1 from private.attendance_v2_ordinary_offer_withdrawals w where w.offer_id=p_offer)
    then return null; end if;
  display:=private.attendance_v2_ordinary_office_label(p_org,o.employer_id,o.office_id,o.issuer_version);
  if display is null then return null; end if;
  return pg_catalog.jsonb_build_object('caseId',o.offer_id,'stage','start','operation',o.operation,
    'action',o.action,'expiresAt',o.expires_at,'officeLabel',display,'scopeFrom',o.scope_from,'scopeUntil',o.scope_until);
end $$;

create function public.start_attendance_v2_ordinary_offer(p_organization_id uuid,p_offer_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_ordinary_offers%rowtype; new_case private.attendance_v2_ordinary_approval_cases%rowtype;
  result jsonb; prior jsonb; at_start timestamptz;
  denied constant jsonb:='{"status":"denied"}'::jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  prior:=private.attendance_v2_ordinary_offer_state(p_organization_id,p_offer_id,true);
  if prior is null then return denied; end if;
  select * into strict o from private.attendance_v2_ordinary_offers q where q.offer_id=p_offer_id;
  result:=private.record_attendance_v2_ordinary_approval_case(
    o.organization_id,o.employer_id,o.office_id,o.issuer_version,o.binding_version,o.operation,o.action,o.prior_version,
    o.target_actor_id,o.target_staff_id,o.scope_from,o.scope_until,o.valid_from,o.valid_until,o.evidence_id,o.fingerprint,o.reason,o.expires_at);
  if result is null then return held; end if;
  select * into strict new_case from private.attendance_v2_ordinary_approval_cases c where c.case_id=(result->>'caseId')::uuid;
  if (new_case.issuer_actor_id,new_case.reviewer_pin,new_case.mode_version)
      is distinct from (o.issuer_actor_id,o.reviewer_pin,o.mode_version)
    or private.attendance_v2_ordinary_offer_state(p_organization_id,p_offer_id,true) is distinct from prior
    then raise check_violation; end if;
  at_start:=pg_catalog.clock_timestamp();
  if at_start>=o.expires_at or not private.attendance_v2_manual_initial_session_at(at_start)
    then raise check_violation; end if;
  insert into private.attendance_v2_ordinary_offer_starts(offer_id,case_id,started_at)
    values(o.offer_id,new_case.case_id,at_start);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(o.organization_id,auth.uid(),'attendance_v2.ordinary_approval.start','attendance_v2_ordinary_approval_case',
    new_case.case_id::text,auth.jwt()->>'session_id',o.offer_id::text,'success',pg_catalog.jsonb_build_object('operation',o.operation,'action',o.action));
  return '{"status":"started"}'::jsonb;
exception when integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

create or replace function private.attendance_v2_ordinary_approval_case_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_approval_cases%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  now_at timestamptz; reviewer jsonb; current_mode text; mode_pin bigint; stage text; action_id uuid; checker uuid;
  confirmed boolean; work_assignment bigint; mask constant jsonb:='{"status":"denied"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return mask; end if;
  select * into c from private.attendance_v2_ordinary_approval_cases a where (a.organization_id,a.case_id)=(p_org,p_case)
    and auth.uid() in (a.issuer_actor_id,a.reviewer_actor_id);
  if not found then return mask; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return mask; end if;
  select mode,state_version into current_mode,mode_pin from private.attendance_v2_office_controls where organization_id=p_org for share;
  if not private.attendance_v2_privilege_lock_session() then return mask; end if;
  -- Only this browser principal's active workspace is pinned. Do not lock
  -- other profiles or derive role/authority from the workspace selector.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org
    and p.deleted_at is null for share;
  if not found then return mask; end if;
  checker:=private.attendance_v2_privilege_bootstrap_issuer_lock(p_org,c.employer_id);
  if checker is null then return mask; end if;
  perform 1 from auth.users u where u.id in (c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id,checker) order by u.id for share;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_org and m.user_id in(c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id) and o.deleted_at is null
    order by m.user_id for share of m,o;
  now_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(now_at) or now_at>=c.expires_at
    or not private.attendance_v2_ordinary_custody_current(c,now_at)
    or mode_pin is distinct from c.mode_version or (c.action='issue' and current_mode is distinct from 'formal') then return mask; end if;
  issuer:=private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.issuer_actor_id,now_at);
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,now_at);
  now_at:=pg_catalog.clock_timestamp();
  if issuer.version is distinct from c.issuer_version or reviewer is null
    or reviewer is distinct from c.reviewer_pin or now_at>=c.expires_at
    or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,c.issuer_actor_id,now_at)
    or not exists(select 1 from auth.users u where id=c.reviewer_actor_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now_at))
    or (c.action='issue' and (not private.attendance_v2_privilege_binding_is_current(c.binding_version,now_at)
      or (c.target_actor_id is not null and (not private.attendance_v2_ordinary_active_member(p_org,c.target_actor_id,now_at)
        or (private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,now_at)-'authorizationDate')
          is distinct from (c.target_pin-'authorizationDate')))))
  then return mask; end if;
  if private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from c.office_label
    then return mask; end if;
  if c.action='issue' and c.target_actor_id is not null then
    select w.assignment_version into work_assignment from private.attendance_v2_privilege_bindings w where w.version=c.binding_version;
    if private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,work_assignment,null,now_at) is distinct from c.worker_label
      or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,c.target_assignment_version,c.target_actor_id,now_at)
        is distinct from c.target_label then return mask; end if;
  end if;
  -- All potential waits over. The #207 custody source is still locked;
  -- re-resolve #210 authoritative signer/withdrawal/assignment and the
  -- current issuer before releasing any personal display or making a write.
  now_at:=pg_catalog.clock_timestamp();
  if now_at>=c.expires_at or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,c.issuer_actor_id,now_at)
    or (private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.issuer_actor_id,now_at)).version is distinct from c.issuer_version
    or not private.attendance_v2_ordinary_custody_current(c,now_at)
    or private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,now_at,false) is distinct from c.reviewer_pin
    or private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from c.office_label
    or (c.action='issue' and (not private.attendance_v2_privilege_binding_is_current(c.binding_version,now_at)
      or (now_at at time zone 'Asia/Tokyo')::date not between c.valid_from and c.valid_until-1
      or (c.target_actor_id is not null and (not private.attendance_v2_ordinary_active_member(p_org,c.target_actor_id,now_at)
        or (private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,now_at)-'authorizationDate')
          is distinct from (c.target_pin-'authorizationDate')
        or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,work_assignment,null,now_at,false) is distinct from c.worker_label
        or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,c.target_assignment_version,c.target_actor_id,now_at,false)
          is distinct from c.target_label))))
    then return mask; end if;
  if c.action='issue' and c.operation='ordinary-one-stage' and exists(
    select 1 from private.attendance_v2_ordinary_approval_policies p where (p.organization_id,p.employer_id,p.office_id)=(p_org,c.employer_id,c.office_id)
      and p.scope_from<c.scope_until and c.scope_from<p.scope_until and p.case_id<>c.case_id
  ) then return '{"status":"held"}'::jsonb; end if;
  if exists(select 1 from private.attendance_v2_privilege_decisions d where d.decision_id=p_case)
    or exists(select 1 from private.attendance_v2_ordinary_approval_policies p where p.case_id=p_case)
  then return '{"status":"applied"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_approval_confirmations x where x.case_id=p_case and x.actor_id=c.reviewer_actor_id) into confirmed;
  if auth.uid()=c.reviewer_actor_id and confirmed then return '{"status":"confirmed"}'::jsonb; end if;
  if auth.uid()=c.issuer_actor_id and not confirmed then return '{"status":"held"}'::jsonb; end if;
  stage:=case when auth.uid()=c.reviewer_actor_id then 'review' else 'apply' end;
  action_id:=case when stage='review' then c.review_id else c.case_id end;
  return pg_catalog.jsonb_build_object('status','ready','stage',stage,'caseId',c.case_id,'reviewId',action_id,
    'operation',c.operation,'action',c.action,'scopeFrom',c.scope_from,'scopeUntil',c.scope_until,'validFrom',c.valid_from,
    'validUntil',c.valid_until,'expiresAt',c.expires_at,'officeLabel',c.office_label,'workerLabel',c.worker_label,
    'targetLabel',c.target_label,'canReauthenticateWithPassword',public.current_user_has_password());
end $$;

create index attendance_v2_ordinary_issuer_inbox
  on private.attendance_v2_ordinary_approval_cases(organization_id,issuer_actor_id,expires_at,case_id);
create index attendance_v2_ordinary_reviewer_inbox
  on private.attendance_v2_ordinary_approval_cases(organization_id,reviewer_actor_id,expires_at,case_id);

create function public.list_attendance_v2_ordinary_approval_tasks(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); offer_ids uuid[]; case_ids uuid[]; candidate uuid;
  card jsonb; cards jsonb:='[]'::jsonb;
  at_read timestamptz; denied constant jsonb:='{"status":"denied"}'::jsonb;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return denied; end if;
  at_read:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(at_read)
    or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id
      and p.deleted_at is null) then return denied; end if;

  select pg_catalog.array_agg(q.offer_id order by q.expires_at,q.offer_id) into offer_ids
  from (
    select o.offer_id,o.expires_at from private.attendance_v2_ordinary_offers o
    where (o.organization_id,o.issuer_actor_id)=(p_organization_id,actor)
      and o.expires_at>at_read
      and not exists(select 1 from private.attendance_v2_ordinary_offer_starts a where a.offer_id=o.offer_id)
      and not exists(select 1 from private.attendance_v2_ordinary_offer_withdrawals w where w.offer_id=o.offer_id)
    order by o.expires_at,o.offer_id limit 12
  ) q;
  select pg_catalog.array_agg(q.case_id order by q.expires_at,q.case_id) into case_ids
  from (
    select c.case_id,c.expires_at from private.attendance_v2_ordinary_approval_cases c
    where c.organization_id=p_organization_id and c.expires_at>at_read and
      ((c.issuer_actor_id=actor and exists(select 1 from private.attendance_v2_ordinary_approval_confirmations x
          where (x.case_id,x.actor_id)=(c.case_id,c.reviewer_actor_id)))
       or (c.reviewer_actor_id=actor and not exists(select 1 from private.attendance_v2_ordinary_approval_confirmations x
          where (x.case_id,x.actor_id)=(c.case_id,c.reviewer_actor_id))))
      and private.attendance_v2_ordinary_custody_current(c,at_read)
      and not exists(select 1 from private.attendance_v2_privilege_decisions d where d.decision_id=c.case_id)
      and not exists(select 1 from private.attendance_v2_ordinary_approval_policies p where p.case_id=c.case_id)
    order by c.expires_at,c.case_id limit 12
  ) q;
  if offer_ids is null and case_ids is null then return denied; end if;
  -- Individual case state takes the same employer lock. Acquire each
  -- bounded employer in sorted order before session or subject locks.
  perform 1 from private.attendance_v2_identity_employers e
    where e.employer_id in (
      select c.employer_id from private.attendance_v2_ordinary_approval_cases c where c.case_id=any(case_ids)
      union select o.employer_id from private.attendance_v2_ordinary_offers o where o.offer_id=any(offer_ids)
    ) order by e.employer_id for share;
  foreach candidate in array coalesce(offer_ids,array[]::uuid[]) loop
    card:=private.attendance_v2_ordinary_offer_state(p_organization_id,candidate,false);
    if card is not null then cards:=cards||pg_catalog.jsonb_build_array(card); end if;
  end loop;
  foreach candidate in array coalesce(case_ids,array[]::uuid[]) loop
    card:=private.attendance_v2_ordinary_approval_case_state(p_organization_id,candidate,false);
    if card->>'status'='ready' then
      cards:=cards||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'caseId',card->'caseId','stage',card->'stage','operation',card->'operation',
        'action',card->'action','expiresAt',card->'expiresAt','officeLabel',card->'officeLabel',
        'scopeFrom',card->'scopeFrom','scopeUntil',card->'scopeUntil'));
    end if;
  end loop;
  at_read:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(at_read) then return denied; end if;
  select coalesce(pg_catalog.jsonb_agg(q.card order by (q.card->>'expiresAt')::timestamptz,q.ordering),'[]'::jsonb)
    into cards from pg_catalog.jsonb_array_elements(cards) with ordinality q(card,ordering)
    where (q.card->>'expiresAt')::timestamptz>at_read;
  if cards='[]'::jsonb then return denied; end if;
  return pg_catalog.jsonb_build_object('status','ready','tasks',cards);
exception when serialization_failure or deadlock_detected then return denied;
end $$;

revoke all on function private.admit_attendance_v2_ordinary_offer(
  uuid,uuid,uuid,bigint,bigint,text,text,bigint,uuid,uuid,date,date,date,date,uuid,text,text,timestamptz,uuid,text),
  private.withdraw_attendance_v2_ordinary_offer(uuid,uuid,uuid),
  private.attendance_v2_ordinary_custody_current(private.attendance_v2_ordinary_approval_cases,timestamptz),
  private.attendance_v2_ordinary_offer_state(uuid,uuid,boolean),
  private.attendance_v2_ordinary_approval_case_state(uuid,uuid,boolean),
  public.list_attendance_v2_ordinary_approval_tasks(uuid),
  public.start_attendance_v2_ordinary_offer(uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_ordinary_approval_tasks(uuid),
  public.start_attendance_v2_ordinary_offer(uuid,uuid) to authenticated;
