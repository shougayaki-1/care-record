-- #292. #220 guards confirmation by day, not just by ticket. Use the
-- same scope in the shared reader for #500, detail and pre-confirmation.
-- Do not require sibling tickets to be unexpired. A confirmation remains
-- effective until withdrawn even after its original intake window closes.
create function private.attendance_v2_nonwork_day_confirmed(c private.attendance_v2_nonwork_cases)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(
    select 1 from private.attendance_v2_nonwork_cases x
    join private.attendance_v2_nonwork_confirmations f using(case_id)
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)
      =(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version)
      and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id)
  )
$$;

create or replace function private.attendance_v2_nonwork_case_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_nonwork_cases%rowtype; t timestamptz; person_label text; office_label text;
begin
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_nonwork_cases q
    where (q.organization_id,q.case_id,q.reviewer_actor_id)=(p_org,p_case,auth.uid());
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)
    =(p_org,c.mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  -- A browser can belong to both organizations. Lock its actual selected
  -- workspace, without treating the selector as any business authority.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org
    and p.deleted_at is null for share;
  if not found then return null; end if;
  if private.attendance_v2_nonwork_pin(c) is distinct from c.pin
    or exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=c.case_id)
  then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(t) then return null; end if;
  if exists(select 1 from private.attendance_v2_nonwork_confirmations f where (f.case_id,f.reviewer_actor_id)=(c.case_id,auth.uid()))
    then return '{"status":"confirmed"}'::jsonb; end if;
  -- The caller has already proved this ticket and holds the employer
  -- lock. Never reveal a different ticket, reviewer or confirmation.
  if t>=c.expires_at or private.attendance_v2_nonwork_day_confirmed(c) then return null; end if;
  select pg_catalog.btrim(s.name) into person_label from public.staffs s where s.id=c.legacy_staff_id;
  select d.office_label into office_label from private.attendance_v2_office_source_revisions r
    join private.attendance_v2_office_source_decisions d on d.decision_id=r.decision_id
    where (r.organization_id,r.employer_id,r.office_id,r.revision)
      =(c.organization_id,c.employer_id,c.office_id,(c.pin->>'settingRevision')::bigint);
  if c.expires_at<=pg_catalog.clock_timestamp()
    or person_label is null or char_length(person_label) not between 1 and 100 or person_label ~ '[[:cntrl:]]'
    or office_label is null then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','caseId',c.case_id,'reviewId',c.review_id,
    'workDate',c.work_date,'kind',c.kind,'workerLabel',person_label,'officeLabel',office_label,'expiresAt',c.expires_at,
    'canReauthenticateWithPassword',public.current_user_has_password());
end $$;

revoke all on function private.attendance_v2_nonwork_day_confirmed(private.attendance_v2_nonwork_cases),
  private.attendance_v2_nonwork_case_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
