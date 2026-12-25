-- #296 calendar permission is distinct from ordinary attendance approval,
-- payroll and V1 shift scope. #510 protected grant issuance is required.
create function private.attendance_v2_holiday_browser(p_org uuid,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(current_setting('transaction_isolation')='read committed'
    and private.attendance_v2_manual_initial_session_at(p_at)
    and exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    and private.attendance_v2_ordinary_active_member(p_org,auth.uid(),p_at),false)
$$;

-- The caller is the authenticated actor or the saved proposer evaluated by
-- a different confirmer. The public writer separately locks the session.
create function private.attendance_v2_holiday_scope(
  p_org uuid,p_grant bigint,p_from date,p_until date,p_operation text,p_actor uuid,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  g private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  issuer private.attendance_v2_privilege_events%rowtype;
  person uuid; subject_actor uuid; legacy uuid; contract uuid; worker_label text; office_label text;
begin
  if not private.attendance_v2_holiday_range_valid(p_from,p_until)
    or p_operation not in ('attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm')
    or p_org is null or p_actor is null or p_grant is null then return null; end if;
  g:=private.attendance_v2_privilege_current_event(p_grant,p_at);
  if g.version is null or (g.organization_id,g.kind,g.operation,g.relation,g.holder_actor_id)
    is distinct from (p_org,'grant',p_operation,'other',p_actor)
    or p_from<g.scope_from or p_until>g.scope_until
    or not exists(select 1 from private.attendance_v2_office_controls c
      where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',g.mode_version))
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
    or not private.attendance_v2_ordinary_active_member(p_org,p_actor,p_at)
    or not private.attendance_v2_privilege_binding_is_current(g.binding_version,p_at)
  then return null; end if;
  select x.* into b from private.attendance_v2_privilege_bindings x where x.version=g.binding_version
    and (x.organization_id,x.employer_id,x.binding_kind)=(p_org,g.employer_id,'worker');
  if not found or p_from<b.valid_from or p_until>b.valid_until then return null; end if;
  if exists(select 1 from private.attendance_v2_privilege_events q
    join private.attendance_v2_privilege_bindings z on z.version=q.binding_version
    where q.version<>g.version and (q.organization_id,q.employer_id,q.kind,q.operation,q.relation,q.holder_actor_id,q.mode_version,z.staff_id)
      =(p_org,g.employer_id,'grant',p_operation,'other',p_actor,g.mode_version,b.staff_id)
      and q.active and q.scope_from<p_until and q.scope_until>p_from
      and (private.attendance_v2_privilege_current_event(q.version,p_at)).version=q.version) then return null; end if;
  if not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,p_at),false)
    or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,p_at),false) then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
  if issuer.version is null or issuer.kind is distinct from 'responsible'
    or (private.attendance_v2_office_grant_issuer(p_org,b.office_id,issuer.holder_actor_id,p_at)).version is distinct from issuer.version
    or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,p_at) then return null; end if;
  select s.person_id,a.legacy_staff_id,v.user_id,e.entity_id into person,legacy,subject_actor,contract
    from private.attendance_v2_identity_staff s
    join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
      and (a.kind,a.organization_id,a.employer_id,a.staff_id)=('assignment',p_org,g.employer_id,b.staff_id)
    join private.attendance_v2_identity_revisions e on e.version=b.employment_version
      and (e.kind,e.employer_id,e.staff_id,e.entity_id)=('employment',g.employer_id,b.staff_id,a.employment_contract_id)
    join public.staffs v on (v.organization_id,v.id)=(p_org,a.legacy_staff_id)
      and v.deleted_at is null and v.archived_at is null
    where (s.employer_id,s.staff_id)=(g.employer_id,b.staff_id)
      and a.effective_from<=p_from and (a.effective_until is null or a.effective_until>=p_until)
      and e.effective_from<=p_from and (e.effective_until is null or e.effective_until>=p_until)
      and (private.resolve_attendance_v2_identity_person_at(g.employer_id,b.staff_id,v.user_id,p_at)->>'personId')::uuid=s.person_id;
  if not found or person is distinct from g.subject_person_id or person=g.holder_person_id
    or subject_actor is null or subject_actor=p_actor or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,p_at)
    or exists(select 1 from private.attendance_v2_identity_incident_state(g.employer_id,b.staff_id,p_from,p_until,p_at) i where i.blocked)
    -- Initial implementation requires the complete subject/employer span
    -- within one approved assignment and contract. A different assignment
    -- or contract is not silently excluded from the employer's calendar.
    or exists(select 1 from private.attendance_v2_identity_live_revisions(g.employer_id,b.staff_id,p_at) x
      where x.kind in ('assignment','employment') and x.version not in (b.assignment_version,b.employment_version)
        and x.effective_from<p_until and (x.effective_until is null or x.effective_until>p_from))
  then return null; end if;
  worker_label:=private.attendance_v2_ordinary_staff_label(p_org,g.employer_id,b.staff_id,b.assignment_version,subject_actor,p_at,false);
  office_label:=private.attendance_v2_ordinary_office_label(p_org,g.employer_id,b.office_id,issuer.version);
  if worker_label is null or office_label is null then return null; end if;
  return jsonb_build_object('organization',p_org,'employer',g.employer_id,'worker',b.staff_id,'workerPerson',person,
    'contract',contract,'employmentVersion',b.employment_version,'assignmentVersion',b.assignment_version,
    'office',b.office_id,'bindingVersion',b.version,'modeVersion',g.mode_version,'grantVersion',g.version,
    'actor',p_actor,'person',g.holder_person_id,'workerActor',subject_actor,'legacyStaff',legacy,
    'issuerActor',issuer.holder_actor_id,'workerLabel',worker_label,'officeLabel',office_label);
end $$;

-- Match common publisher's employer epoch. Browser, members, account and
-- underlying employment remain live during the final mutation. No V1
-- shift rights are required; no V1 shift rows are modified or consulted.
create function private.attendance_v2_holiday_lock(p_org uuid,p_scope jsonb,p_write boolean,p_proposer uuid default null)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a uuid:=auth.uid(); e uuid; w uuid;
begin
  if p_scope is null or (p_scope->>'actor')::uuid is distinct from a then return false; end if;
  e:=(p_scope->>'employer')::uuid; w:=(p_scope->>'worker')::uuid;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers x where x.employer_id=e for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers x where x.employer_id=e for share;
  end if;
  if not found then return false; end if;
  perform 1 from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id)=(e,w) for share;
  if not found then return false; end if;
  perform 1 from private.attendance_v2_office_controls c
    where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',(p_scope->>'modeVersion')::bigint) for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return false; end if;
  perform 1 from public.profiles p where p.id=a and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return false; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return false; end if;
  perform 1 from auth.users u where u.id in (a,(p_scope->>'workerActor')::uuid,(p_scope->>'issuerActor')::uuid,p_proposer) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org
    and m.user_id in (a,(p_scope->>'workerActor')::uuid,(p_scope->>'issuerActor')::uuid,p_proposer) order by m.user_id for share;
  perform 1 from public.staffs s where (s.organization_id,s.id,s.user_id)=(p_org,(p_scope->>'legacyStaff')::uuid,(p_scope->>'workerActor')::uuid)
    and s.deleted_at is null and s.archived_at is null for share;
  return found and private.attendance_v2_holiday_browser(p_org,clock_timestamp());
end $$;

-- Reuse the shared exact-use consumer as an additional current-actor check,
-- not as proof of original proposer identity. Never merge two grants.
create function private.attendance_v2_holiday_current(p_scope jsonb,p_from date,p_until date,p_operation text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare pin jsonb; t timestamptz:=clock_timestamp();
begin
  if p_scope is null or private.attendance_v2_holiday_scope((p_scope->>'organization')::uuid,(p_scope->>'grantVersion')::bigint,
    p_from,p_until,p_operation,auth.uid(),t) is distinct from p_scope then return false; end if;
  pin:=private.attendance_v2_privilege_read_candidate((p_scope->>'organization')::uuid,(p_scope->>'employer')::uuid,
    (p_scope->>'grantVersion')::bigint,(p_scope->>'bindingVersion')::bigint,p_operation,'other',p_from,p_until,
    (p_scope->>'modeVersion')::bigint,(t at time zone 'Asia/Tokyo')::date);
  return pin is not null and private.attendance_v2_holiday_browser((p_scope->>'organization')::uuid,clock_timestamp())
    and private.attendance_v2_holiday_scope((p_scope->>'organization')::uuid,(p_scope->>'grantVersion')::bigint,
      p_from,p_until,p_operation,auth.uid(),clock_timestamp()) is not distinct from p_scope;
end $$;

revoke all on function private.attendance_v2_holiday_browser(uuid,timestamptz),
  private.attendance_v2_holiday_scope(uuid,bigint,date,date,text,uuid,timestamptz),
  private.attendance_v2_holiday_lock(uuid,jsonb,boolean,uuid),private.attendance_v2_holiday_current(jsonb,date,date,text)
  from public,anon,authenticated,service_role,mcp_import;
