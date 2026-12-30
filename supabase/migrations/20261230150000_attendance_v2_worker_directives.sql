-- #510. The independent issuer freezes all version and date choices before
-- the human transaction. This never turns a V1 role into a grant.
create table private.attendance_v2_privilege_directives (
  decision_id uuid primary key references private.attendance_v2_privilege_decisions(decision_id),
  basis_version bigint not null references private.attendance_v2_privilege_events(version),
  prior_version bigint references private.attendance_v2_privilege_events(version),
  ratifies_version bigint references private.attendance_v2_privilege_events(version),
  mode_version bigint not null check(mode_version>0),
  scope_from date not null, scope_until date not null,
  valid_from date not null, valid_until date not null,
  check(isfinite(scope_from) and isfinite(scope_until) and scope_from<scope_until),
  check(isfinite(valid_from) and isfinite(valid_until) and valid_from<valid_until)
);
alter table private.attendance_v2_privilege_directives enable row level security;
alter table private.attendance_v2_privilege_directives force row level security;
revoke all on private.attendance_v2_privilege_directives from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_worker_directives before update or delete or truncate
  on private.attendance_v2_privilege_directives for each statement
  execute function private.attendance_v2_privilege_immutable();

-- Internal execution port. The existing transition trigger owns the employer
-- lock, current account and session checks, independent ratification and audit.
create function private.attendance_v2_privilege_apply_directive(p_org uuid,p_id uuid)
returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  x private.attendance_v2_privilege_directives%rowtype;
  result bigint;
begin
  select * into d from private.attendance_v2_privilege_decisions
    where decision_id=p_id and organization_id=p_org and actor_id=auth.uid()
      and action in ('delegate','issue','revoke-grant','revoke-delegation','ratify')
      and relation in ('other','own');
  if not found then return null; end if;
  perform 1 from private.attendance_v2_identity_employers where employer_id=d.employer_id for no key update;
  select * into x from private.attendance_v2_privilege_directives where decision_id=d.decision_id;
  if not found or (x.prior_version is not null)<>(d.action in ('revoke-grant','revoke-delegation'))
    or (x.ratifies_version is not null)<>(d.action='ratify')
    or exists(select from private.attendance_v2_privilege_events where decision_id=p_id)
    then return null; end if;
  insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,
    decision_id,holder_actor_id,holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,
    holder_incident_version,subject_person_id,operation,relation,binding_version,scope_from,scope_until,valid_from,
    valid_until,issued_by_person_id,basis_version,ratifies_grant_version,replaces_version,mode_version)
  values(d.target_record_id,d.organization_id,d.employer_id,
    case when d.action in ('delegate','revoke-delegation') then 'delegation'
         when d.action='ratify' then 'ratification' else 'grant' end,
    x.prior_version is null,d.decision_id,d.target_actor_id,d.target_person_id,d.target_staff_id,
    d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,
    d.operation,d.relation,d.binding_version,x.scope_from,x.scope_until,x.valid_from,x.valid_until,d.actor_person_id,
    x.basis_version,x.ratifies_version,x.prior_version,x.mode_version)
  returning version into result;
  return result;
end
$$;
revoke all on function private.attendance_v2_privilege_apply_directive(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
