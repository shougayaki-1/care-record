-- #510. The issuer is independent of the application. These envelopes
-- attach display names and a single review to an existing signed decision.
-- Neither the browser nor a V1 role can mint one or choose the grant.
create table private.attendance_v2_authority_reviews(
 review_id uuid primary key default gen_random_uuid(),
 decision_id uuid not null unique references private.attendance_v2_privilege_decisions,
 employer_label text not null, office_label text not null, recipient_label text not null,
 subject_label text, mode_version bigint not null check(mode_version>0),
 -- Only changes of responsibility carry their own dates. For all other
 -- actions, the worker directive is the single source of dates and versions.
 responsible_from date, responsible_until date, prior_responsible bigint references private.attendance_v2_privilege_events,
 registered_at timestamptz not null default clock_timestamp(),
 check(btrim(employer_label)=employer_label and length(employer_label) between 1 and 120),
 check(btrim(office_label)=office_label and length(office_label) between 1 and 120),
 check(btrim(recipient_label)=recipient_label and length(recipient_label) between 1 and 120),
 check(subject_label is null or (btrim(subject_label)=subject_label and length(subject_label) between 1 and 120)),
 check((employer_label||office_label||recipient_label||coalesce(subject_label,'')) !~ '[[:cntrl:]]'),
 check((responsible_from is null)=(responsible_until is null) and
   (responsible_from is null or (isfinite(responsible_from) and isfinite(responsible_until) and responsible_from<responsible_until)))
);
alter table private.attendance_v2_authority_reviews enable row level security;
alter table private.attendance_v2_authority_reviews force row level security;
revoke all on private.attendance_v2_authority_reviews from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_authority_review before update or delete or truncate on private.attendance_v2_authority_reviews
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_authority_card(p_org uuid,p_review uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_privilege_decisions%rowtype; a private.attendance_v2_authority_reviews%rowtype;
 x private.attendance_v2_privilege_directives%rowtype; b private.attendance_v2_privilege_bindings%rowtype;
 prior private.attendance_v2_privilege_events%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
 t timestamptz; today date; resp boolean; withdrawing boolean; mode_now text; state_now bigint;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or current_setting('transaction_isolation')<>'read committed' or not private.is_session_active() then return null;end if;
 select * into a from private.attendance_v2_authority_reviews where review_id=p_review;
 if not found then return null;end if;
 select * into d from private.attendance_v2_privilege_decisions
   where decision_id=a.decision_id and organization_id=p_org and actor_id=auth.uid();
 if not found or d.actor_person_id=d.target_person_id or d.actor_id=d.target_actor_id then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=d.employer_id for no key update;
 if not found then return null;end if;
 select mode,state_version into mode_now,state_now from private.attendance_v2_office_controls where organization_id=p_org for share;
 if state_now is distinct from a.mode_version or mode_now='setup-only' or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id join public.organizations o on o.id=m.organization_id
   where m.organization_id=p_org and u.id in (d.actor_id,d.target_actor_id) order by u.id for share of m,u,o;
 t:=clock_timestamp();today:=(t at time zone 'Asia/Tokyo')::date;
 resp:=d.action in('replace','end-responsible','recover');
 withdrawing:=d.action in('end-responsible','revoke-grant','revoke-delegation','revoke-exception');
 if (mode_now<>'formal' and not withdrawing) or not private.attendance_v2_privilege_session_at(t)
   or d.authorization_date<>today or d.available_at>t or d.expires_at<=t or a.registered_at>t or d.recorded_at>a.registered_at
   or exists(select 1 from private.attendance_v2_privilege_events where decision_id=a.decision_id)
   or not private.attendance_v2_ordinary_active_member(p_org,d.actor_id,t)
   or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.actor_staff_id,d.actor_id,d.actor_person_id,
       d.actor_account_version,d.actor_authority_version,d.actor_incident_version,t)
   or (not withdrawing and (not private.attendance_v2_ordinary_active_member(p_org,d.target_actor_id,t)
     or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.target_staff_id,d.target_actor_id,d.target_person_id,
       d.target_account_version,d.target_authority_version,d.target_incident_version,t)
     or not private.attendance_v2_privilege_binding_is_current(d.binding_version,t)))
 then return null;end if;
 select * into b from private.attendance_v2_privilege_bindings where version=d.binding_version and
   (organization_id,employer_id)=(p_org,d.employer_id);
 if not found then return null;end if;
 select * into x from private.attendance_v2_privilege_directives where decision_id=d.decision_id;
 if resp then
   if x.decision_id is not null or a.subject_label is not null or d.relation is not null or d.operation is not null
    or d.subject_person_id is not null or a.responsible_from is null or (a.prior_responsible is null)<>(d.action='recover')
    or (not withdrawing and (a.responsible_from<>today or d.expected_inventory_version is null or
        d.expected_inventory_version is distinct from (select max(version) from private.attendance_v2_privilege_events
          where organization_id=p_org and employer_id=d.employer_id and kind='responsible'))) then return null;end if;
   x.valid_from:=a.responsible_from;x.valid_until:=a.responsible_until;
   x.scope_from:=a.responsible_from;x.scope_until:=a.responsible_until;
   x.prior_version:=a.prior_responsible;
 else
   if x.decision_id is null or x.mode_version<>state_now or a.responsible_from is not null or a.prior_responsible is not null
     or a.subject_label is null or d.relation is null or d.relation not in('own','other') or b.binding_kind<>'worker'
     or d.action not in('issue','revoke-grant','delegate','revoke-delegation','ratify','exception','revoke-exception')
     or (x.prior_version is not null)<>withdrawing or (x.ratifies_version is not null)<>(d.action='ratify')
     or not exists(select 1 from private.attendance_v2_identity_staff j where
      (j.employer_id,j.staff_id,j.person_id)=(d.employer_id,b.staff_id,d.subject_person_id))
     or (d.operation like 'payroll-%' and b.payroll_version is null)
     or (d.action in ('exception','revoke-exception') and (d.operation<>'attendance-approve' or d.relation<>'own'))
     then return null;end if;
   if not withdrawing then
     issuer:=private.attendance_v2_privilege_current_event(x.basis_version,t);
     if (issuer.organization_id,issuer.employer_id,issuer.holder_actor_id,issuer.holder_person_id) is distinct from
        (p_org,d.employer_id,d.actor_id,d.actor_person_id) or (issuer.kind<>'responsible' and not
          (d.action='issue' and issuer.kind='delegation' and
           (issuer.binding_version,issuer.relation,issuer.operation,issuer.subject_person_id)
            =(d.binding_version,d.relation,d.operation,d.subject_person_id)
           and x.scope_from>=issuer.scope_from and x.scope_until<=issuer.scope_until))
       then return null;end if;
   end if;
 end if;
 if x.prior_version is not null then
   select * into prior from private.attendance_v2_privilege_events e where e.version=x.prior_version
    and (e.organization_id,e.employer_id,e.record_id)=(p_org,d.employer_id,d.target_record_id)
    and e.active and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version);
   if prior.version is null or (resp and prior.kind<>'responsible') then return null;end if;
   if d.action='replace' and (prior.holder_actor_id<>auth.uid() or prior.holder_person_id<>d.actor_person_id) then return null;end if;
   if withdrawing and (prior.holder_actor_id,prior.holder_person_id,prior.binding_version,prior.scope_from,prior.scope_until,
          prior.valid_from,prior.valid_until,prior.basis_version,prior.operation,prior.relation,prior.subject_person_id) is distinct from
       (d.target_actor_id,d.target_person_id,d.binding_version,x.scope_from,x.scope_until,x.valid_from,x.valid_until,x.basis_version,
          d.operation,d.relation,d.subject_person_id) then return null;end if;
 end if;
 -- A recovery is visible only on loss of the final current holder, never
 -- simply because another actor cannot find them in the V1 staff directory.
 if d.action='recover' and exists(select from private.attendance_v2_privilege_events e
   where (organization_id,employer_id,kind)=(p_org,d.employer_id,'responsible')
   and (private.attendance_v2_privilege_current_event(e.version,t)).version is not null
   and private.attendance_v2_privilege_actor_is_current(e.employer_id,e.holder_staff_id,e.holder_actor_id,
     e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,t)) then return null;end if;
 if d.expires_at<=clock_timestamp() or not private.attendance_v2_privilege_session_at(clock_timestamp()) then return null;end if;
 return jsonb_build_object('review',a.review_id,'decision',d.decision_id,'operation',d.operation,'action',d.action,
   'recipient',a.recipient_label,'employer',a.employer_label,'office',a.office_label,'subject',a.subject_label,'relation',d.relation,
   'binding',b.version,'groupId',b.group_id,'contract',b.employment_version,'payroll',b.payroll_version,
   'scopeFrom',x.scope_from,'scopeUntil',x.scope_until,'validFrom',x.valid_from,'validUntil',x.valid_until,
   'basis',x.basis_version,'prior',x.prior_version,'ratifies',x.ratifies_version,'reason',d.reason,'expires',d.expires_at,
   'password',public.current_user_has_password());
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end$$;

create function public.list_attendance_v2_authority_reviews(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare k uuid; card jsonb; items jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or not private.is_session_active() then return null;end if;
 for k in select a.review_id from private.attendance_v2_authority_reviews a
   join private.attendance_v2_privilege_decisions d using(decision_id)
   where d.actor_id=auth.uid() and d.organization_id=p_org and d.expires_at>clock_timestamp() and d.available_at<=clock_timestamp()
   and not exists(select from private.attendance_v2_privilege_events e where e.decision_id=d.decision_id)
   order by d.employer_id,d.expires_at,a.review_id
 loop
   card:=private.attendance_v2_authority_card(p_org,k);
   if card is not null then items:=items||card;end if;
   exit when jsonb_array_length(items)>=20;
 end loop;
 if not private.attendance_v2_privilege_session_at(clock_timestamp()) then return null;end if;
 return items;
end$$;

create function public.apply_attendance_v2_authority_review(
 p_org uuid,p_decision uuid,p_review uuid,p_proof text
) returns text language plpgsql volatile security definer set search_path='' as $$
declare card jsonb; d private.attendance_v2_privilege_decisions%rowtype; a private.attendance_v2_authority_reviews%rowtype;
 v bigint; resp boolean; undo boolean;
begin
 card:=private.attendance_v2_authority_card(p_org,p_review);
 if card is null or (card->>'decision')::uuid is distinct from p_decision or (card->>'password')::boolean is not true
   or p_proof is null or not private.consume_attendance_v2_bound_reauth(
      'attendance_v2_privilege_decision',p_org,p_decision,null,p_review,p_proof) then return 'held';end if;
 select * into strict d from private.attendance_v2_privilege_decisions where decision_id=p_decision;
 select * into strict a from private.attendance_v2_authority_reviews where review_id=p_review;
 resp:=d.action in('end-responsible','replace','recover');
 undo:=d.action in('end-responsible','revoke-exception');
 begin
  if resp or d.action in('exception','revoke-exception') then
    insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,
      decision_id,holder_actor_id,holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,
      holder_incident_version,subject_person_id,operation,relation,binding_version,scope_from,scope_until,valid_from,
      valid_until,issued_by_person_id,basis_version,replaces_version,mode_version)
    values(d.target_record_id,d.organization_id,d.employer_id,case when resp then 'responsible' else 'exception' end,not undo,
      p_decision,d.target_actor_id,d.target_person_id,d.target_staff_id,d.target_account_version,d.target_authority_version,
      d.target_incident_version,d.subject_person_id,d.operation,d.relation,d.binding_version,(card->>'scopeFrom')::date,
      (card->>'scopeUntil')::date,(card->>'validFrom')::date,(card->>'validUntil')::date,d.actor_person_id,
      (card->>'basis')::bigint,(card->>'prior')::bigint,a.mode_version)
    returning version into v;
  else
    v:=private.attendance_v2_privilege_apply_directive(p_org,p_decision);
  end if;
  if v is null or clock_timestamp()>=d.expires_at or not private.attendance_v2_privilege_session_at(clock_timestamp())
   then raise check_violation;end if;
 exception when integrity_constraint_violation or data_exception or serialization_failure or deadlock_detected then return 'held';end;
 return 'applied';
exception when no_data_found or integrity_constraint_violation or data_exception or serialization_failure or deadlock_detected then return 'held';
end$$;
revoke all on function private.attendance_v2_authority_card(uuid,uuid),public.list_attendance_v2_authority_reviews(uuid),
 public.apply_attendance_v2_authority_review(uuid,uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_authority_reviews(uuid),public.apply_attendance_v2_authority_review(uuid,uuid,uuid,text)
 to authenticated;
