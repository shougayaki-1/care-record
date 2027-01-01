-- #286. Preserve object-specific OAuth decisions and stop/confirmation
-- evidence. An ordinary Web role cannot issue an invitation or approve its
-- own disclosure. A current payroll invitation pins the *published* event,
-- the current office policy and the employment revision at grant time.
-- Existing invitations keep their original control and provider versions.
alter table private.attendance_v2_mcp_permits
  add column release_event_id uuid references private.attendance_v2_statement_events(event_id),
  add column office_version bigint references private.attendance_office_settings(version),
  alter column mode_version drop not null,
  add constraint attendance_connector_evidence check (
    (mode_version is not null and release_event_id is null and office_version is null)
    or (mode_version is null and office_version is not null and (purpose='own-payroll')=(release_event_id is not null))
  );

create function private.attendance_connector_current(p private.attendance_v2_mcp_permits)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if not private.attendance_enabled(p.organization_id)
    or not private.attendance_active_member(p.organization_id,p.actor_id) then return false; end if;
  if p.mode_version is not null then
    -- Only the original, immutable releases may still use the old reader.
    perform 1 from private.attendance_v2_office_controls v where v.organization_id=p.organization_id
      and v.mode='formal' and v.state_version=p.mode_version for share;
    return found;
  end if;
  if p.office_version is distinct from (
    select version from private.attendance_office_settings where organization_id=p.organization_id
    order by version desc limit 1) or not exists(select from private.attendance_office_settings
      where version=p.office_version and recorded_at<=p.recorded_at)
    or exists(select from private.attendance_account_access a
      where (a.organization_id,a.membership_id,a.user_id)=(p.organization_id,p.membership_id,p.actor_id)
       and a.recorded_at>p.recorded_at) then return false;end if;
  if p.purpose<>'own-payroll' then
    -- The private source reader also checks the separate grant, its
    -- recipient and expiry. No total is reserved by viewing a consent.
    return private.attendance_disclosure(p,false) is not null;
  end if;
  perform 1 from private.attendance_v2_statements d
    join private.attendance_v2_statement_events r on (r.statement_id,r.candidate_id)=(d.statement_id,d.candidate_id)
    join public.staffs s on (s.organization_id,s.id)=(d.organization_id,d.staff_id)
    where (d.organization_id,d.statement_id,d.recipient_id)=(p.organization_id,p.resource_id,p.actor_id)
      and (r.event_id,r.stage)=(p.release_event_id,'release') and r.recorded_at<=p.recorded_at
      and s.user_id=p.actor_id and s.archived_at is null and s.deleted_at is null
      and private.attendance_payee(d.organization_id,d.staff_id,(d.snapshot->>'actualStart')::date,
        (d.snapshot->>'actualEnd')::date)=p.actor_id
      and exists(select from private.attendance_employments(d.organization_id,d.staff_id) e
        where e.version=p.grant_version and e.recorded_at<=p.recorded_at
        and daterange(e.starts_on,e.ends_before,'[)') @> (d.snapshot->>'actualStart')::date)
      and private.payroll_statement_delivery(d)='own'
      and private.payroll_statement_intact(d) and jsonb_typeof(d.snapshot#>'{detail,gross}')='number'
    for share of s;
  return found;
end$$;
revoke all on function private.attendance_connector_current(private.attendance_v2_mcp_permits)
  from public,anon,authenticated,service_role,mcp_import;


-- The private decision is only an invitation. The person must opt in from
-- their own active web session. Neither an OAuth token nor a web session
-- alone can create a permission. Stopping requires no active OAuth session.
create function public.attendance_connector_choices(p_org uuid,p_permit uuid,p_choice text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); p private.attendance_v2_mcp_permits%rowtype;
 confirmed boolean; available boolean; response jsonb:='[]'::jsonb;
begin
 if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
   or current_setting('transaction_isolation')<>'read committed' or private.is_session_active() is not true
   or p_choice is null or p_choice not in ('list','confirm','stop') or (p_choice='list')<>(p_permit is null)
   then return null; end if;
 perform 1 from public.organization_members m
 join public.profiles f on f.id=m.user_id and f.last_organization_id=m.organization_id and f.deleted_at is null
 join auth.users u on u.id=m.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
 join public.organizations o on o.id=m.organization_id and o.deleted_at is null
 where m.user_id=actor and m.organization_id=p_org for share of m,f,u,o;
 if not found then return null;end if;
 for p in select a.* from private.attendance_v2_mcp_permits a
   join public.organization_members m on (m.id,m.user_id,m.organization_id)=(a.membership_id,a.actor_id,a.organization_id)
   where (a.organization_id,a.actor_id)=(p_org,actor) and (p_permit is null or a.permit_id=p_permit)
    and a.recorded_at<=clock_timestamp() and a.expires_at>clock_timestamp()
    and not exists(select from private.attendance_v2_mcp_stops where permit_id=a.permit_id)
   order by a.recorded_at,a.permit_id for update of a
 loop
   if exists(select from private.attendance_v2_mcp_stops where permit_id=p.permit_id) then continue; end if;
   if p_choice='stop' then
     insert into private.attendance_v2_mcp_stops(permit_id,basis_id) values(p.permit_id,gen_random_uuid());
     return '{"state":"stopped"}'::jsonb;
   end if;
   -- A suspended office or a stale grant may never authorize a read or a
   -- new confirmation. Keep the existing decision visible only to its
   -- original member so they can stop it without a live OAuth session.
   confirmed:=exists(select from private.attendance_v2_mcp_confirmations
      where (permit_id,consent_id)=(p.permit_id,p.actor_consent_id));
   available:=exists(select from public.organization_members m where m.id=p.membership_id
     and m.role::text=p.membership_role) and private.attendance_connector_current(p) is true;
   if available then
     perform 1 from auth.oauth_consents c
     join auth.sessions s on (s.user_id,s.oauth_client_id)=(c.user_id,c.client_id)
     join private.mcp_reauth_proofs r on (r.user_id,r.client_id,r.consent_granted_at)=(c.user_id,c.client_id,c.granted_at)
     where (c.user_id,c.client_id,c.granted_at,s.id)=(actor,p.client_id,p.consent_at,p.session_id)
       and c.revoked_at is null and s.created_at<=clock_timestamp() and s.created_at+interval '30 days'>clock_timestamp()
       and (s.not_after is null or s.not_after>clock_timestamp())
       and r.verified_at<=clock_timestamp() and r.verified_at+interval '30 days'>clock_timestamp()
     for share of c,s,r;
     available:=found;
   end if;
   if not available and (not confirmed or p_choice<>'list') then continue;end if;
   if p_choice='confirm' then
     if confirmed or p.expires_at<=clock_timestamp() or private.is_session_active() is not true then return null;end if;
     insert into private.attendance_v2_mcp_confirmations(permit_id,consent_id) values(p.permit_id,p.actor_consent_id);
     insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
     values(p_org,actor,'attendance_v2.connector.confirm','attendance_v2_mcp_permit',p.permit_id::text,'success');
     return '{"state":"confirmed"}'::jsonb;
   end if;
   response:=response||jsonb_build_array(jsonb_build_object('id',p.permit_id,'resource',p.resource_id,
     'connector',p.client_id,'purpose',p.purpose,'expires',p.expires_at,'confirmed',confirmed,
     'stopOnly',not available));
 end loop;
 if p_choice='list' and private.is_session_active() then return response;end if;
 return null;
end$$;
revoke all on function public.attendance_connector_choices(uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_connector_choices(uuid,uuid,text) to authenticated;

create or replace function public.read_mcp_attendance_review(p_organization_id uuid,p_purpose text,p_resource_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); p private.attendance_v2_mcp_permits%rowtype;
 response jsonb; org uuid; reason text:='unavailable';
begin
 if actor is null or auth.role() is distinct from 'mcp_import'
   or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 if private.is_mcp_oauth_active() is true then
   select m.organization_id into org from public.organization_members m
   join public.profiles f on f.id=m.user_id and f.deleted_at is null
   join auth.users u on u.id=m.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
   join public.organizations o on o.id=m.organization_id and o.deleted_at is null
   where m.user_id=actor and m.organization_id=p_organization_id for share of m,f,u,o;
   if org is not null then
     select a.* into p from private.attendance_v2_mcp_permits a
     join private.attendance_v2_mcp_confirmations k on (k.permit_id,k.consent_id)=(a.permit_id,a.actor_consent_id)
       and k.confirmed_at between a.recorded_at and clock_timestamp()
     join auth.oauth_consents c on (c.user_id,c.client_id,c.granted_at)=(a.actor_id,a.client_id,a.consent_at)
     join public.organization_members m on (m.id,m.user_id,m.organization_id,m.role::text)=
       (a.membership_id,a.actor_id,a.organization_id,a.membership_role)
     where (a.organization_id,a.actor_id,a.purpose,a.resource_id)=(org,actor,p_purpose,p_resource_id)
       and a.client_id::text=auth.jwt()->>'client_id' and a.session_id::text=auth.jwt()->>'session_id'
       and c.revoked_at is null and a.recorded_at<=clock_timestamp() and a.expires_at>clock_timestamp()
     for share of a,c;
     if found and private.attendance_connector_current(p) is true
       and not exists(select from private.attendance_v2_mcp_stops where permit_id=p.permit_id) then
       if p.mode_version is not null then
         response:=private.attendance_v2_connector_read(p);
       elsif p.purpose<>'own-payroll' then
         response:=private.attendance_disclosure(p,true);
       else
         select jsonb_build_object('grossYen',d.snapshot#>'{detail,gross}') into response
         from private.attendance_v2_statements d where d.statement_id=p.resource_id and d.organization_id=org;
       end if;
       if response is not null and jsonb_typeof(response)='object' then reason:='released';
       else response:=null;end if;
     end if;
   end if;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
 values(org,actor,'attendance_v2.connector.read','attendance_v2_mcp_permit',p.permit_id::text,
   case when response is not null then 'success' else 'failure' end,
   jsonb_build_object('purpose',case when p_purpose in ('own-payroll','rate-proposal','aggregate','leave-plan','shift-alternative')
    then p_purpose else 'unavailable' end,'grantVersion',p.grant_version,'result',reason));
 if response is not null and (p.expires_at<=clock_timestamp() or private.is_mcp_oauth_active() is not true)
   then raise exception using errcode='40001',message='authorization changed';end if;
 return response;
end$$;
revoke all on function public.read_mcp_attendance_review(uuid,text,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_mcp_attendance_review(uuid,text,uuid) to mcp_import;

-- #282. An individually released total has its own scope, channel and expiry.
-- The Web and HTTP readers do not grant the general attendance role.
create function public.read_attendance_group_total(p_org uuid,p_release uuid,p_operation text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare response jsonb;
begin
 if p_operation in ('web','api','cache','export') and auth.role()='authenticated' and not (auth.jwt() ? 'client_id')
   and private.attendance_enabled(p_org) and private.attendance_active_member(p_org,auth.uid())
   and exists(select from public.profiles where id=auth.uid() and deleted_at is null and last_organization_id=p_org)
 then response:=private.attendance_v2_publish_total(p_org,p_release,p_operation,null,null);
 end if;
 if response is null and auth.uid() is not null then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,outcome)
    values(null,auth.uid(),'attendance_v2.total.refused','attendance_v2_total','failure');
 end if;
 return response;
end$$;
revoke all on function public.read_attendance_group_total(uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_group_total(uuid,uuid,text) to authenticated;
-- A recipient can reach the lookup form without an unrelated V2 permission.
-- Return no identifiers, group count, member list, amount or case status.
create function public.has_attendance_total_access(p_org uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare s record;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
    or not private.attendance_enabled(p_org) or not private.attendance_active_member(p_org,auth.uid())
    or private.is_session_active() is not true or not exists(select from public.profiles where id=auth.uid()
    and deleted_at is null and last_organization_id=p_org) then return false;end if;
 for s in select r as release,a.channel,a.grant_version from private.attendance_v2_total_releases r
  join private.attendance_v2_total_authorities a using(release_id)
  where r.organization_id=p_org and a.holder_id=auth.uid() and a.channel in ('web','cache','export')
   and r.expires_at>clock_timestamp() and a.expires_at>clock_timestamp()
 loop
   if (private.attendance_v2_total_authority(s.release,auth.uid(),s.channel,s.grant_version)).grant_version is not null
     then return true;end if;
 end loop;
 return false;
end$$;
revoke all on function public.has_attendance_total_access(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.has_attendance_total_access(uuid) to authenticated;
