-- #291/#292. Discover already issued, short-lived #220/#221 tickets in the
-- current browser. Discovery never issues a ticket, seals, or assumes zero.
-- The employer lock, authority proof and review identifier stay private.
create function private.attendance_v2_assigned_close_case(p_org uuid, p_lane text, p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_v2_month_close_cases%rowtype;
  signer_employer uuid;
  proof jsonb;
  person_label text;
begin
  if p_lane='nonwork' then
    select n.employer_id into signer_employer
      from private.attendance_v2_nonwork_cases n
      where (n.organization_id,n.reviewer_actor_id,n.case_id)=(p_org,auth.uid(),p_case)
        and n.expires_at>pg_catalog.clock_timestamp();
    if not found then return null; end if;
    -- Reuse the exact independent signer, assignment, document, withdrawal,
    -- approval, and setting checks. A monthly grant is never a substitute.
    proof:=private.attendance_v2_nonwork_case_state(p_org,p_case,false);
    if proof->>'status' is distinct from 'ready'
      or proof->>'caseId' is distinct from p_case::text then return null; end if;
    return pg_catalog.jsonb_build_object('employer',signer_employer,'proof',proof->'reviewId',
      'item',pg_catalog.jsonb_build_object('lane',p_lane,'caseId',p_case,'target',proof->'workDate',
        'officeLabel',proof->'officeLabel','workerLabel',proof->'workerLabel','expiresAt',proof->'expiresAt'));
  end if;
  if p_lane is distinct from 'month' then return null; end if;
  select x.* into c from private.attendance_v2_month_close_cases x
    where (x.organization_id,x.operator_id,x.case_id)=(p_org,auth.uid(),p_case)
      and x.expires_at>pg_catalog.clock_timestamp();
  if not found then return null; end if;
  -- #221 requires both exact detail and finalize grants for this binding,
  -- employer, subject, mode, and whole month. Do not build 20 manifests to
  -- list tickets: only opening the ticket resolves days and readiness.
  proof:=private.attendance_v2_month_close_grants(c);
  if proof is null or exists(
    select 1 from private.attendance_v2_close_heads h where
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive)=
      (c.organization_id,c.worker_id,'attendance',c.period_start,(c.period_start+interval '1 month')::date)
  ) then return null; end if;
  select pg_catalog.btrim(s.name) into person_label
    from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(c.organization_id,a.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null for share of s;
  if person_label is null or char_length(person_label) not between 1 and 100
    or person_label ~ '[[:cntrl:]]' or c.expires_at<=pg_catalog.clock_timestamp() then return null; end if;
  return pg_catalog.jsonb_build_object('employer',c.employer_id,'proof',proof,
    'item',pg_catalog.jsonb_build_object('lane',p_lane,'caseId',c.case_id,'target',c.period_start,
      'officeLabel',c.office_label,'workerLabel',person_label,'expiresAt',c.expires_at));
end $$;

create function public.list_attendance_v2_assigned_close_cases(
  p_organization_id uuid, p_after_case_id uuid default null, p_after_lane text default null,
  p_entry_only boolean default false
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  checked_at timestamptz:=pg_catalog.clock_timestamp();
  cursor_employer uuid;
  cursor_expiry timestamptz;
  k record;
  receipt jsonb;
  checked jsonb:='[]'::jsonb;
  items jsonb:='[]'::jsonb;
  has_more boolean:=false;
  deadline timestamptz;
begin
  if p_organization_id is null or p_entry_only is null
    or (p_after_case_id is null) is distinct from (p_after_lane is null)
    or (p_after_lane is not null and (p_entry_only or p_after_lane not in ('month','nonwork')))
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not private.attendance_v2_manual_initial_session_at(checked_at)
    or not exists(select 1 from public.profiles p where p.id=auth.uid()
      and p.last_organization_id=p_organization_id and p.deleted_at is null)
    or not private.attendance_v2_ordinary_active_member(p_organization_id,auth.uid(),checked_at)
  then return null; end if;
  if p_after_case_id is not null then
    receipt:=private.attendance_v2_assigned_close_case(p_organization_id,p_after_lane,p_after_case_id);
    if receipt is null then return null; end if;
    cursor_employer:=(receipt->>'employer')::uuid;
    cursor_expiry:=(receipt->'item'->>'expiresAt')::timestamptz;
    checked:=checked||pg_catalog.jsonb_build_array(receipt);
  end if;

  -- Candidate metadata is not admission. Order employers before acquiring
  -- their locks. Only currently verified tickets consume a page or lookahead.
  for k in
    select q.* from (
      select m.employer_id,m.expires_at,m.case_id,'month'::text as lane
      from private.attendance_v2_month_close_cases m
      where m.organization_id=p_organization_id and m.operator_id=auth.uid() and m.expires_at>checked_at
      union all
      select n.employer_id,n.expires_at,n.case_id,'nonwork'::text
      from private.attendance_v2_nonwork_cases n
      where n.organization_id=p_organization_id and n.reviewer_actor_id=auth.uid() and n.expires_at>checked_at
        and not exists(select 1 from private.attendance_v2_nonwork_confirmations f where f.case_id=n.case_id)
        and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=n.case_id)
    ) q
    where p_after_case_id is null or (q.employer_id,q.expires_at,q.case_id,q.lane)>
      (cursor_employer,cursor_expiry,p_after_case_id,p_after_lane)
    order by q.employer_id,q.expires_at,q.case_id,q.lane
  loop
    receipt:=private.attendance_v2_assigned_close_case(p_organization_id,k.lane,k.case_id);
    if receipt is null then continue; end if;
    checked:=checked||pg_catalog.jsonb_build_array(receipt);
    if pg_catalog.jsonb_array_length(items)=20 then has_more:=true; exit; end if;
    items:=items||pg_catalog.jsonb_build_array(receipt->'item');
    exit when p_entry_only;
  end loop;
  if pg_catalog.jsonb_array_length(checked)=0 then return null; end if;

  -- Recheck the cursor and lookahead as well, including time-based expiry
  -- during lock waits. Never return a partially stale list on revocation.
  for receipt in select value from pg_catalog.jsonb_array_elements(checked) loop
    if private.attendance_v2_assigned_close_case(p_organization_id,receipt->'item'->>'lane',
      (receipt->'item'->>'caseId')::uuid) is distinct from receipt then return null; end if;
    deadline:=least(deadline,(receipt->'item'->>'expiresAt')::timestamptz);
  end loop;
  if not private.attendance_v2_manual_revision_browser(p_organization_id)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>(checked_at at time zone 'Asia/Tokyo')::date
    or deadline is null or deadline<=pg_catalog.clock_timestamp() then return null; end if;
  if p_entry_only then
    return pg_catalog.jsonb_build_object('status','available','lane',items->0->'lane',
      'caseId',items->0->'caseId','expiresAt',deadline);
  end if;
  return pg_catalog.jsonb_build_object('status','ready','items',items,'hasMore',has_more,'expiresAt',deadline);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_assigned_close_case(uuid,text,uuid),
  public.list_attendance_v2_assigned_close_cases(uuid,uuid,text,boolean)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_assigned_close_cases(uuid,uuid,text,boolean) to authenticated;
